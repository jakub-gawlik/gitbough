/**
 * The sidebar's connection to the extension host, plus its persisted state.
 * The sidebar is its own page, so it acquires its own VS Code API handle.
 */
import type {
  SidebarHostNotifications,
  SidebarHostRequests,
  SidebarWebviewNotifications,
} from '../../shared/protocol.ts';
import { RpcEndpoint, type Transport } from '../../shared/rpc.ts';

interface VsCodeApi<State> {
  postMessage(message: unknown): void;
  getState(): State | undefined;
  setState(state: State): void;
}

declare function acquireVsCodeApi<State>(): VsCodeApi<State>;

export interface SidebarState {
  /** `${repo root}\n${area}` of each collapsed section. */
  readonly collapsed?: readonly string[];
  /** Unsent commit messages, by repository root. */
  readonly drafts?: Readonly<Record<string, string>>;
}

const vscode = acquireVsCodeApi<SidebarState>();

const transport: Transport = {
  post: (message) => vscode.postMessage(message),
  listen: (handler) => {
    const listener = (event: MessageEvent<unknown>): void => handler(event.data);
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  },
};

export const sidebar = new RpcEndpoint<
  SidebarHostRequests,
  Record<never, never>,
  SidebarHostNotifications,
  SidebarWebviewNotifications
>(transport);

export const sidebarState = {
  get(): SidebarState {
    return vscode.getState() ?? {};
  },
  update(patch: Partial<SidebarState>): void {
    vscode.setState({ ...sidebarState.get(), ...patch });
  },
};
