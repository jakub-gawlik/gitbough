import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import {
  type BranchOverview,
  type BranchSummary,
  type Commit,
  type CommitDetails,
  type Divergence,
  type FileHistory,
  type GraphData,
  type GraphQuery,
  type HeadState,
  type OperationState,
  type Ref,
  type RepoInfo,
  UNCOMMITTED,
  type WorkingChanges,
} from '../../shared/model.ts';
import { GitError, type RunOptions, runGit } from './cli.ts';
import type { GitRepository } from './gitApi.ts';
import {
  BRANCH_FORMAT,
  countStatusEntries,
  LOG_FORMAT,
  parseBranchSummaries,
  parseDiff,
  parseFileHistory,
  parseLog,
  parsePathList,
  parseRefs,
  parseStatus,
  REF_FORMAT,
} from './parsers.ts';

/** `default` fast-forwards when it can; `no-ff` always records a merge commit. */
export type MergeMode = 'default' | 'no-ff' | 'ff-only';
export type MergeOutcome = 'merged' | 'up-to-date' | 'conflicts';
/** `empty`: the changes are already there, so there was nothing to commit. */
export type ApplyOutcome = 'done' | 'conflicts' | 'empty';
export type ResetMode = 'soft' | 'mixed' | 'hard';

export interface ResetImpact {
  /** Commits that would no longer be on the branch. */
  readonly commits: number;
  /** Tracked files with uncommitted changes, which a hard reset loses. */
  readonly changedFiles: number;
}

/** What is needed to put a deleted branch or tag back. */
export interface DeletedRef {
  /** Full name, e.g. `refs/heads/topic`. */
  readonly ref: string;
  /** What it pointed at: for an annotated tag, the tag object and not its commit. */
  readonly object: string;
  /** Branch settings, which Git deletes with the branch. */
  readonly upstream?: { readonly remote: string; readonly ref: string };
}

export interface GraphOptions {
  readonly showRemoteBranches: boolean;
  readonly showTags: boolean;
  readonly showUncommittedChanges: boolean;
}

const EMPTY_TREE = {
  sha1: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  sha256: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321',
} as const;

/** One Git repository: reads history through the CLI, syncs through the Git API. */
export class Repository {
  readonly api: GitRepository;
  readonly #gitPath: string;
  #emptyTree: Promise<string> | undefined;
  #gitDir: Promise<string> | undefined;

  constructor(api: GitRepository, gitPath: string) {
    this.api = api;
    this.#gitPath = gitPath;
  }

  get root(): string {
    return this.api.rootUri.fsPath;
  }

  get info(): RepoInfo {
    return { root: this.root, name: path.basename(this.root) };
  }

  git(args: readonly string[], options?: RunOptions): Promise<string> {
    return runGit(this.#gitPath, this.root, args, options);
  }

  // ── Reading ───────────────────────────────────────────────────────────

  async head(): Promise<HeadState> {
    const [hash, branch] = await Promise.all([
      this.git(['rev-parse', '--verify', '--quiet', 'HEAD'], { okCodes: [0, 1, 128] }),
      this.git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { okCodes: [0, 1, 128] }),
    ]);
    return {
      ...(hash.trim() && { hash: hash.trim() }),
      ...(branch.trim() && { branch: branch.trim() }),
    };
  }

  async refs(): Promise<Ref[]> {
    const output = await this.git([
      'for-each-ref',
      `--format=${REF_FORMAT}`,
      'refs/heads',
      'refs/remotes',
      'refs/tags',
    ]);
    return parseRefs(output);
  }

