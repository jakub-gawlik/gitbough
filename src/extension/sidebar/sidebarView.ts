/**
 * The Activity Bar view: a row of buttons that open GitBough, and the
 * working tree's changes with stage and unstage actions. It is a webview so
 * the buttons can sit side by side above the list.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RepoChanges, ViewId, WorkingChange } from '../../shared/model.ts';
import type {
  ChangeArea,
  SidebarHostNotifications,
  SidebarHostRequests,
  SidebarWebviewNotifications,
} from '../../shared/protocol.ts';
import { type RequestHandlers, RpcEndpoint, type Transport } from '../../shared/rpc.ts';
import type { Actions } from '../actions.ts';
import type { GitService } from '../git/gitService.ts';
import { GraphPanel } from '../panel/graphPanel.ts';
import { renderHtml } from '../panel/html.ts';
import { INDEX_REF, revisionUri } from '../panel/revisionContent.ts';

type SidebarEndpoint = RpcEndpoint<
  Record<never, never>,
  SidebarHostRequests,
  SidebarWebviewNotifications,
  SidebarHostNotifications
>;

const SHOW_COMMANDS: Record<ViewId, string> = {
  graph: 'gitbough.show',
  branches: 'gitbough.showBranches',
  history: 'gitbough.showFileHistory',
};

export class SidebarView implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewType = 'gitbough.launcher';

  readonly #context: vscode.ExtensionContext;
  readonly #git: GitService;
  readonly #actions: Actions;
  readonly #disposables: vscode.Disposable[] = [];
  #view: vscode.WebviewView | undefined;
  #rpc: SidebarEndpoint | undefined;
  #ready = false;
  #stale = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped per load, so a slow `git status` cannot overwrite a newer one. */
  #generation = 0;

  constructor(context: vscode.ExtensionContext, git: GitService, actions: Actions) {
    this.#context = context;
    this.#git = git;
    this.#actions = actions;
    this.#disposables.push(
      git.onDidChangeRepository(() => this.#refreshSoon()),
      git.onDidChangeRepositories(() => this.#refreshSoon()),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.#view = view;
    this.#ready = false;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.#context.extensionUri, 'dist', 'webview')],
    };

    const transport: Transport = {
      post: (message) => void view.webview.postMessage(message),
      listen: (handler) => {
        const listener = view.webview.onDidReceiveMessage(handler);
        return () => listener.dispose();
      },
    };
    const rpc: SidebarEndpoint = new RpcEndpoint<
      Record<never, never>,
      SidebarHostRequests,
      SidebarWebviewNotifications,
      SidebarHostNotifications
    >(transport, this.#requestHandlers());
    this.#rpc = rpc;
    this.#listen(rpc);

    const subscriptions = [
      view.onDidChangeVisibility(() => {
        this.#openGraph();
        if (view.visible && this.#stale) this.#refreshSoon(0);
      }),
    ];
    view.onDidDispose(() => {
      for (const d of subscriptions) d.dispose();
      rpc.dispose();
      if (this.#view === view) {
        this.#view = undefined;
        this.#rpc = undefined;
      }
    });

    view.webview.html = renderHtml(view.webview, this.#context.extensionUri, {
      script: 'sidebar.js',
      element: 'gitbough-sidebar',
      background: '--vscode-sideBar-background',
      title: 'GitBough',
    });

    // Defer so a restored panel can claim the slot first. If this still wins
    // the race, revive() drops the premature panel and keeps the restored one.
    setTimeout(() => this.#openGraph(), 0);
  }

  dispose(): void {
    clearTimeout(this.#timer);
    for (const d of this.#disposables) d.dispose();
  }

  /** Opens GitBough when the view is revealed, if the user wants that. */
  #openGraph(): void {
    const enabled = vscode.workspace
      .getConfiguration('gitbough')
      .get<boolean>('openGraphFromActivityBar', true);
    if (this.#view?.visible && enabled && this.#git.preferred()) {
      GraphPanel.show(this.#context, this.#git, this.#actions);
    }
  }

  #requestHandlers(): RequestHandlers<SidebarHostRequests> {
    return {
      'changes/commit': async ({ repo, message }) => {
        try {
          await this.#actions.commit(this.#git.require(repo).root, message);
        } catch (error) {
          // Shown here, and rethrown so the page keeps the message for another try.
          const text = error instanceof Error ? error.message : String(error);
          void vscode.window.showErrorMessage(`Commit failed: ${text}`);
          throw error;
        } finally {
          this.#refreshSoon(0);
        }
      },
      'operation/run': async ({ repo, action }) => {
        try {
          await this.#actions.runOperation(repo, action);
        } finally {
          this.#refreshSoon(0);
        }
      },
    };
  }

  #listen(rpc: SidebarEndpoint): void {
    rpc.on('ready', () => {
      this.#ready = true;
      this.#refreshSoon(0);
    });
    rpc.on('view/open', ({ view }) => {
      const command = SHOW_COMMANDS[view];
      if (command) void vscode.commands.executeCommand(command);
    });
    rpc.on('change/diff', (params) => void this.#run(() => this.#openDiff(params)));
    rpc.on(
      'change/open',
      ({ repo, path: file }) =>
        void this.#run(() => this.#openFile(this.#git.require(repo).root, file)),
    );
    rpc.on(
      'changes/stage',
      ({ repo, changes }) =>
        void this.#run(async () => {
          await this.#actions.stage(this.#git.require(repo).root, pathsOf(changes));
          this.#refreshSoon(0);
        }),
    );
    rpc.on(
      'changes/unstage',
      ({ repo, changes }) =>
        void this.#run(async () => {
          await this.#actions.unstage(this.#git.require(repo).root, pathsOf(changes));
          this.#refreshSoon(0);
        }),
    );
  }

  /** Coalesces bursts of repository events into one `git status` per repository. */
  #refreshSoon(delay = 150): void {
    if (!this.#ready || !this.#view) return;
    if (!this.#view.visible) {
      this.#stale = true;
      return;
    }
    this.#stale = false;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#load(), delay);
  }

  async #load(): Promise<void> {
    const generation = ++this.#generation;
    const repos = await Promise.all(
      this.#git.repositories.map(async (repo): Promise<RepoChanges> => {
        try {
          const [changes, operation] = await Promise.all([repo.changes(), repo.operation()]);
          return { repo: repo.info, ...changes, ...(operation && { operation }) };
        } catch {
          // A repository mid-operation (e.g. a lock held) shows as empty until the next event.
          return { repo: repo.info, staged: [], unstaged: [] };
        }
      }),
    );
    if (generation === this.#generation) this.#rpc?.notify('changes/update', { repos });
  }

  async #run(operation: () => Promise<void>): Promise<void> {
    try {
      await operation();
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async #openDiff({
    repo: root,
    area,
    change,
  }: {
    repo: string;
    area: ChangeArea;
    change: WorkingChange;
  }): Promise<void> {
    const repo = this.#git.require(root).root;
    const name = path.basename(change.path);
    const empty = revisionUri(repo, '', change.path);
    const options: vscode.TextDocumentShowOptions = { preview: true };

    if (area === 'staged') {
      const left =
        change.status === 'A' ? empty : revisionUri(repo, 'HEAD', change.oldPath ?? change.path);
      const right = change.status === 'D' ? empty : revisionUri(repo, INDEX_REF, change.path);
      await vscode.commands.executeCommand('vscode.diff', left, right, `${name} (Index)`, options);
      return;
    }

    // Untracked, newly added and conflicted files have nothing useful to compare against.
    if (change.status === '?' || change.status === 'A' || change.status === 'U') {
      await this.#openFile(repo, change.path);
      return;
    }
    const left = revisionUri(repo, INDEX_REF, change.path);
    const right = change.status === 'D' ? empty : vscode.Uri.file(path.join(repo, change.path));
    await vscode.commands.executeCommand(
      'vscode.diff',
      left,
      right,
      `${name} (Working Tree)`,
      options,
    );
  }

  async #openFile(repo: string, file: string): Promise<void> {
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path.join(repo, file)));
  }
}

/** Both sides of a rename must be reset to unstage it. */
function pathsOf(changes: readonly WorkingChange[]): string[] {
  return changes.flatMap((c) => (c.oldPath ? [c.path, c.oldPath] : [c.path]));
}
