import { describe, expect, it, vi } from 'vitest';
import { RpcEndpoint, RpcError, type Transport, type WireMessage } from './rpc.ts';

type Requests = {
  add: { params: { a: number; b: number }; result: number };
  fail: { params: undefined; result: never };
};
type Events = { ping: { n: number } };
type None = Record<never, never>;

/** Two transports wired back to back, delivering asynchronously like postMessage. */
function pipe(): [Transport, Transport] {
  const make = (): Transport & { deliver(m: WireMessage): void } => {
    const handlers = new Set<(m: unknown) => void>();
    return {
      post: () => undefined,
      listen(handler) {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
      deliver(m) {
        queueMicrotask(() => {
          for (const h of handlers) h(structuredClone(m));
        });
      },
    };
  };
  const a = make();
  const b = make();
  a.post = (m) => b.deliver(m);
  b.post = (m) => a.deliver(m);
  return [a, b];
}

describe('RpcEndpoint', () => {
  it('round-trips typed requests', async () => {
    const [left, right] = pipe();
    new RpcEndpoint<None, Requests, None, None>(right, { add: ({ a, b }) => a + b });
    const client = new RpcEndpoint<Requests, None, None, None>(left);

    await expect(client.request('add', { a: 2, b: 3 })).resolves.toBe(5);
  });

  it('turns thrown errors into rejected promises', async () => {
    const [left, right] = pipe();
    new RpcEndpoint<None, Requests, None, None>(right, {
      fail: () => {
        throw new Error('nope');
      },
    });
    const client = new RpcEndpoint<Requests, None, None, None>(left);

    await expect(client.request('fail')).rejects.toThrowError(new RpcError('nope'));
  });

  it('rejects unknown methods', async () => {
    const [left, right] = pipe();
    new RpcEndpoint<None, None, None, None>(right);
    const client = new RpcEndpoint<Requests, None, None, None>(left);

    await expect(client.request('add', { a: 1, b: 1 })).rejects.toThrow('Unknown method: add');
  });

  it('delivers notifications to every subscriber until unsubscribed', async () => {
    const [left, right] = pipe();
    const sender = new RpcEndpoint<None, None, Events, None>(left);
    const receiver = new RpcEndpoint<None, None, None, Events>(right);
    const first = vi.fn();
    const second = vi.fn();
    const off = receiver.on('ping', first);
    receiver.on('ping', second);

    sender.notify('ping', { n: 1 });
    await Promise.resolve();
    off();
    sender.notify('ping', { n: 2 });
    await Promise.resolve();

    expect(first.mock.calls).toEqual([[{ n: 1 }]]);
    expect(second.mock.calls).toEqual([[{ n: 1 }], [{ n: 2 }]]);
  });

  it('rejects pending requests when disposed', async () => {
    const [left] = pipe();
    const client = new RpcEndpoint<Requests, None, None, None>(left);
    const pending = client.request('add', { a: 1, b: 2 });

    client.dispose();

    await expect(pending).rejects.toThrow('Channel closed');
  });
});
