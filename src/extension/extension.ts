import * as vscode from 'vscode';
import { Actions } from './actions.ts';
import { registerCommands } from './commands.ts';
import { getGitApi } from './git/gitApi.ts';
import { GitService } from './git/gitService.ts';
import { GraphPanel } from './panel/graphPanel.ts';
import { REVISION_SCHEME, RevisionContentProvider } from './panel/revisionContent.ts';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const git = new GitService(await getGitApi());
  const actions = new Actions(git, (repo) => GraphPanel.current?.invalidateSoon(repo));

  context.subscriptions.push(
    git,
    { dispose: () => GraphPanel.current?.dispose() },
    vscode.workspace.registerTextDocumentContentProvider(
      REVISION_SCHEME,
      new RevisionContentProvider(git),
    ),
    vscode.window.registerWebviewPanelSerializer(GraphPanel.viewType, {
      deserializeWebviewPanel: async (panel, state: unknown) =>
        GraphPanel.revive(panel, state, context, git, actions),
    }),
  );

  registerCommands(context, git, actions);
  registerLauncherView(context, git, actions);
}

/**
 * The Activity Bar entry. Its view has no items of its own: it shows welcome
 * buttons and, when revealed, opens GitBough in the editor area.
 */
function registerLauncherView(
  context: vscode.ExtensionContext,
  git: GitService,
  actions: Actions,
): void {
  const view = vscode.window.createTreeView('gitbough.launcher', {
    treeDataProvider: { getChildren: () => [], getTreeItem: (item: vscode.TreeItem) => item },
  });
  const openGraph = (): void => {
    const enabled = vscode.workspace
      .getConfiguration('gitbough')
      .get<boolean>('openGraphFromActivityBar', true);
    if (view.visible && enabled && git.preferred()) GraphPanel.show(context, git, actions);
  };
  // Defer so a restored panel can claim the slot first. If this still wins
  // the race, revive() drops the premature panel and keeps the restored one.
  const startup = setTimeout(openGraph, 0);
  context.subscriptions.push(view, view.onDidChangeVisibility(openGraph), {
    dispose: () => clearTimeout(startup),
  });
}

export function deactivate(): void {
  // Everything is disposed through context.subscriptions.
}
