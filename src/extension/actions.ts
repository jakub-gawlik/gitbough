/**
 * Everything the user can *do* from the graph. Used both by the webview's
 * native context menus (via commands) and by direct gestures such as
 * double-clicking a branch.
 */
import * as vscode from 'vscode';
import type { Ref } from '../shared/model.ts';
import { GitError } from './git/cli.ts';
import type { GitService } from './git/gitService.ts';
import type { MergeMode, MergeOutcome, Repository } from './git/repository.ts';
import { confirm, pickNameAndAction, pickRemote, pickRemotes } from './ui/prompts.ts';

const short = (hash: string): string => hash.slice(0, 7);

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
    try {
      await this.#mutate(root, (repo) => repo.deleteBranch(branch, false), { reportErrors: false });
    } catch (error) {
      if (!(error instanceof GitError) || !/not fully merged/.test(error.stderr)) throw error;
      const force = await confirm(
        `"${branch}" is not fully merged.`,
        'Its commits are not reachable from any other branch and may be lost. Delete it anyway?',
        'Force Delete',
      );
      if (force) await this.#mutate(root, (repo) => repo.deleteBranch(branch, true));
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
      const resolve = 'Resolve in Source Control';
      const abort = 'Abort Merge';
      const next = await vscode.window.showWarningMessage(
        `Merging "${branch}" into "${current}" stopped with conflicts.`,
        { detail: 'Resolve the conflicted files and commit, or abort to go back.' },
        resolve,
        abort,
      );
      if (next === resolve) await vscode.commands.executeCommand('workbench.view.scm');
      if (next === abort) await this.#mutate(root, (r) => r.abortMerge());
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
    if (ok) await this.#mutate(root, (repo) => repo.deleteTag(tag));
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
