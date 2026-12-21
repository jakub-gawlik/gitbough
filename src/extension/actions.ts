/**
 * Everything the user can *do* from the graph. Used both by the webview's
 * native context menus (via commands) and by direct gestures such as
 * double-clicking a branch.
 */
import * as vscode from 'vscode';
import type { OperationAction, Ref } from '../shared/model.ts';
import { GitError } from './git/cli.ts';
import type { GitService } from './git/gitService.ts';
import type {
  ApplyOutcome,
  DeletedRef,
  MergeMode,
  MergeOutcome,
  Repository,
  ResetMode,
} from './git/repository.ts';
import { confirm, pickNameAndAction, pickRemote, pickRemotes } from './ui/prompts.ts';

const short = (hash: string): string => hash.slice(0, 7);
const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

export class Actions {
  private readonly git: GitService;
  /** Called after a change so the graph can refresh without waiting for file watchers. */
  private readonly onDidMutate: (repo: Repository) => void;

  constructor(git: GitService, onDidMutate: (repo: Repository) => void) {
    this.git = git;
    this.onDidMutate = onDidMutate;
  }

  // ── Commits ────────────────────────────────────────────────────────────

  async checkoutCommit(root: string, hash: string): Promise<void> {
    const ok = await confirm(
      `Check out commit ${short(hash)}?`,
      'You will be in "detached HEAD" state. Create a branch if you want to keep commits made from here.',
      'Checkout',
    );
    if (ok) await this.#mutate(root, (repo) => repo.checkout(hash, { detach: true }));
  }

  async createBranch(root: string, hash: string): Promise<void> {
    const repo = this.git.require(root);
    const result = await pickNameAndAction({
      title: `Create branch at ${short(hash)}`,
      placeholder: 'Branch name',
      actions: [
        { id: 'switch', label: '$(git-branch) Create branch "{name}" and switch to it' },
        { id: 'create', label: '$(add) Create branch "{name}"' },
      ],
      validate: (name) => this.#validateNewRef(repo, name, 'branch'),
    });
    if (!result) return;
    await this.#mutate(root, (r) => r.createBranch(result.name, hash, result.action === 'switch'));
  }

  async createTag(root: string, hash: string): Promise<void> {
    const repo = this.git.require(root);
    const result = await pickNameAndAction({
      title: `Create tag at ${short(hash)}`,
      placeholder: 'Tag name, e.g. v1.2.0',
      actions: [
        { id: 'light', label: '$(tag) Create tag "{name}"' },
        {
          id: 'annotated',
          label: '$(note) Create annotated tag "{name}"…',
          detail: 'Stores a message, the tagger and a date',
        },
      ],
      validate: (name) => this.#validateNewRef(repo, name, 'tag'),
    });
    if (!result) return;

    let message: string | undefined;
    if (result.action === 'annotated') {
      message = await vscode.window.showInputBox({
        title: `Annotated tag "${result.name}"`,
        prompt: 'Tag message',
        validateInput: (value) => (value.trim() ? undefined : 'A message is required'),
      });
      if (message === undefined) return;
    }
    await this.#mutate(root, (r) => r.createTag(result.name, hash, message));
  }

  // ── History ────────────────────────────────────────────────────────────

  async cherryPick(root: string, hash: string, subject: string): Promise<void> {
    const branch = await this.#currentBranch(root, 'cherry-picking');
    const mainline = await this.#pickMainline(root, hash, 'Cherry-pick');
    if (mainline === null) return;
    const ok = await confirm(
      `Cherry-pick ${short(hash)} onto "${branch}"?`,
      `A copy of "${subject}" will be committed on "${branch}".`,
      'Cherry-Pick',
    );
    if (!ok) return;
    const outcome = await this.#apply(root, (repo) => repo.cherryPick(hash, mainline));
    if (outcome === 'done') {
      vscode.window.setStatusBarMessage(
        `$(check) Cherry-picked ${short(hash)} onto "${branch}"`,
        4000,
      );
    } else if (outcome === 'empty') {
      void vscode.window.showInformationMessage(
        `"${branch}" already has the changes in ${short(hash)}. Nothing was committed.`,
      );
    } else if (outcome === 'conflicts') {
      await this.#offerConflicts(root, `Cherry-picking ${short(hash)}`, 'Cherry-Pick');
    }
  }

