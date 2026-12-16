/**
 * A tiny, fully typed request/notification channel over `postMessage`.
 *
 * The same class runs on both ends; the type parameters decide which methods
 * each end may call and which it must handle.
 */
import type { NotificationMap, RequestMap } from './protocol.ts';

export type WireMessage =
  | {
      readonly kind: 'request';
      readonly id: number;
      readonly method: string;
      readonly params: unknown;
    }
  | { readonly kind: 'result'; readonly id: number; readonly result: unknown }
  | { readonly kind: 'error'; readonly id: number; readonly message: string }
  | { readonly kind: 'notify'; readonly method: string; readonly params: unknown };

export interface Transport {
  post(message: WireMessage): void;
  /** Subscribes to incoming messages; returns an unsubscribe function. */
  listen(handler: (message: unknown) => void): () => void;
}

type MaybePromise<T> = T | Promise<T>;

export type RequestHandlers<In extends RequestMap> = {
  [M in keyof In]: (params: In[M]['params']) => MaybePromise<In[M]['result']>;
};

type NotificationHandler<T> = (params: T) => void;

/** Methods whose params are `undefined` may be called without an argument. */
type ParamArgs<T> = undefined extends T ? [params?: T] : [params: T];

export class RpcError extends Error {
  override readonly name = 'RpcError';
}

export class RpcEndpoint<
  OutRequests extends RequestMap,
  InRequests extends RequestMap,
  OutNotifications extends NotificationMap,
  InNotifications extends NotificationMap,
> {
  readonly #transport: Transport;
  readonly #pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  readonly #listeners = new Map<keyof InNotifications, Set<NotificationHandler<never>>>();
  readonly #handlers: Partial<RequestHandlers<InRequests>>;
  readonly #unlisten: () => void;
  #nextId = 1;

  constructor(transport: Transport, handlers: Partial<RequestHandlers<InRequests>> = {}) {
    this.#transport = transport;
    this.#handlers = handlers;
    this.#unlisten = transport.listen((message) => {
      if (isWireMessage(message)) void this.#receive(message);
    });
  }

  request<M extends keyof OutRequests & string>(
    method: M,
    ...[params]: ParamArgs<OutRequests[M]['params']>
  ): Promise<OutRequests[M]['result']> {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.#transport.post({ kind: 'request', id, method, params });
    });
  }

  notify<M extends keyof OutNotifications & string>(
    method: M,
    ...[params]: ParamArgs<OutNotifications[M]>
  ): void {
    this.#transport.post({ kind: 'notify', method, params });
  }

  on<M extends keyof InNotifications>(
    method: M,
    handler: NotificationHandler<InNotifications[M]>,
  ): () => void {
    let set = this.#listeners.get(method);
    if (!set) {
      set = new Set();
      this.#listeners.set(method, set);
    }
    set.add(handler as NotificationHandler<never>);
    return () => set.delete(handler as NotificationHandler<never>);
  }

  dispose(): void {
    this.#unlisten();
    for (const { reject } of this.#pending.values()) reject(new RpcError('Channel closed'));
    this.#pending.clear();
    this.#listeners.clear();
  }

  async #receive(message: WireMessage): Promise<void> {
    switch (message.kind) {
      case 'result':
        this.#settle(message.id, (p) => p.resolve(message.result));
        return;
      case 'error':
        this.#settle(message.id, (p) => p.reject(new RpcError(message.message)));
        return;
      case 'notify':
        for (const handler of this.#listeners.get(message.method) ?? []) {
          (handler as NotificationHandler<unknown>)(message.params);
        }
        return;
      case 'request':
        await this.#serve(message.id, message.method, message.params);
        return;
    }
  }

  async #serve(id: number, method: string, params: unknown): Promise<void> {
    const handlers = this.#handlers as Partial<Record<string, (p: unknown) => unknown>>;
    const handler = handlers[method];
    if (!handler) {
      this.#transport.post({ kind: 'error', id, message: `Unknown method: ${method}` });
      return;
    }
    try {
      const result = await handler(params);
      this.#transport.post({ kind: 'result', id, result });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.#transport.post({ kind: 'error', id, message: text });
    }
  }

  #settle(
    id: number,
    fn: (pending: { resolve: (v: unknown) => void; reject: (e: Error) => void }) => void,
  ): void {
    const pending = this.#pending.get(id);
    if (!pending) return;
    this.#pending.delete(id);
    fn(pending);
  }
}

function isWireMessage(value: unknown): value is WireMessage {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false;
  const { kind } = value;
  return kind === 'request' || kind === 'result' || kind === 'error' || kind === 'notify';
}
