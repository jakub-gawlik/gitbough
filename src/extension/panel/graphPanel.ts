import * as path from 'node:path';
import * as vscode from 'vscode';
import { type ActiveFile, UNCOMMITTED, type ViewId } from '../../shared/model.ts';
import {
  type HostNotifications,
  type HostRequests,
  RUNNABLE_COMMANDS,
  type WebviewNotifications,
} from '../../shared/protocol.ts';
import { type RequestHandlers, RpcEndpoint, type Transport } from '../../shared/rpc.ts';
import type { Actions } from '../actions.ts';
import type { GitService } from '../git/gitService.ts';
import { fullRefName, type Repository } from '../git/repository.ts';
import { onDidChangeSettings, readSettings, type Settings } from '../settings.ts';
import { renderHtml } from './html.ts';
import { revisionUri } from './revisionContent.ts';

type HostEndpoint = RpcEndpoint<
  Record<never, never>,
  HostRequests,
  WebviewNotifications,
  HostNotifications
>;

interface PanelState {
  readonly repo?: string;
}

export interface ShowOptions {
  readonly view?: ViewId;
  /** For the File History view. */
  readonly file?: ActiveFile;
}

const TITLES: Record<ViewId, string> = {
  graph: 'GitBough',
  branches: 'Branches',
  history: 'File History',
};

/** The Git graph editor tab. There is at most one; showing it again reveals it. */
export class GraphPanel implements vscode.Disposable {
  static readonly viewType = 'gitbough.graph';
  static current: GraphPanel | undefined;

  static show(
    context: vscode.ExtensionContext,
    git: GitService,
    actions: Actions,
    options: ShowOptions = {},
  ): void {
    const current = GraphPanel.current;
    if (current) {
      current.#panel.reveal();
      if (options.view) current.#showView(options.view, options.file);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      GraphPanel.viewType,
      TITLES[options.view ?? 'graph'],
      vscode.ViewColumn.Active,
      { retainContextWhenHidden: true },
    );
    const repo = options.file?.repo ?? git.preferred()?.root;
    GraphPanel.current = new GraphPanel(panel, context, git, actions, repo, options);
  }

  /** Restores a panel that was open when VS Code last closed. */
  static revive(
    panel: vscode.WebviewPanel,
    state: unknown,
    context: vscode.ExtensionContext,
    git: GitService,
    actions: Actions,
  ): void {
    // The Activity Bar may already have opened a graph during startup. That
    // panel has no saved state, so drop it and adopt the one VS Code restored.
    const premature = GraphPanel.current;
    if (premature) {
      GraphPanel.current = undefined;
      premature.dispose();
    }
    const saved = (state ?? {}) as PanelState;
    const repo = saved.repo && git.get(saved.repo) ? saved.repo : git.preferred()?.root;
    GraphPanel.current = new GraphPanel(panel, context, git, actions, repo);
  }

  readonly #panel: vscode.WebviewPanel;
  readonly #git: GitService;
  readonly #actions: Actions;
  readonly #rpc: HostEndpoint;
  readonly #disposables: vscode.Disposable[] = [];
  #settings: Settings = readSettings();
  #ready = false;
  #stale = false;
  #disposed = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #view: ViewId;
  #initial: ShowOptions;

  activeRepo: string | undefined;