  async revertCommit(root: string, hash: string, subject: string): Promise<void> {
    const branch = await this.#currentBranch(root, 'reverting');
    const mainline = await this.#pickMainline(root, hash, 'Revert');
    if (mainline === null) return;
    const ok = await confirm(
      `Revert ${short(hash)} on "${branch}"?`,
      `A new commit will undo "${subject}". The original commit stays in the history.`,
      'Revert',
    );
    if (!ok) return;
    const outcome = await this.#apply(root, (repo) => repo.revert(hash, mainline));
    if (outcome === 'done') {
      vscode.window.setStatusBarMessage(`$(check) Reverted ${short(hash)} on "${branch}"`, 4000);
    } else if (outcome === 'empty') {
      void vscode.window.showInformationMessage(
        `The changes in ${short(hash)} are already undone on "${branch}". Nothing was committed.`,
      );
    } else if (outcome === 'conflicts') {
      await this.#offerConflicts(root, `Reverting ${short(hash)}`, 'Revert');
    }
  }

  /** Moves the current branch to a commit. Only a hard reset can lose work, so only that asks twice. */
  async resetTo(root: string, hash: string): Promise<void> {
    const branch = await this.#currentBranch(root, 'resetting');
    const items: (vscode.QuickPickItem & { mode: ResetMode })[] = [
      {
        label: '$(diff) Mixed',
        description: 'git reset --mixed',
        detail: 'Keep all changes in your files, unstaged',
        mode: 'mixed',
      },
      {
        label: '$(git-commit) Soft',
        description: 'git reset --soft',
        detail: 'Keep all changes, with those from the removed commits staged',
        mode: 'soft',
      },
      {
        label: '$(warning) Hard',
        description: 'git reset --hard',
        detail: 'Make your files match the commit and discard uncommitted changes',
        mode: 'hard',
      },
    ];
    const choice = await vscode.window.showQuickPick(items, {
      title: `Reset "${branch}" to ${short(hash)}`,
      placeHolder: 'Choose what happens to your changes',
    });
    if (!choice) return;

    if (choice.mode === 'hard') {
      const { commits, changedFiles } = await this.git.require(root).resetImpact(hash);
      const detail = [
        changedFiles > 0
          ? `Uncommitted changes in ${plural(changedFiles, 'file')} will be lost. This cannot be undone.`
          : 'You have no uncommitted changes to lose.',
        ...(commits > 0 ? [`${plural(commits, 'commit')} will no longer be on "${branch}".`] : []),
      ].join('\n\n');
      const ok = await confirm(`Hard reset "${branch}" to ${short(hash)}?`, detail, 'Hard Reset');
      if (!ok) return;
    }

    // `#mutate` reports a failure itself, so success is only known from inside.
    let previous: string | undefined;
    await this.#mutate(root, async (repo) => {
      const { hash: head } = await repo.head();
      await repo.reset(hash, choice.mode);
      previous = head;
    });
    if (previous) {
      vscode.window.setStatusBarMessage(
        `$(check) Reset "${branch}" to ${short(hash)} (was ${short(previous)})`,
        8000,
      );
    }
  }

  /** The banner's buttons. The banner shows the result, so there is nothing more to say on success. */
  async runOperation(root: string, action: OperationAction): Promise<void> {
    switch (action) {
      case 'resolve':
        await vscode.commands.executeCommand('workbench.view.scm');
        return;
      case 'abort': {
        const operation = await this.git.require(root).operation();
        if (!operation) return this.onDidMutate(this.git.require(root));
        const ok = await confirm(
          `Abort the ${operation.kind}?`,
          'Everything goes back to how it was before it started. Conflicts you have resolved since then are lost.',
          'Abort',
        );
        if (ok) await this.#mutate(root, (repo) => repo.abortOperation());
        return;
      }
      case 'continue':
      case 'skip': {
        const outcome = await this.#apply(root, (repo) =>
          action === 'continue' ? repo.continueOperation() : repo.skipOperation(),
        );
        if (outcome === 'empty') {
          void vscode.window.showInformationMessage(
            'There is nothing left to commit for this step. Choose Skip to leave it out.',
          );
        }
        return;
      }
      default:
        throw new Error(`Unknown action: ${String(action satisfies never)}`);
    }
  }

  async #apply(
    root: string,
    operation: (repo: Repository) => Promise<ApplyOutcome>,
  ): Promise<ApplyOutcome | undefined> {
    let outcome: ApplyOutcome | undefined;
    await this.#mutate(root, async (repo) => {
      outcome = await operation(repo);
    });
    return outcome;
  }

  /** Dismissing this is fine: the banner keeps offering the same choices. */
  async #offerConflicts(root: string, what: string, name: string): Promise<void> {
    const resolve = 'Resolve in Source Control';
    const abort = `Abort ${name}`;
    const next = await vscode.window.showWarningMessage(
      `${what} stopped with conflicts. Resolve and stage the files, then choose Continue in GitBough.`,
      resolve,
      abort,
    );
    if (next === resolve) await vscode.commands.executeCommand('workbench.view.scm');
    if (next === abort) await this.#mutate(root, (repo) => repo.abortOperation());
  }

  async #currentBranch(root: string, doing: string): Promise<string> {
    const { branch } = await this.git.require(root).head();
    if (!branch) throw new Error(`Check out a branch first: ${doing} needs one to work on.`);
    return branch;
  }

  /**
   * For a merge commit, asks which parent its changes are measured from.
   * `undefined` for other commits, `null` when cancelled.
   */
  async #pickMainline(
    root: string,
    hash: string,
    verb: string,
  ): Promise<number | undefined | null> {
    const parents = await this.git.require(root).parentsOf(hash);
    if (parents.length < 2) return undefined;
    const choice = await vscode.window.showQuickPick(
      parents.map((parent, i) => ({
        label: `$(git-commit) ${short(parent.hash)} ${parent.subject}`,
        description: i === 0 ? 'the branch merged into (usual choice)' : 'a branch that was merged',
        mainline: i + 1,
      })),
      {
        title: `${verb} merge commit ${short(hash)}`,
        placeHolder: 'Which parent should its changes be compared with?',
      },
    );
    return choice ? choice.mainline : null;
  }

  // ── Index ──────────────────────────────────────────────────────────────

  /** Stages the given paths; an empty list stages every change. */
  async stage(root: string, paths: readonly string[]): Promise<void> {
    await this.#mutate(root, (repo) => repo.stage(paths));
  }

  /** Unstages the given paths; an empty list unstages everything. */
  async unstage(root: string, paths: readonly string[]): Promise<void> {
    await this.#mutate(root, (repo) => repo.unstage(paths));
  }

  /**
   * Commits what is staged. Unlike the other actions it throws instead of
   * showing the error, so the caller can keep the person's message.
   */
  async commit(root: string, message: string): Promise<void> {
    const text = message.trim();
    if (!text) throw new Error('Write a commit message first.');
    await this.#mutate(root, (repo) => repo.commit(text), { reportErrors: false });
  }

  // ── Branches ───────────────────────────────────────────────────────────

  /** Checks out any ref the way a user would expect from a double-click. */
  async checkoutRef(root: string, ref: Ref): Promise<void> {
    switch (ref.kind) {
      case 'head':
        return this.#mutate(root, (repo) => repo.checkout(ref.name));
      case 'remote':
        return this.checkoutRemoteBranch(root, ref.name);
      case 'tag':
        return this.checkoutCommit(root, ref.hash);
    }
  }

  async checkoutRemoteBranch(root: string, remoteBranch: string): Promise<void> {
    const repo = this.git.require(root);
    const suggested = remoteBranch.slice(remoteBranch.indexOf('/') + 1);
    const existing = (await repo.refs()).find((r) => r.kind === 'head' && r.name === suggested);

    if (existing?.upstream === remoteBranch) {
      // A local branch already tracks this remote branch: just switch to it.
      return this.#mutate(root, (r) => r.checkout(suggested));
    }

    let name = suggested;
    if (existing) {
      const chosen = await vscode.window.showInputBox({
        title: `Checkout ${remoteBranch}`,
        prompt: `A local branch "${suggested}" already exists. Choose another name.`,
        value: `${suggested}-2`,
        validateInput: (value) => this.#validateNewRef(repo, value.trim(), 'branch'),
      });
      if (!chosen) return;
      name = chosen.trim();
    }
    await this.#mutate(root, (r) => r.trackRemoteBranch(name, remoteBranch));
  }

  async renameBranch(root: string, branch: string): Promise<void> {
    const repo = this.git.require(root);
    const name = await vscode.window.showInputBox({
      title: `Rename branch "${branch}"`,
      value: branch,
      valueSelection: [branch.lastIndexOf('/') + 1, branch.length],
      validateInput: (value) =>
        value.trim() === branch ? undefined : this.#validateNewRef(repo, value.trim(), 'branch'),
    });
    if (!name || name.trim() === branch) return;
    await this.#mutate(root, (r) => r.renameBranch(branch, name.trim()));
  }

  async deleteBranch(root: string, branch: string): Promise<void> {
    const ok = await confirm(
      `Delete branch "${branch}"?`,
      'The branch will be removed locally.',
      'Delete',
    );
    if (!ok) return;
    const remove = (force: boolean, options?: { reportErrors: boolean }): Promise<void> =>
      this.#mutate(
        root,
        async (repo) => {
          const deleted = await repo.deleteBranch(branch, force);
          this.#offerUndo(root, deleted, `Deleted branch "${branch}"`);
        },
        options,
      );
    try {
      await remove(false, { reportErrors: false });
    } catch (error) {
      if (!(error instanceof GitError) || !/not fully merged/.test(error.stderr)) throw error;
      const force = await confirm(
        `"${branch}" is not fully merged.`,
        'Its commits are not reachable from any other branch and may be lost. Delete it anyway?',
        'Force Delete',
      );
      if (force) await remove(true);
    }
  }

  /** Merges a local or remote branch into the checked-out branch. */
  async mergeIntoCurrent(root: string, branch: string): Promise<void> {
    const repo = this.git.require(root);
    const current = (await repo.head()).branch;
    if (!current) {
      throw new Error('Check out a branch first: merging into a detached HEAD is not supported.');
    }
    if (current === branch) return;

    const items: (vscode.QuickPickItem & { mode: MergeMode })[] = [
      {
        label: '$(git-merge) Merge',
        description: 'git merge',
        detail: 'Fast-forward when possible, otherwise create a merge commit',
        mode: 'default',
      },
      {
        label: '$(git-commit) Create a merge commit',
        description: 'git merge --no-ff',
        detail: 'Always record the merge, even when a fast-forward is possible',
        mode: 'no-ff',
      },
      {
        label: '$(arrow-right) Fast-forward only',
        description: 'git merge --ff-only',
        detail: `Fail unless "${current}" can simply move up to "${branch}"`,
        mode: 'ff-only',
      },
    ];
    const choice = await vscode.window.showQuickPick(items, {
      title: `Merge "${branch}" into "${current}"`,
      placeHolder: 'Choose how to merge',
    });
    if (!choice) return;

    let outcome: MergeOutcome | undefined;
    await this.#mutate(root, async (r) => {
      outcome = await r.merge(branch, choice.mode);
    });

    if (outcome === 'up-to-date') {
      vscode.window.setStatusBarMessage(`$(check) "${current}" is already up to date`, 4000);
    } else if (outcome === 'merged') {
      vscode.window.setStatusBarMessage(`$(check) Merged "${branch}" into "${current}"`, 4000);
    } else if (outcome === 'conflicts') {
      await this.#offerConflicts(root, `Merging "${branch}" into "${current}"`, 'Merge');
    }
  }

  async pushBranch(root: string, branch: string, upstream: string | undefined): Promise<void> {
    const repo = this.git.require(root);
    const upstreamRemote = upstream?.slice(0, upstream.indexOf('/'));
    const remote = upstreamRemote ?? (await pickRemote(repo.api.state.remotes.map((r) => r.name)));
    if (!remote) return;
    await this.#network(`Pushing ${branch} to ${remote}…`, root, (r) =>
      r.push(remote, branch, upstream === undefined),
    );
  }

  /** Pushes a branch to any number of remotes, chosen in a multi-select picker. */
  async pushBranchToRemotes(
    root: string,
    branch: string,
    upstream: string | undefined,
  ): Promise<void> {
    const repo = this.git.require(root);
    const names = repo.api.state.remotes.map((r) => r.name);
    const upstreamRemote = upstream?.slice(0, upstream.indexOf('/'));
    const fallback = names.includes('origin') ? 'origin' : names[0];
    const remotes = await pickRemotes(names, {
      title: `Push ${branch} to…`,
      preselected: [upstreamRemote ?? fallback].filter((n): n is string => n !== undefined),
      ...(upstreamRemote !== undefined && { upstream: upstreamRemote }),
    });
    if (!remotes) return;

    // Without an upstream, track the first chosen remote (preferring origin).
    const trackRemote =
      upstream === undefined ? (remotes.includes('origin') ? 'origin' : remotes[0]) : undefined;

    const failures: string[] = [];
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Pushing ${branch}` },
      async (progress) => {
        try {
          // One at a time, so credential prompts don't pile up.
          for (const remote of remotes) {
            progress.report({ message: `to ${remote}…` });
            try {
              await repo.push(remote, branch, remote === trackRemote);
            } catch (error) {
              const reason = error instanceof Error ? error.message : String(error);
              failures.push(`${remote}: ${reason}`);
            }
          }
        } finally {
          this.onDidMutate(repo);
        }
      },
    );

    if (failures.length > 0) {
      void vscode.window.showErrorMessage(
        `Failed to push ${branch} to ${failures.length} of ${remotes.length} remote(s). ${failures.join(' · ')}`,
      );
    } else if (remotes.length > 1) {
      vscode.window.setStatusBarMessage(`$(check) Pushed ${branch} to ${remotes.join(', ')}`, 4000);
    }
  }

  async pull(root: string): Promise<void> {
    await this.#network('Pulling…', root, (repo) => repo.pull());
  }

  async deleteRemoteBranch(root: string, remoteBranch: string): Promise<void> {
    const slash = remoteBranch.indexOf('/');
    if (slash <= 0 || slash === remoteBranch.length - 1) {
      throw new Error(`"${remoteBranch}" is not a remote branch`);
    }
    const remote = remoteBranch.slice(0, slash);
    const branch = remoteBranch.slice(slash + 1);
    const ok = await confirm(
      `Delete "${branch}" from ${remote}?`,
      'This removes the branch on the remote server for everyone.',
      'Delete Remote Branch',
    );
    if (ok) {
      await this.#network(`Deleting ${remoteBranch}…`, root, (r) =>
        r.deleteRemoteBranch(remote, branch),
      );
    }
  }

  // ── Tags ───────────────────────────────────────────────────────────────

  async pushTag(root: string, tag: string): Promise<void> {
    const repo = this.git.require(root);
    const upstream = repo.api.state.HEAD?.upstream?.remote;
    const remote = await pickRemote(
      repo.api.state.remotes.map((r) => r.name),
      upstream,
    );
    if (!remote) return;
    await this.#network(`Pushing tag ${tag} to ${remote}…`, root, (r) => r.pushTag(remote, tag));
  }

  async deleteTag(root: string, tag: string): Promise<void> {
    const ok = await confirm(`Delete tag "${tag}"?`, 'The tag will be removed locally.', 'Delete');
    if (!ok) return;
    await this.#mutate(root, async (repo) => {
      const deleted = await repo.deleteTag(tag);
      this.#offerUndo(root, deleted, `Deleted tag "${tag}"`);
    });
  }

  /** Not awaited by callers: the notification may stay open for a long time. */
  #offerUndo(root: string, deleted: DeletedRef, message: string): void {
    const undo = 'Undo';
    const ask = async (): Promise<void> => {
      const choice = await vscode.window.showInformationMessage(`${message}.`, undo);
      if (choice === undo) await this.#mutate(root, (repo) => repo.restoreRef(deleted));
    };
    ask().catch((error: unknown) => {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    });
  }

  // ── Repository ─────────────────────────────────────────────────────────

  async fetch(root: string): Promise<void> {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'Fetching…' },
      () => this.#mutate(root, (repo) => repo.fetchAll()),
    );
  }

  async copy(text: string, label: string): Promise<void> {
    await vscode.env.clipboard.writeText(text);
    vscode.window.setStatusBarMessage(`$(check) Copied ${label}`, 2500);
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  async #validateNewRef(
    repo: Repository,
    name: string,
    kind: 'branch' | 'tag',
  ): Promise<string | undefined> {
    if (!name) return `Enter a ${kind} name`;
    if (!(await repo.isValidRefName(name, kind))) return `"${name}" is not a valid ${kind} name`;
    const refs = await repo.refs();
    const taken = refs.some(
      (r) => r.kind === (kind === 'branch' ? 'head' : 'tag') && r.name === name,
    );
    return taken ? `A ${kind} named "${name}" already exists` : undefined;
  }

  async #mutate(
    root: string,
    operation: (repo: Repository) => Promise<void>,
    { reportErrors = true } = {},
  ): Promise<void> {
    const repo = this.git.require(root);
    try {
      await operation(repo);
    } catch (error) {
      if (!reportErrors) throw error;
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      this.onDidMutate(repo);
    }
  }

  #network(
    title: string,
    root: string,
    operation: (repo: Repository) => Promise<void>,
  ): Thenable<void> {
    return vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title },
      () => this.#mutate(root, operation),
    );
  }
}