  async loadGraph(query: GraphQuery, options: GraphOptions): Promise<GraphData> {
    const [head, allRefs] = await Promise.all([this.head(), this.refs()]);
    const refs = allRefs.filter(
      (ref) =>
        (ref.kind !== 'remote' || options.showRemoteBranches) &&
        (ref.kind !== 'tag' || options.showTags),
    );

    const { revisions, branches } = revisionsFor(query.branches, allRefs, refs, head);
    const empty: GraphData = {
      repo: this.root,
      refs,
      head,
      uncommitted: 0,
      hasMore: false,
      commits: [],
      branches,
    };
    if (revisions.length === 0) return empty;

    const [log, status] = await Promise.all([
      this.git([
        'log',
        '--date-order',
        `--max-count=${query.limit + 1}`,
        `--format=${LOG_FORMAT}`,
        '--end-of-options',
        ...revisions,
        '--',
      ]),
      options.showUncommittedChanges && head.hash
        ? this.git(['status', '--porcelain=v1', '-z'])
        : Promise.resolve(''),
    ]);

    const commits = parseLog(log);
    const hasMore = commits.length > query.limit;
    if (hasMore) commits.length = query.limit;
    const uncommitted = countStatusEntries(status);

    // The page is the newest commits. An old HEAD falls off it, and the
    // uncommitted row needs that commit as its parent.
    if (
      options.showUncommittedChanges &&
      uncommitted > 0 &&
      head.hash &&
      !commits.some((commit) => commit.hash === head.hash)
    ) {
      const [headCommit] = parseLog(
        await this.git(['log', '-1', `--format=${LOG_FORMAT}`, '--end-of-options', 'HEAD', '--']),
      );
      if (headCommit) insertCommit(commits, headCommit);
    }

    return { ...empty, commits, hasMore, uncommitted };
  }

  async details(hash: string): Promise<CommitDetails> {
    return hash === UNCOMMITTED ? this.#workingTreeDetails() : this.#commitDetails(hash);
  }

  async #commitDetails(hash: string): Promise<CommitDetails> {
    const US = '\x1f';
    const meta = await this.git([
      'show',
      '--no-patch',
      `--format=%H${US}%P${US}%an${US}%ae${US}%at${US}%cn${US}%ce${US}%ct${US}%B`,
      '--end-of-options',
      hash,
    ]);
    const [
      full = hash,
      parentList = '',
      an = '',
      ae = '',
      at = '0',
      cn = '',
      ce = '',
      ct = '0',
      ...body
    ] = meta.split(US);
    const parents = parentList ? parentList.split(' ') : [];
    const baseRef = parents[0] ?? (await this.emptyTree());

    const diff = (mode: string): Promise<string> =>
      this.git(['diff', '-z', '--find-renames', mode, '--end-of-options', baseRef, full, '--']);
    const [nameStatus, numstat] = await Promise.all([diff('--name-status'), diff('--numstat')]);