  private constructor(
    panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    git: GitService,
    actions: Actions,
    repo: string | undefined,
    initial: ShowOptions = {},
  ) {
    this.#panel = panel;
    this.#view = initial.view ?? 'graph';
    this.#initial = initial;
    this.#git = git;
    this.#actions = actions;
    this.activeRepo = repo;

    const webviewRoot = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
    panel.webview.options = { enableScripts: true, localResourceRoots: [webviewRoot] };
    panel.iconPath = {
      light: vscode.Uri.joinPath(context.extensionUri, 'media', 'tab-light.svg'),
      dark: vscode.Uri.joinPath(context.extensionUri, 'media', 'tab-dark.svg'),
    };
    this.#updateTitle();

    const transport: Transport = {
      post: (message) => void panel.webview.postMessage(message),
      listen: (handler) => {
        const listener = panel.webview.onDidReceiveMessage(handler);
        return () => listener.dispose();
      },
    };
    this.#rpc = new RpcEndpoint<
      Record<never, never>,
      HostRequests,
      WebviewNotifications,
      HostNotifications
    >(transport, this.#requestHandlers());
    this.#listen();
    panel.webview.html = renderHtml(panel.webview, context.extensionUri);
  }

  /** Asks the webview to reload the graph. */
  refresh(): void {
    if (this.activeRepo) this.#invalidate(this.activeRepo, 0);
  }

  /** Coalesces bursts of repository events into one reload. */
  invalidateSoon(repo: Repository): void {
    if (repo.root === this.activeRepo) this.#invalidate(repo.root, 250);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (GraphPanel.current === this) GraphPanel.current = undefined;
    clearTimeout(this.#timer);
    this.#rpc.dispose();
    for (const d of this.#disposables) d.dispose();
    this.#panel.dispose();
  }

  #invalidate(repo: string, delay: number): void {
    if (!this.#ready) return;
    if (!this.#panel.visible) {
      this.#stale = true;
      return;
    }
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#rpc.notify('graph/invalidate', { repo }), delay);
  }

  #updateTitle(): void {
    const repo = this.activeRepo ? this.#git.get(this.activeRepo) : undefined;
    const multiple = this.#git.repositories.length > 1;
    const title = TITLES[this.#view];
    this.#panel.title = repo && multiple ? `${title} · ${repo.info.name}` : title;
  }

  #listen(): void {
    this.#disposables.push(
      this.#panel.onDidDispose(() => this.dispose()),
      this.#panel.onDidChangeViewState(() => {
        if (this.#panel.visible && this.#stale && this.activeRepo) {
          this.#stale = false;
          this.#invalidate(this.activeRepo, 0);
        }
      }),
      this.#git.onDidChangeRepository((repo) => this.invalidateSoon(repo)),
      this.#git.onDidChangeActiveFile((file) => {
        if (this.#ready) this.#rpc.notify('editor/active', { file });
      }),
      this.#git.onDidChangeRepositories(() => {
        this.#updateTitle();
        this.#rpc.notify('repos/changed', { repos: this.#git.repositories.map((r) => r.info) });
      }),
      onDidChangeSettings((settings) => {
        this.#settings = settings;
        this.#rpc.notify('settings/changed', settings);
        this.refresh();
      }),
    );

    this.#rpc.on('ready', () => {
      this.#ready = true;
      const activeFile = this.#git.activeFile;
      const historyFile = this.#initial.view === 'history' ? this.#initial.file : undefined;
      this.#rpc.notify('init', {
        repos: this.#git.repositories.map((r) => r.info),
        ...(this.activeRepo !== undefined && { activeRepo: this.activeRepo }),
        settings: this.#settings,
        ...(this.#initial.view && { view: this.#initial.view }),
        ...(activeFile && { activeFile }),
        ...(historyFile && { historyFile }),
      });
    });
    this.#rpc.on('view/changed', ({ view }) => {
      this.#view = view;
      this.#updateTitle();
    });
    this.#rpc.on('repo/selected', ({ repo }) => {
      this.activeRepo = repo;
      this.#updateTitle();
    });
    this.#rpc.on('file/diff', (params) => void this.#openDiff(params));
    this.#rpc.on('file/open', (params) => void this.#openFile(params));
    this.#rpc.on('clipboard/write', ({ text, label }) => void this.#actions.copy(text, label));
  }

  #requestHandlers(): RequestHandlers<HostRequests> {
    return {
      'graph/load': (query) => this.#git.require(query.repo).loadGraph(query, this.#settings),
      'commit/details': ({ repo, hash }) => this.#git.require(repo).details(hash),
      'branches/pick': ({ repo, selected }) =>
        this.#pickBranches(this.#git.require(repo), selected),
      'ref/checkout': ({ repo, ref }) => this.#actions.checkoutRef(repo, ref),
      'repo/fetch': ({ repo }) => this.#actions.fetch(repo),
      'branches/overview': ({ repo }) => this.#git.require(repo).branchOverview(),
      'file/history': ({ repo, path: file, limit }) =>
        this.#git.require(repo).fileHistory(file, limit),
      'file/pick': ({ repo }) => this.#pickFile(this.#git.require(repo)),
      'repo/operation': async ({ repo }) => (await this.#git.require(repo).operation()) ?? null,
      'operation/run': ({ repo, action }) => this.#actions.runOperation(repo, action),
      'command/run': async ({ command, context }) => {
        if (!(RUNNABLE_COMMANDS as readonly string[]).includes(command)) {
          throw new Error(`Command not allowed: ${command}`);
        }
        await vscode.commands.executeCommand(command, context);
      },
    };
  }

  #showView(view: ViewId, file?: ActiveFile): void {
    this.#view = view;
    this.#updateTitle();
    if (this.#ready) this.#rpc.notify('view/show', { view, ...(file && { file }) });
    else this.#initial = { view, ...(file && { file }) };
  }

  async #pickFile(repo: Repository): Promise<string | null> {
    const files = await repo.trackedFiles();
    const picked = await vscode.window.showQuickPick(
      files.map((file) => {
        const slash = file.lastIndexOf('/');
        return {
          label: file.slice(slash + 1),
          description: slash === -1 ? '' : file.slice(0, slash),
          file,
        };
      }),
      {
        title: 'Show history for file',
        placeHolder: 'Search files by name',
        matchOnDescription: true,
      },
    );
    return picked?.file ?? null;
  }

  async #pickBranches(repo: Repository, selected: readonly string[]): Promise<string[] | null> {
    const refs = await repo.refs();
    const chosen = new Set(selected);
    type Item = vscode.QuickPickItem & { ref?: string };

    const section = (label: string, kind: 'head' | 'remote', icon: string): Item[] => {
      const items = refs
        .filter((r) => r.kind === kind && (kind === 'head' || this.#settings.showRemoteBranches))
        .map((r): Item => ({ label: `$(${icon}) ${r.name}`, ref: fullRefName(r) }));
      return items.length ? [{ label, kind: vscode.QuickPickItemKind.Separator }, ...items] : [];
    };
    const items = [
      ...section('Local branches', 'head', 'git-branch'),
      ...section('Remote branches', 'remote', 'cloud'),
    ];

    const pick = vscode.window.createQuickPick<Item>();
    pick.title = 'Show branches';
    pick.placeholder = 'Select the branches to show — select none to show all';
    pick.canSelectMany = true;
    pick.matchOnDescription = true;
    pick.items = items;
    pick.selectedItems = items.filter((i) => i.ref && chosen.has(i.ref));

    return new Promise((resolve) => {
      let accepted = false;
      pick.onDidAccept(() => {
        accepted = true;
        resolve(pick.selectedItems.flatMap((i) => (i.ref ? [i.ref] : [])));
        pick.hide();
      });
      pick.onDidHide(() => {
        if (!accepted) resolve(null);
        pick.dispose();
      });
      pick.show();
    });
  }

  async #openDiff({ repo, hash, baseRef, file }: HostNotifications['file/diff']): Promise<void> {
    const empty = revisionUri(repo, '', file.path);
    const left =
      file.status === 'A' ? empty : revisionUri(repo, baseRef, file.oldPath ?? file.path);
    const right =
      file.status === 'D'
        ? empty
        : hash === UNCOMMITTED
          ? vscode.Uri.file(path.join(repo, file.path))
          : revisionUri(repo, hash, file.path);

    const label = (ref: string): string => (ref === UNCOMMITTED ? 'Working Tree' : ref.slice(0, 7));
    const title = `${path.basename(file.path)} (${label(baseRef)} ↔ ${label(hash)})`;
    await vscode.commands.executeCommand('vscode.diff', left, right, title, {
      viewColumn: vscode.ViewColumn.Beside,
      preview: true,
    } satisfies vscode.TextDocumentShowOptions);
  }

  async #openFile({ repo, hash, path: file }: HostNotifications['file/open']): Promise<void> {
    const uri =
      hash === UNCOMMITTED ? vscode.Uri.file(path.join(repo, file)) : revisionUri(repo, hash, file);
    await vscode.window.showTextDocument(uri, {
      viewColumn: vscode.ViewColumn.Beside,
      preview: true,
    });
  }
}
