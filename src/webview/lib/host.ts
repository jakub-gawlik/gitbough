/**
 * The webview's connection to the extension host, plus persisted view state.
 */
import type { ViewId } from '../../shared/model.ts';
import type {
  HostNotifications,
  HostRequests,
  WebviewNotifications,
} from '../../shared/protocol.ts';
import { RpcEndpoint, type Transport } from '../../shared/rpc.ts';

interface VsCodeApi<State> {
  postMessage(message: unknown): void;
  getState(): State | undefined;
  setState(state: State): void;
}

declare function acquireVsCodeApi<State>(): VsCodeApi<State>;

/** State VS Code keeps across reloads and restores via the panel serializer. */
export interface PersistedState {
  readonly repo?: string;
  readonly view?: ViewId;
  readonly branches?: readonly string[];
  readonly selected?: string;
  readonly detailsHeight?: number;
  readonly fileView?: 'list' | 'tree';
  readonly followEditor?: boolean;
}

const vscode = acquireVsCodeApi<PersistedState>();

const transport: Transport = {
  post: (message) => vscode.postMessage(message),
  listen: (handler) => {
    const listener = (event: MessageEvent<unknown>): void => handler(event.data);
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  },
};

export const host = new RpcEndpoint<
  HostRequests,
  Record<never, never>,
  HostNotifications,
  WebviewNotifications
>(transport);

export const persisted = {
  get(): PersistedState {
    return vscode.getState() ?? {};
  },
  update(patch: Partial<PersistedState>): void {
    vscode.setState({ ...persisted.get(), ...patch });
  },
};
