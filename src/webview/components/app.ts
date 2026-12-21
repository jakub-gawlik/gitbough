/**
 * Root component: the panel's header (repository, view switcher, sync) and
 * the three views. It owns what all views share — repositories, settings,
 * the active file — and routes host events to them.
 */
import { css, html, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import type {
  ActiveFile,
  OperationAction,
  OperationState,
  RepoInfo,
  ViewId,
  ViewSettings,
} from '../../shared/model.ts';
import { host, persisted } from '../lib/host.ts';
import { type IconName, icon } from '../lib/icons.ts';
import { tokens } from '../lib/styles.ts';
import type { OperationBannerEvents } from './operation-banner.ts';
import { DEFAULT_SETTINGS, type RepoView } from './views/repo-view.ts';
import './operation-banner.ts';
import './views/branches-view.ts';
import './views/graph-view.ts';
import './views/history-view.ts';

const VIEWS: readonly { id: ViewId; label: string; icon: IconName }[] = [
  { id: 'graph', label: 'Graph', icon: 'git-commit' },
  { id: 'branches', label: 'Branches', icon: 'git-branch' },
  { id: 'history', label: 'File History', icon: 'history' },
];

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-app': App;
  }
}

@customElement('gitbough-app')
export class App extends LitElement {
  @state() private accessor repos: readonly RepoInfo[] = [];
  @state() private accessor repo = '';
  @state() private accessor settings: ViewSettings = DEFAULT_SETTINGS;
  @state() private accessor view: ViewId = 'graph';
  /** Views that have been shown at least once (mounted lazily, then kept). */
  @state() private accessor visited: ReadonlySet<ViewId> = new Set();
  @state() private accessor activeFile: ActiveFile | undefined;
  @state() private accessor historyFile: ActiveFile | undefined;
  @state() private accessor fetching = false;
  @state() private accessor initialised = false;
  @state() private accessor operation: OperationState | undefined;
  @state() private accessor operating = false;

  #operationRequest = 0;

  #unsubscribe: (() => void)[] = [];