    return {
      hash: full,
      parents,
      author: { name: an, email: ae },
      authorDate: Number(at),
      committer: { name: cn, email: ce },
      commitDate: Number(ct),
      message: body.join(US).trim(),
      baseRef,
      files: parseDiff(nameStatus, numstat),
    };
  }

  async #workingTreeDetails(): Promise<CommitDetails> {
    const head = await this.head();
    const base = head.hash ?? (await this.emptyTree());
    const [nameStatus, numstat, untracked] = await Promise.all([
      this.git(['diff', '-z', '--find-renames', '--name-status', base, '--']),
      this.git(['diff', '-z', '--find-renames', '--numstat', base, '--']),
      this.git(['ls-files', '-z', '--others', '--exclude-standard']),
    ]);
    const now = Math.floor(Date.now() / 1000);
    const nobody = { name: '', email: '' };
    return {
      hash: UNCOMMITTED,
      parents: head.hash ? [head.hash] : [],
      author: nobody,
      authorDate: now,
      committer: nobody,
      commitDate: now,
      message: 'Uncommitted changes',
      baseRef: base,
      files: [
        ...parseDiff(nameStatus, numstat),
        ...parsePathList(untracked).map((p) => ({ status: 'A' as const, path: p })),
      ],
    };
  }

  // ── Branches overview ─────────────────────────────────────────────────

  async branchOverview(): Promise<BranchOverview> {
    const output = await this.git([
      'for-each-ref',
      '--sort=-creatordate',
      `--format=${BRANCH_FORMAT}`,
      'refs/heads',
      'refs/remotes',
      'refs/tags',
    ]);
    const { branches, tags } = parseBranchSummaries(output);
    const defaultBranch = await this.defaultBranch(branches);

    const merged = defaultBranch
      ? new Set(
          (
            await this.git([
              'for-each-ref',
              `--merged=${defaultBranch}`,
              '--format=%(refname:short)',
              'refs/heads',
            ])
          ).split('\n'),
        )
      : new Set<string>();

    // Divergence from the default branch for every other local branch.
    const compared = branches.filter((b) => b.kind === 'head' && b.name !== defaultBranch);
    const divergence = new Map<string, Divergence>();
    if (defaultBranch) {
      await mapLimit(compared, 6, async (branch) => {
        divergence.set(
          branch.name,
          await this.divergence(defaultBranch, `refs/heads/${branch.name}`),
        );
      });
    }

    // Remote branches already represented by a local branch (tracked, or of the same name) are not repeated.
    const locals = new Set(branches.filter((b) => b.kind === 'head').map((b) => b.name));
    const tracked = new Set(
      branches.flatMap((b) => (b.kind === 'head' && b.upstream ? [b.upstream] : [])),
    );
    const represented = (name: string): boolean =>
      tracked.has(name) || locals.has(name.slice(name.indexOf('/') + 1));
    const summaries: BranchSummary[] = branches
      .filter((b) => b.kind === 'head' || !represented(b.name))
      .map((b) => {
        const base = divergence.get(b.name);
        return {
          ...b,
          merged: b.kind === 'head' && b.name !== defaultBranch && merged.has(b.name),
          ...(base && { base }),
        };
      });

    return { repo: this.root, ...(defaultBranch && { defaultBranch }), branches: summaries, tags };
  }

  /** The branch others are compared against: origin's HEAD, else main/master, else the current branch. */
  async defaultBranch(
    branches: readonly { kind: string; name: string; current: boolean }[],
  ): Promise<string | undefined> {
    const locals = new Set(branches.filter((b) => b.kind === 'head').map((b) => b.name));
    const originHead = (
      await this.git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], {
        okCodes: [0, 1, 128],
      })
    ).trim();
    const fromOrigin = originHead.slice(originHead.indexOf('/') + 1);
    if (fromOrigin && locals.has(fromOrigin)) return fromOrigin;
    for (const candidate of ['main', 'master', 'trunk', 'develop'])
      if (locals.has(candidate)) return candidate;
    return branches.find((b) => b.current)?.name;
  }

  async divergence(base: string, ref: string): Promise<Divergence> {
    const output = await this.git([
      'rev-list',
      '--left-right',
      '--count',
      `${base}...${ref}`,
      '--',
    ]);
    const [behind = '0', ahead = '0'] = output.trim().split(/\s+/);
    return { ahead: Number(ahead), behind: Number(behind) };
  }

  // ── File history ──────────────────────────────────────────────────────

  async fileHistory(file: string, limit: number): Promise<FileHistory> {
    const output = await this.git([
      'log',
      '--follow',
      '--find-renames',
      '--numstat',
      `--max-count=${limit + 1}`,
      `--format=${LOG_FORMAT}`,
      '--',
      file,
    ]);
    let entries = parseFileHistory(output, false);
    const hasMore = entries.length > limit;
    if (hasMore) entries = entries.slice(0, limit);
    else entries = parseFileHistory(output, true);
    return { repo: this.root, path: file, entries, hasMore };
  }

  /** Tracked files, for the file picker. */
  async trackedFiles(): Promise<string[]> {
    return parsePathList(await this.git(['ls-files', '-z']));
  }

  /** File contents at a revision, or `undefined` if it does not exist there. */
  async show(ref: string, file: string): Promise<string | undefined> {
    try {
      return await this.git(['show', '--end-of-options', `${ref}:${file}`]);
    } catch (error) {
      if (error instanceof GitError) return undefined;
      throw error;
    }
  }

  /** Hash of the empty tree in this repository's object format. */
  emptyTree(): Promise<string> {
    this.#emptyTree ??= this.#resolveEmptyTree().catch((error: unknown) => {
      this.#emptyTree = undefined;
      throw error;
    });
    return this.#emptyTree;
  }

  async #resolveEmptyTree(): Promise<string> {
    const format = await this.git(['rev-parse', '--show-object-format'], {
      okCodes: [0, 128, 129],
    });
    return format.trim() === 'sha256' ? EMPTY_TREE.sha256 : EMPTY_TREE.sha1;
  }

  // ── Local writes (Git CLI; the Git extension notices and refreshes) ────

  /** Staged and unstaged changes, as in Source Control. */
  async changes(): Promise<WorkingChanges> {
    return parseStatus(await this.git(['status', '--porcelain=v1', '-z', '--untracked-files=all']));
  }

  /**
   * Adds paths to the index; `-A` also stages their deletion. No paths stages
   * everything. Paths are literal, so names like `:x` or `*.ts` are not patterns.
   */
  async stage(paths: readonly string[]): Promise<void> {
    await this.git(['--literal-pathspecs', 'add', '-A', '--', ...(paths.length ? paths : ['.'])]);
  }

  /**
   * Records the index as a new commit. The message is one argument (no shell),
   * so it may contain anything. Hooks and signing run as they would in a terminal.
   */
  async commit(message: string): Promise<void> {
    // Git explains "nothing to commit" on stdout, which GitError would lose.
    if (!(await this.#hasStaged())) throw new Error('Nothing is staged to commit.');
    await this.git(['commit', '--quiet', '-m', message]);
  }

  /**
   * Resets paths in the index to HEAD; before the first commit, removes them
   * from it. No paths unstages everything.
   */
  async unstage(paths: readonly string[]): Promise<void> {
    await this.git([
      '--literal-pathspecs',
      'reset',
      '-q',
      ...(paths.length ? ['--', ...paths] : []),
    ]);
  }

  async checkout(target: string, options: { detach?: boolean } = {}): Promise<void> {
    await this.git(['switch', ...(options.detach ? ['--detach'] : []), '--end-of-options', target]);
  }

  async createBranch(name: string, at: string, checkout: boolean): Promise<void> {
    await this.git(checkout ? ['switch', '--create', name, at] : ['branch', name, at]);
  }

  async trackRemoteBranch(local: string, remoteBranch: string): Promise<void> {
    await this.git(['switch', '--create', local, '--track', remoteBranch]);
  }

  async renameBranch(from: string, to: string): Promise<void> {
    await this.git(['branch', '-m', from, to]);
  }

  async deleteBranch(name: string, force: boolean): Promise<DeletedRef> {
    const deleted = await this.#describeRef(`refs/heads/${name}`);
    await this.git(['branch', force ? '-D' : '-d', name]);
    return deleted;
  }

  /**
   * Merges `ref` into the current branch. Conflicts are an outcome, not an
   * error: the merge is left in progress for the person to resolve.
   */
  async merge(ref: string, mode: MergeMode): Promise<MergeOutcome> {
    await this.#requireIdle();
    const flags = { default: [], 'no-ff': ['--no-ff'], 'ff-only': ['--ff-only'] }[mode];
    let stdout: string;
    try {
      stdout = await this.git(['merge', '--no-edit', ...flags, '--end-of-options', ref]);
    } catch (error) {
      if ((await this.#conflictCount()) > 0) return 'conflicts';
      throw error;
    }
    return /Already up.to.date/i.test(stdout) ? 'up-to-date' : 'merged';
  }

  /** Copies a commit onto the current branch. A merge commit needs `mainline`, the parent to compare with. */
  async cherryPick(hash: string, mainline?: number): Promise<ApplyOutcome> {
    return this.#apply('cherry-pick', hash, mainline);
  }

  /** Adds a commit that undoes another. A merge commit needs `mainline`, the parent to go back to. */
  async revert(hash: string, mainline?: number): Promise<ApplyOutcome> {
    return this.#apply('revert', hash, mainline);
  }

  async #apply(
    kind: 'cherry-pick' | 'revert',
    hash: string,
    mainline: number | undefined,
  ): Promise<ApplyOutcome> {
    requireHash(hash);
    await this.#requireIdle();
    const args = [
      kind,
      ...(kind === 'revert' ? ['--no-edit'] : []),
      ...(mainline === undefined ? [] : ['-m', String(mainline)]),
      hash,
    ];
    const outcome = await this.#stoppable(args);
    // An empty cherry-pick waits for an answer. Nothing was applied, so just forget it.
    if (outcome === 'empty' && (await this.operation())) await this.git([kind, '--quit']);
    return outcome;
  }

  /** Runs a command that may stop for conflicts, or because it has nothing to commit. */
  async #stoppable(args: readonly string[]): Promise<ApplyOutcome> {
    try {
      await this.git(args);
      return 'done';
    } catch (error) {
      if ((await this.#conflictCount()) > 0) return 'conflicts';
      // Exit code 1 with an index equal to HEAD means there was nothing to commit.
      // Anything else (a failed hook or signature, say) is a real error.
      if (error instanceof GitError && error.exitCode === 1 && !(await this.#hasStaged())) {
        return 'empty';
      }
      throw error;
    }
  }

  /** Moves the current branch to a commit. `hard` also throws away uncommitted changes. */
  async reset(hash: string, mode: ResetMode): Promise<void> {
    requireHash(hash);
    await this.#requireIdle();
    await this.git(['reset', '--quiet', `--${mode}`, hash, '--']);
  }

  /** What a reset to `hash` would affect. */
  async resetImpact(hash: string): Promise<ResetImpact> {
    requireHash(hash);
    const [commits, status] = await Promise.all([
      this.git(['rev-list', '--count', `${hash}..HEAD`, '--']),
      // A hard reset leaves untracked files alone.
      this.git(['status', '--porcelain=v1', '-z', '--untracked-files=no']),
    ]);
    return { commits: Number(commits.trim()), changedFiles: countStatusEntries(status) };
  }

  /** A commit's parents with their subjects, first parent first. */
  async parentsOf(hash: string): Promise<{ hash: string; subject: string }[]> {
    requireHash(hash);
    const parents = (await this.git(['log', '-1', '--format=%P', hash, '--'])).trim();
    if (!parents) return [];
    const output = await this.git([
      'log',
      '--no-walk=unsorted',
      '--format=%H%x1f%s',
      ...parents.split(' '),
      '--',
    ]);
    return output
      .trim()
      .split('\n')
      .map((line) => {
        const [parent = '', subject = ''] = line.split('\x1f');
        return { hash: parent, subject };
      });
  }

  // ── Unfinished operations ─────────────────────────────────────────────

  /** The merge, rebase, cherry-pick or revert that stopped halfway, if any. */
  async operation(): Promise<OperationState | undefined> {
    const found = await this.#findOperation();
    return found && { ...found, conflicts: await this.#conflictCount() };
  }

  /** Git keeps its progress as files in the Git directory, and has no command that reports it. */
  async #findOperation(): Promise<Omit<OperationState, 'conflicts'> | undefined> {
    this.#gitDir ??= this.git(['rev-parse', '--absolute-git-dir']).then((out) => out.trim());
    let dir: string;
    try {
      dir = await this.#gitDir;
    } catch (error) {
      this.#gitDir = undefined;
      throw error;
    }
    const read = async (...parts: string[]): Promise<string | undefined> => {
      try {
        return (await readFile(path.join(dir, ...parts), 'utf8')).trim();
      } catch {
        return undefined;
      }
    };

    // First: a rebase uses the other operations' files for its own steps.
    for (const [folder, stepFile, totalFile] of [
      ['rebase-merge', 'msgnum', 'end'],
      ['rebase-apply', 'next', 'last'],
    ] as const) {
      const branch = await read(folder, 'head-name');
      // `git am` also uses rebase-apply, but has no head-name.
      if (branch === undefined) continue;
      const step = Number(await read(folder, stepFile));
      const total = Number(await read(folder, totalFile));
      return {
        kind: 'rebase',
        ...(branch.startsWith('refs/heads/') && { detail: branch.slice('refs/heads/'.length) }),
        ...(step > 0 && total > 0 && { progress: { step, total } }),
      };
    }

    if (await read('MERGE_HEAD')) {
      const subject = (await read('MERGE_MSG'))?.split('\n')[0];
      return { kind: 'merge', ...(subject && { detail: subject }) };
    }
    for (const [kind, file] of [
      ['cherry-pick', 'CHERRY_PICK_HEAD'],
      ['revert', 'REVERT_HEAD'],
    ] as const) {
      const hash = await read(file);
      if (!hash) continue;
      const detail = (await this.git(['log', '-1', '--format=%h %s', hash, '--'])).trim();
      return { kind, ...(detail && { detail }) };
    }
    // Several commits picked in a terminal: between two of them only the to-do list remains.
    const next = (await read('sequencer', 'todo'))?.split(' ')[0];
    if (next === 'pick') return { kind: 'cherry-pick' };
    if (next === 'revert') return { kind: 'revert' };
    return undefined;
  }

  /** Finishes the operation, or goes on until it stops again. */
  async continueOperation(): Promise<ApplyOutcome> {
    const { kind, conflicts } = await this.#requireOperation();
    if (conflicts > 0) {
      const files = conflicts === 1 ? '1 file still has' : `${conflicts} files still have`;
      throw new Error(`${files} conflicts. Resolve and stage first.`);
    }
    return this.#stoppable([kind, '--continue']);
  }

  /** Leaves out the commit the operation stopped at and goes on. */
  async skipOperation(): Promise<ApplyOutcome> {
    const { kind } = await this.#requireOperation();
    if (kind === 'merge') throw new Error('A merge has no step to skip. Abort it instead.');
    return this.#stoppable([kind, '--skip']);
  }

  /** Goes back to how things were before the operation started. */
  async abortOperation(): Promise<void> {
    const { kind } = await this.#requireOperation();
    await this.git([kind, '--abort']);
  }

  async #requireOperation(): Promise<OperationState> {
    const operation = await this.operation();
    if (!operation) throw new Error('There is no unfinished operation.');
    return operation;
  }

  async #requireIdle(): Promise<void> {
    const operation = await this.#findOperation();
    if (operation) {
      throw new Error(`A ${operation.kind} is already in progress. Finish or abort it first.`);
    }
  }

  async #conflictCount(): Promise<number> {
    return parsePathList(await this.git(['diff', '--name-only', '--diff-filter=U', '-z'])).length;
  }

  async #hasStaged(): Promise<boolean> {
    // Exits 0 when the index matches HEAD, 1 when it differs.
    try {
      await this.git(['diff', '--cached', '--quiet']);
      return false;
    } catch (error) {
      if (error instanceof GitError && error.exitCode === 1) return true;
      throw error;
    }
  }

  async createTag(name: string, at: string, message?: string): Promise<void> {
    await this.git(message ? ['tag', '-a', name, '-m', message, at] : ['tag', name, at]);
  }

  async deleteTag(name: string): Promise<DeletedRef> {
    const deleted = await this.#describeRef(`refs/tags/${name}`);
    await this.git(['tag', '-d', name]);
    return deleted;
  }

  async #describeRef(ref: string): Promise<DeletedRef> {
    const output = await this.git([
      'for-each-ref',
      '--format=%(objectname)%1f%(upstream:remotename)%1f%(upstream:remoteref)',
      ref,
    ]);
    const [object, remote, remoteRef] = output.trimEnd().split('\x1f');
    if (!object) throw new Error(`${ref} does not exist`);
    return { ref, object, ...(remote && remoteRef && { upstream: { remote, ref: remoteRef } }) };
  }

  /** Puts back a deleted branch or tag. Fails if the name has been taken since. */
  async restoreRef({ ref, object, upstream }: DeletedRef): Promise<void> {
    // The empty old value means "only if it does not exist".
    await this.git(['update-ref', '-m', 'GitBough: undo delete', ref, object, '']);
    if (upstream) {
      const section = `branch.${ref.slice('refs/heads/'.length)}`;
      await this.git(['config', `${section}.remote`, upstream.remote]);
      await this.git(['config', `${section}.merge`, upstream.ref]);
    }
  }

  async isValidRefName(name: string, kind: 'branch' | 'tag'): Promise<boolean> {
    const prefix = kind === 'branch' ? 'refs/heads/' : 'refs/tags/';
    try {
      await this.git(['check-ref-format', `${prefix}${name}`]);
      return !name.startsWith('-');
    } catch {
      return false;
    }
  }

  // ── Network (Git API where possible, for VS Code's credential prompts) ─

  fetchAll(): Promise<void> {
    // Omitting prune lets the user's fetch.prune config decide.
    return this.api.fetch({ all: true });
  }

  pull(): Promise<void> {
    return this.api.pull();
  }

  push(remote: string, branch: string, setUpstream: boolean): Promise<void> {
    return this.api.push(remote, branch, setUpstream);
  }

  async pushTag(remote: string, tag: string): Promise<void> {
    if (!(await this.isValidRefName(tag, 'tag'))) {
      throw new Error(`"${tag}" is not a valid tag name`);
    }
    await this.api.push(remote, `refs/tags/${tag}`);
  }

  async deleteRemoteBranch(remote: string, branch: string): Promise<void> {
    if (!(await this.isValidRefName(branch, 'branch'))) {
      throw new Error(`"${branch}" is not a valid branch name`);
    }
    await this.api.push(remote, `:refs/heads/${branch}`);
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. */
async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++] as T;
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Guards commands that have no `--end-of-options`: only a full hash gets through. */
function requireHash(hash: string): void {
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(hash)) throw new Error(`Not a commit hash: ${hash}`);
}

