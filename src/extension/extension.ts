import * as vscode from 'vscode';
import { Actions } from './actions.ts';
import { registerCommands } from './commands.ts';
import { getGitApi } from './git/gitApi.ts';
import { GitService } from './git/gitService.ts';
import { GraphPanel } from './panel/graphPanel.ts';
import { REVISION_SCHEME, RevisionContentProvider } from './panel/revisionContent.ts';
import { SidebarView } from './sidebar/sidebarView.ts';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const git = new GitService(await getGitApi());
  const actions = new Actions(git, (repo) => GraphPanel.current?.invalidateSoon(repo));
  const revisions = new RevisionContentProvider(git);

  context.subscriptions.push(
    git,
    { dispose: () => GraphPanel.current?.dispose() },
    revisions,
    vscode.workspace.registerTextDocumentContentProvider(REVISION_SCHEME, revisions),
    vscode.window.registerWebviewPanelSerializer(GraphPanel.viewType, {
      deserializeWebviewPanel: async (panel, state: unknown) =>
        GraphPanel.revive(panel, state, context, git, actions),
    }),
  );

  registerCommands(context, git, actions);

  const sidebar = new SidebarView(context, git, actions);
  context.subscriptions.push(
    sidebar,
    vscode.window.registerWebviewViewProvider(SidebarView.viewType, sidebar),
  );
}

export function deactivate(): void {
  // Everything is disposed through context.subscriptions.
}