  override connectedCallback(): void {
    super.connectedCallback();
    const saved = persisted.get();

    this.#unsubscribe = [
      host.on('init', (init) => {
        this.repos = init.repos;
        this.settings = init.settings;
        this.activeFile = init.activeFile;
        const savedRepo =
          saved.repo && init.repos.some((r) => r.root === saved.repo) ? saved.repo : undefined;
        this.#setRepo(
          init.activeFile?.repo ?? savedRepo ?? init.activeRepo ?? init.repos[0]?.root ?? '',
        );
        const opening = init.view ?? saved.view ?? 'graph';
        this.#showView(
          opening,
          init.historyFile ?? (opening === 'history' ? init.activeFile : undefined),
        );
        this.initialised = true;
      }),
      host.on('repos/changed', ({ repos }) => {
        this.repos = repos;
        if (!repos.some((r) => r.root === this.repo)) this.#setRepo(repos[0]?.root ?? '');
      }),
      host.on('settings/changed', (settings) => {
        this.settings = settings;
      }),
      host.on('graph/invalidate', ({ repo }) => {
        if (repo !== this.repo) return;
        for (const view of this.#views()) view.invalidate();
        void this.#loadOperation();
      }),
      host.on('view/show', ({ view, file }) => this.#showView(view, file)),
      host.on('editor/active', ({ file }) => {
        this.activeFile = file;
      }),
    ];
    window.addEventListener('keydown', this.#onKey);
    host.notify('ready');
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    for (const off of this.#unsubscribe) off();
    window.removeEventListener('keydown', this.#onKey);
  }

  override render(): TemplateResult {
    return html`
      ${this.#renderHeader()}
      <gitbough-operation-banner
        resolvable
        .operation=${this.operation}
        ?busy=${this.operating}
        @operation-action=${(e: CustomEvent<OperationBannerEvents['operation-action']>) =>
          void this.#operate(e.detail.action)}
      ></gitbough-operation-banner>
      <div class="views">
        ${this.initialised ? this.#renderViews() : nothing}
      </div>
    `;
  }

  #renderHeader(): TemplateResult {
    return html`<header>
      ${
        this.repos.length > 1
          ? html`<label class="repo" title="Repository">
              ${icon('repo', 'small')}
              <select aria-label="Repository" @change=${(e: Event) => this.#setRepo((e.target as HTMLSelectElement).value)}>
                ${this.repos.map((r) => html`<option value=${r.root} ?selected=${r.root === this.repo}>${r.name}</option>`)}
              </select>
              ${icon('chevron-down', 'small chevron')}
            </label>`
          : this.repos[0]
            ? html`<span class="repo static" title=${this.repos[0].root}>${icon('repo', 'small')} ${this.repos[0].name}</span>`
            : nothing
      }
      <nav class="tabs" role="tablist" aria-label="Views" @keydown=${this.#onTabKey}>
        ${VIEWS.map(
          (v) => html`<button
            role="tab"
            aria-selected=${v.id === this.view ? 'true' : 'false'}
            tabindex=${v.id === this.view ? 0 : -1}
            class=${v.id === this.view ? 'selected' : ''}
            @click=${() => this.#showView(v.id)}
          >
            ${icon(v.icon, 'small')}<span>${v.label}</span>
          </button>`,
        )}
      </nav>
      <span class="spacer"></span>
      <button class="icon" title="Fetch from all remotes" ?disabled=${this.fetching || !this.repo} @click=${this.#fetch}>
        ${icon(this.fetching ? 'loading' : 'cloud-download', this.fetching ? 'spin' : '')}
      </button>
      <button class="icon" title="Refresh" ?disabled=${!this.repo} @click=${this.#refresh}>
        ${icon('refresh')}
      </button>
    </header>`;
  }

  #renderViews(): TemplateResult {
    if (this.repos.length === 0) {
      return html`<div class="empty">
        <div class="empty-icon">${icon('repo')}</div>
        <h3>No Git repositories</h3>
        <p>Open a folder that contains a Git repository to see its history.</p>
      </div>`;
    }
    const mount = (id: ViewId, view: TemplateResult): TemplateResult | typeof nothing =>
      this.visited.has(id) ? view : nothing;
    return html`
      ${mount(
        'graph',
        html`<gitbough-graph-view .repo=${this.repo} .settings=${this.settings} ?active=${this.view === 'graph'}
          ?hidden=${this.view !== 'graph'}></gitbough-graph-view>`,
      )}
      ${mount(
        'branches',
        html`<gitbough-branches-view .repo=${this.repo} .settings=${this.settings} ?active=${this.view === 'branches'}
          ?hidden=${this.view !== 'branches'}
          @show-commit=${(e: CustomEvent<{ hash: string }>) => this.#showCommit(e.detail.hash)}></gitbough-branches-view>`,
      )}
      ${mount(
        'history',
        html`<gitbough-history-view .repo=${this.repo} .settings=${this.settings} ?active=${this.view === 'history'}
          ?hidden=${this.view !== 'history'} .file=${this.historyFile} .activeFile=${this.activeFile}
          @file-change=${(e: CustomEvent<{ file: ActiveFile | undefined }>) => (this.historyFile = e.detail.file)}
          @show-commit=${(e: CustomEvent<{ hash: string }>) => this.#showCommit(e.detail.hash)}></gitbough-history-view>`,
      )}
    `;
  }

  // ── State ─────────────────────────────────────────────────────────────

  #setRepo(repo: string): void {
    if (repo === this.repo) return;
    this.repo = repo;
    if (this.historyFile && this.historyFile.repo !== repo) this.historyFile = undefined;
    persisted.update({ repo });
    this.operation = undefined;
    if (repo) host.notify('repo/selected', { repo });
    void this.#loadOperation();
  }

  #showView(view: ViewId, file?: ActiveFile): void {
    if (file && view === 'history') {
      if (file.repo !== this.repo) this.#setRepo(file.repo);
      this.historyFile = file;
    }
    this.view = view;
    this.visited = new Set([...this.visited, view]);
    persisted.update({ view });
    host.notify('view/changed', { view });
  }

  #views(): RepoView[] {
    return [...(this.renderRoot.querySelectorAll<RepoView>('.views > *') ?? [])].filter(
      (el): el is RepoView => 'invalidate' in el,
    );
  }

  #activeView(): RepoView | undefined {
    return this.#views().find((v) => v.active);
  }

  async #showCommit(hash: string): Promise<void> {
    this.#showView('graph');
    await this.updateComplete;
    await this.renderRoot.querySelector('gitbough-graph-view')?.revealCommit(hash);
  }

  #refresh = (): void => {
    this.#activeView()?.reload();
    void this.#loadOperation();
  };

  async #loadOperation(): Promise<void> {
    const request = ++this.#operationRequest;
    let operation: OperationState | null = null;
    try {
      if (this.repo) operation = await host.request('repo/operation', { repo: this.repo });
    } catch {
      // The views report a repository that cannot be read.
    }
    if (request === this.#operationRequest) this.operation = operation ?? undefined;
  }

  async #operate(action: OperationAction): Promise<void> {
    this.operating = true;
    try {
      await host.request('operation/run', { repo: this.repo, action });
    } catch {
      // The host has shown why.
    } finally {
      this.operating = false;
      void this.#loadOperation();
    }
  }

  #fetch = async (): Promise<void> => {
    this.fetching = true;
    try {
      await host.request('repo/fetch', { repo: this.repo });
    } finally {
      this.fetching = false;
    }
  };

  #onKey = (event: KeyboardEvent): void => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      this.#activeView()?.focusSearch();
    }
  };

  #onTabKey = (event: KeyboardEvent): void => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    const index = VIEWS.findIndex((v) => v.id === this.view);
    const next = VIEWS[(index + step + VIEWS.length) % VIEWS.length];
    if (!next) return;
    this.#showView(next.id);
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(),
    );
  };

  static override styles = [
    tokens,
    css`
      :host {
        display: flex;
        flex-direction: column;
        height: 100vh;
        background: var(--gitbough-bg);
      }
      header {
        flex: none;
        display: flex;
        align-items: center;
        gap: 10px;
        height: 44px;
        padding: 0 10px 0 12px;
        border-bottom: 1px solid var(--gitbough-border);
      }
      .spacer {
        flex: 1;
      }
      .repo {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 28px;
        padding: 0 8px;
        border-radius: 7px;
        font-weight: 600;
        color: var(--gitbough-fg);
      }
      .repo:not(.static) {
        cursor: pointer;
      }
      .repo:not(.static):hover {
        background: var(--vscode-toolbar-hoverBackground);
      }
      .repo select {
        appearance: none;
        border: none;
        background: transparent;
        color: inherit;
        font: inherit;
        padding-right: 18px;
        margin-right: -18px;
        cursor: pointer;
        outline: none;
      }
      .repo select option {
        background: var(--vscode-dropdown-listBackground, var(--vscode-dropdown-background));
        font-weight: normal;
      }
      .repo:focus-within {
        outline: 1px solid var(--gitbough-focus);
      }
      .chevron {
        opacity: 0.6;
      }

      .tabs {
        display: inline-flex;
        gap: 2px;
        padding: 3px;
        border-radius: 9px;
        background: var(--gitbough-subtle);
        box-shadow: inset 0 0 0 1px var(--gitbough-card-border);
      }
      .tabs button {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 24px;
        padding: 0 11px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: var(--gitbough-muted);
        font: inherit;
        cursor: pointer;
        transition: background-color 150ms var(--gitbough-ease), color 150ms var(--gitbough-ease), box-shadow 150ms var(--gitbough-ease);
      }
      .tabs button:hover {
        color: var(--gitbough-fg);
      }
      .tabs button.selected {
        color: var(--gitbough-fg);
        background: var(--gitbough-bg);
        box-shadow: 0 0 0 1px var(--gitbough-card-border), 0 1px 3px color-mix(in srgb, var(--vscode-widget-shadow, #0004) 50%, transparent);
      }
      .tabs button.selected .codicon {
        color: var(--gitbough-accent);
      }
      @media (max-width: 620px) {
        .tabs span {
          display: none;
        }
      }

      .views {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
      }
      .views > * {
        flex: 1;
        min-height: 0;
      }
      .views > [hidden] {
        display: none;
      }
    `,
  ];
}