/** Full ref name, e.g. `refs/remotes/origin/main`. */
export function fullRefName(ref: Ref): string {
  const prefix = { head: 'refs/heads/', remote: 'refs/remotes/', tag: 'refs/tags/' }[ref.kind];
  return `${prefix}${ref.name}`;
}

/**
 * Revisions to pass to `git log`. Only ever full ref names that exist, or
 * `HEAD` — never raw user input — so nothing can be parsed as an option.
 * `branches` is the filter that actually applied; unknown names are dropped,
 * and a filter that matches nothing is treated as "every ref".
 */
function revisionsFor(
  selected: readonly string[],
  allRefs: readonly Ref[],
  visibleRefs: readonly Ref[],
  head: HeadState,
): { revisions: string[]; branches: readonly string[] } {
  if (selected.length > 0) {
    const known = new Set(allRefs.map(fullRefName));
    const branches = selected.filter((name) => known.has(name));
    if (branches.length > 0) return { revisions: [...branches], branches };
  }
  const revisions = visibleRefs.map(fullRefName);
  if (head.hash) revisions.push('HEAD');
  return { revisions, branches: [] };
}

/**
 * Inserts a commit into a newest-first list. Author date picks the spot;
 * a child already in the list stays above it, and a parent stays below.
 */
function insertCommit(commits: Commit[], commit: Commit): void {
  let index = commits.findIndex((existing) => existing.authorDate < commit.authorDate);
  if (index === -1) index = commits.length;

  const parents = new Set(commit.parents);
  let lastChild = -1;
  let firstParent = commits.length;
  for (let i = 0; i < commits.length; i++) {
    const existing = commits[i];
    if (!existing) continue;
    if (existing.parents.includes(commit.hash)) lastChild = i;
    else if (parents.has(existing.hash)) firstParent = Math.min(firstParent, i);
  }
  if (lastChild < firstParent) {
    if (index <= lastChild) index = lastChild + 1;
    if (index > firstParent) index = firstParent;
  } else {
    index = firstParent;
  }
  commits.splice(index, 0, commit);
}
