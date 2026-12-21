/**
 * Domain model shared by the extension host and the webview.
 * Everything here must be JSON-serialisable: it crosses the postMessage boundary.
 */

/** Pseudo-hash used for the "uncommitted changes" row. */
export const UNCOMMITTED = '*';

export interface Person {
  readonly name: string;
  readonly email: string;
}

export interface Commit {
  readonly hash: string;
  readonly parents: readonly string[];
  readonly author: Person;
  /** Unix epoch, seconds. */
  readonly authorDate: number;
  readonly subject: string;
}

export type RefKind = 'head' | 'remote' | 'tag';

export interface Ref {
  readonly kind: RefKind;
  /** Short name, e.g. `main`, `origin/main`, `v1.0.0`. */
  readonly name: string;
  /** Commit the ref points at (tags are peeled to their commit). */
  readonly hash: string;
  /** For local branches: the short name of the upstream, e.g. `origin/main`. */
  readonly upstream?: string;
  /** For remote branches: the remote's name, e.g. `origin`. */
  readonly remote?: string;
}

export interface HeadState {
  /** Commit HEAD points at; undefined in an empty repository. */
  readonly hash?: string;
  /** Checked-out branch; undefined when HEAD is detached. */
  readonly branch?: string;
}

export interface RepoInfo {
  /** Absolute file-system path of the repository root. Used as its id. */
  readonly root: string;
  readonly name: string;
}

export interface GraphQuery {
  readonly repo: string;
  readonly limit: number;
  /** Restrict to these refs (full names, e.g. `refs/heads/main`). Empty means all refs. */
  readonly branches: readonly string[];
}

export interface GraphData {
  readonly repo: string;
  readonly commits: readonly Commit[];
  readonly refs: readonly Ref[];
  readonly head: HeadState;
  /** Number of files with uncommitted changes (0 hides the row). */
  readonly uncommitted: number;
  /** True when more commits exist past `limit`. */
  readonly hasMore: boolean;
  /**
   * Full ref names the graph is limited to. Empty means every ref.
   * Stale names from the query are omitted.
   */
  readonly branches: readonly string[];
}

export type FileStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T';

export interface FileChange {
  readonly status: FileStatus;
  /** Repository-relative path (the new path for renames). */
  readonly path: string;
  /** Previous path, for renames and copies. */
  readonly oldPath?: string;
  /** Lines added/removed; undefined for binary files. */
  readonly additions?: number;
  readonly deletions?: number;
}

export interface CommitDetails {
  readonly hash: string;
  readonly parents: readonly string[];
  readonly author: Person;
  readonly authorDate: number;
  readonly committer: Person;
  readonly commitDate: number;
  /** Full message, including body. */
  readonly message: string;
  /** Ref the file diffs are against (first parent; empty tree for root commits). */
  readonly baseRef: string;
  readonly files: readonly FileChange[];
}

export type DateFormat = 'relative' | 'absolute';

export interface ViewSettings {
  readonly pageSize: number;
  readonly dateFormat: DateFormat;
  readonly showUncommittedChanges: boolean;
}

// ── Branches overview ─────────────────────────────────────────────────────

export interface Divergence {
  /** Commits on this branch that are not on the other one. */
  readonly ahead: number;
  /** Commits on the other branch that are not on this one. */
  readonly behind: number;
}

export interface BranchSummary {
  readonly kind: 'head' | 'remote';
  readonly name: string;
  readonly hash: string;
  readonly current: boolean;
  readonly subject: string;
  readonly author: Person;
  /** Date of the tip commit, epoch seconds. */
  readonly date: number;
  readonly upstream?: string;
  /** The upstream was deleted on the remote. */
  readonly upstreamGone?: boolean;
  /** Divergence from the upstream. */
  readonly sync?: Divergence;
  /** Divergence from the repository's default branch. */
  readonly base?: Divergence;
  /** Fully merged into the default branch. */
  readonly merged: boolean;
}

export interface TagSummary {
  readonly name: string;
  readonly hash: string;
  readonly date: number;
  readonly subject: string;
}

export interface BranchOverview {
  readonly repo: string;
  /** The branch others are compared against, e.g. `main`. */
  readonly defaultBranch?: string;
  readonly branches: readonly BranchSummary[];
  readonly tags: readonly TagSummary[];
}

// ── File history ──────────────────────────────────────────────────────────

export interface FileHistoryEntry {
  readonly hash: string;
  readonly parents: readonly string[];
  readonly author: Person;
  readonly authorDate: number;
  readonly subject: string;
  /** The file's path in this commit. */
  readonly path: string;
  /** Set when the file was renamed in this commit. */
  readonly oldPath?: string;
  readonly status: FileStatus;
  readonly additions?: number;
  readonly deletions?: number;
}

export interface FileHistory {
  readonly repo: string;
  readonly path: string;
  readonly entries: readonly FileHistoryEntry[];
  readonly hasMore: boolean;
}

/** The file in the active editor, when it belongs to an open repository. */
export interface ActiveFile {
  readonly repo: string;
  readonly path: string;
}

export type ViewId = 'graph' | 'branches' | 'history';

// ── Working tree (sidebar) ────────────────────────────────────────────────

/**
 * A file's state in one area of the working copy. Besides the commit
 * statuses, `U` marks a merge conflict and `?` an untracked file.
 */
export type WorkingStatus = FileStatus | 'U' | '?';

export interface WorkingChange {
  readonly path: string;
  /** Previous path, for staged renames and copies. */
  readonly oldPath?: string;
  readonly status: WorkingStatus;
}

/** `git status`, split the way Source Control shows it. */
export interface WorkingChanges {
  /** In the index, ready to commit. */
  readonly staged: readonly WorkingChange[];
  /** Not staged: edits, deletions, untracked files and conflicts. */
  readonly unstaged: readonly WorkingChange[];
}

export interface RepoChanges extends WorkingChanges {
  readonly repo: RepoInfo;
  readonly operation?: OperationState;
}

// ── Unfinished operations ─────────────────────────────────────────────────

/** Git operations that can stop halfway and wait for the person. Also the Git subcommand's name. */
export type OperationKind = 'merge' | 'rebase' | 'cherry-pick' | 'revert';

export interface OperationState {
  readonly kind: OperationKind;
  /** What is being applied, e.g. `a1b2c3d Fix login` or `feature/login`. */
  readonly detail?: string;
  /** Files that still have conflicts. Zero means it can continue. */
  readonly conflicts: number;
  /** For a rebase: which commit of how many it stopped at. */
  readonly progress?: { readonly step: number; readonly total: number };
}

export const OPERATION_ACTIONS = ['continue', 'skip', 'abort', 'resolve'] as const;
/** `resolve` opens Source Control; the others are passed to Git. */
export type OperationAction = (typeof OPERATION_ACTIONS)[number];
