/**
 * Command registrations. Context-menu commands receive the merged
 * `data-vscode-context` object of the element that was right-clicked.
 */
import * as vscode from 'vscode';
import type { Actions } from './actions.ts';
import type { GitService } from './git/gitService.ts';
import { GraphPanel } from './panel/graphPanel.ts';

/** What the webview attaches to rows and ref badges. See `menuContext` in the webview. */
export interface MenuContext {
  readonly repo: string;
  readonly hash: string;
  readonly subject: string;
  readonly refName?: string;
  readonly upstream?: string;
  /** True when invoked from a one-click button rather than a context menu. */
  readonly quick: boolean;
}

function parseMenuContext(value: unknown): MenuContext {
  if (typeof value !== 'object' || value === null) throw new Error('Missing menu context');
  const record = value as Record<string, unknown>;
  const text = (key: string): string | undefined =>
    typeof record[key] === 'string' ? record[key] : undefined;
  const repo = text('repo');
  const hash = text('hash');
  if (!repo || !hash) throw new Error('Invalid menu context');
  const refName = text('refName');
  const upstream = text('upstream');
  return {
    repo,
    hash,
    subject: text('subject') ?? '',
    ...(refName !== undefined && { refName }),
    ...(upstream !== undefined && { upstream }),
    quick: record['quick'] === true,
  };
}

function requireRef(ctx: MenuContext): string {
  if (!ctx.refName) throw new Error('No ref selected');
  return ctx.refName;
}

type MenuHandler = (ctx: MenuContext) => Promise<void>;

export function registerCommands(
  context: vscode.ExtensionContext,
  git: GitService,
  actions: Actions,
): void {
  const menu: Record<string, MenuHandler> = {
    'gitbough.commit.checkout': (c) => actions.checkoutCommit(c.repo, c.hash),
    'gitbough.commit.createBranch': (c) => actions.createBranch(c.repo, c.hash),
    'gitbough.commit.createTag': (c) => actions.createTag(c.repo, c.hash),
    'gitbough.commit.cherryPick': (c) => actions.cherryPick(c.repo, c.hash, c.subject),
    'gitbough.commit.revert': (c) => actions.revertCommit(c.repo, c.hash, c.subject),
    'gitbough.commit.reset': (c) => actions.resetTo(c.repo, c.hash),
    'gitbough.commit.copyHash': (c) => actions.copy(c.hash, 'commit hash'),
    'gitbough.commit.copySubject': (c) => actions.copy(c.subject, 'commit message'),

    'gitbough.branch.checkout': (c) =>
      actions.checkoutRef(c.repo, { kind: 'head', name: requireRef(c), hash: c.hash }),
    'gitbough.branch.rename': (c) => actions.renameBranch(c.repo, requireRef(c)),
    'gitbough.branch.delete': (c) => actions.deleteBranch(c.repo, requireRef(c)),
    'gitbough.branch.merge': (c) => actions.mergeIntoCurrent(c.repo, requireRef(c)),
    'gitbough.branch.push': (c) =>
      c.quick
        ? actions.pushBranch(c.repo, requireRef(c), c.upstream)
        : actions.pushBranchToRemotes(c.repo, requireRef(c), c.upstream),
    'gitbough.branch.pull': (c) => actions.pull(c.repo),
    'gitbough.branch.copyName': (c) => actions.copy(requireRef(c), 'branch name'),

    'gitbough.remoteBranch.checkout': (c) => actions.checkoutRemoteBranch(c.repo, requireRef(c)),
    'gitbough.remoteBranch.delete': (c) => actions.deleteRemoteBranch(c.repo, requireRef(c)),
    'gitbough.remoteBranch.merge': (c) => actions.mergeIntoCurrent(c.repo, requireRef(c)),

    'gitbough.tag.push': (c) => actions.pushTag(c.repo, requireRef(c)),
    'gitbough.tag.delete': (c) => actions.deleteTag(c.repo, requireRef(c)),
    'gitbough.tag.copyName': (c) => actions.copy(requireRef(c), 'tag name'),
  };

  const register = (id: string, run: (arg: unknown) => Promise<void> | void): void => {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async (arg: unknown) => {
        try {
          await run(arg);
        } catch (error) {
          void vscode.window.showErrorMessage(
            error instanceof Error ? error.message : String(error),
          );
        }
      }),
    );
  };

  for (const [id, handler] of Object.entries(menu)) {
    register(id, (arg) => handler(parseMenuContext(arg)));
  }

  register('gitbough.show', () => GraphPanel.show(context, git, actions, { view: 'graph' }));
  register('gitbough.showBranches', () =>
    GraphPanel.show(context, git, actions, { view: 'branches' }),
  );
  register('gitbough.showFileHistory', (arg) => {
    // From the explorer or an editor tab we get the file's URI; otherwise use the active editor.
    const uri = arg instanceof vscode.Uri ? arg : vscode.window.activeTextEditor?.document.uri;
    const file = (uri && git.fileFor(uri)) ?? git.activeFile;
    GraphPanel.show(context, git, actions, { view: 'history', ...(file && { file }) });
  });
  register('gitbough.refresh', () => GraphPanel.current?.refresh());
  register('gitbough.fetch', async () => {
    const root = GraphPanel.current?.activeRepo ?? git.preferred()?.root;
    if (root) await actions.fetch(root);
  });
}
