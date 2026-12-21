/**
 * The contract between the extension host and the webview.
 *
 * The webview asks the host for data with typed requests; the host pushes
 * state changes with notifications. Both directions are checked at compile
 * time through the maps below — add a method here and both sides must agree.
 * (They are type aliases, not interfaces, so they satisfy the index-signature
 * constraints of `RequestMap` and `NotificationMap`.)
 */
import type {
  ActiveFile,
  BranchOverview,
  CommitDetails,
  FileChange,
  FileHistory,
  GraphData,
  GraphQuery,
  OperationAction,
  OperationState,
  Ref,
  RepoChanges,
  RepoInfo,
  ViewId,
  ViewSettings,
  WorkingChange,
} from './model.ts';

/** Ref and commit commands the webview may run directly (not only from menus). */
export const RUNNABLE_COMMANDS = [
  'gitbough.commit.createBranch',
  'gitbough.commit.createTag',
  'gitbough.branch.checkout',
  'gitbough.branch.rename',
  'gitbough.branch.delete',
  'gitbough.branch.push',
  'gitbough.branch.pull',
  'gitbough.remoteBranch.checkout',
  'gitbough.remoteBranch.delete',
  'gitbough.tag.push',
  'gitbough.tag.delete',
] as const;

export type RunnableCommand = (typeof RUNNABLE_COMMANDS)[number];

/** The argument such a command receives, as in `data-vscode-context`. */
export interface CommandContext {
  readonly repo: string;
  readonly hash: string;
  readonly subject?: string;
  readonly refName?: string;
  readonly upstream?: string;
  /** Set by one-click buttons: act on the obvious target without asking (e.g. push to upstream only). */
  readonly quick?: boolean;
}

/** Requests the webview sends to the host. */
export type HostRequests = {
  'graph/load': { params: GraphQuery; result: GraphData };
  'commit/details': { params: { repo: string; hash: string }; result: CommitDetails };
  /** Opens a native multi-select picker; resolves to `null` when cancelled. */
  'branches/pick': {
    params: { repo: string; selected: readonly string[] };
    result: readonly string[] | null;
  };
  'ref/checkout': { params: { repo: string; ref: Ref }; result: void };
  'repo/fetch': { params: { repo: string }; result: void };
  'branches/overview': { params: { repo: string }; result: BranchOverview };
  'file/history': { params: { repo: string; path: string; limit: number }; result: FileHistory };
  /** Opens a native picker over the repository's tracked files. */
  'file/pick': { params: { repo: string }; result: string | null };
  /** The merge, rebase, cherry-pick or revert that is unfinished, if any. */
  'repo/operation': { params: { repo: string }; result: OperationState | null };
  'operation/run': { params: { repo: string; action: OperationAction }; result: void };
  'command/run': { params: { command: RunnableCommand; context: CommandContext }; result: void };
};

/** Fire-and-forget messages from the webview to the host. */
export type HostNotifications = {
  ready: undefined;
  'repo/selected': { repo: string };
  'file/diff': { repo: string; hash: string; baseRef: string; file: FileChange };
  'file/open': { repo: string; hash: string; path: string };
  'clipboard/write': { text: string; label: string };
  'view/changed': { view: ViewId };
};

/** Fire-and-forget messages from the host to the webview. */
export type WebviewNotifications = {
  init: {
    repos: readonly RepoInfo[];
    activeRepo?: string;
    settings: ViewSettings;
    /** View to open with, when a command asked for one. */
    view?: ViewId;
    /** The file in the active editor, when it belongs to an open repository. */
    activeFile?: ActiveFile;
    /** File a command asked File History to open. Distinct from the editor file. */
    historyFile?: ActiveFile;
  };
  /** A command asked for a specific view, e.g. "Show File History". */
  'view/show': { view: ViewId; file?: ActiveFile };
  /** The file in the active editor changed. */
  'editor/active': { file: ActiveFile };
  'repos/changed': { repos: readonly RepoInfo[] };
  'settings/changed': ViewSettings;
  /** Something in the repository changed; reload, keeping the view state. */
  'graph/invalidate': { repo: string };
};

// ── Sidebar ──────────────────────────────────────────────────────────────
// The Activity Bar view is a second, smaller webview with its own messages.

/** Which part of the index a sidebar change belongs to. */
export type ChangeArea = 'staged' | 'unstaged';

/** Requests the sidebar sends to the host. */
export type SidebarHostRequests = {
  /** Commits what is staged. Rejects (and keeps the draft) when Git refuses. */
  'changes/commit': { params: { repo: string; message: string }; result: void };
  'operation/run': { params: { repo: string; action: OperationAction }; result: void };
};

/** Fire-and-forget messages from the sidebar to the host. */
export type SidebarHostNotifications = {
  ready: undefined;
  /** One of the launch buttons: open GitBough on a view. */
  'view/open': { view: ViewId };
  /** Click on a change: open its diff. */
  'change/diff': { repo: string; area: ChangeArea; change: WorkingChange };
  'change/open': { repo: string; path: string };
  /** Stage these changes; none means every unstaged change. */
  'changes/stage': { repo: string; changes: readonly WorkingChange[] };
  /** Unstage these changes; none means every staged change. */
  'changes/unstage': { repo: string; changes: readonly WorkingChange[] };
};

/** Fire-and-forget messages from the host to the sidebar. */
export type SidebarWebviewNotifications = {
  /** The full list of changes, per open repository. Sent on every change. */
  'changes/update': { repos: readonly RepoChanges[] };
};

/** Shape a request map must have. */
export type RequestMap = Record<string, { params: unknown; result: unknown }>;
/** Shape a notification map must have. */
export type NotificationMap = Record<string, unknown>;
