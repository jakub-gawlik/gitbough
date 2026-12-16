/**
 * The Graph view: branch filter and search, the commit list, and the
 * resizable details pane for the selected commit.
 */
import { css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';
import { styleMap } from 'lit/directives/style-map.js';
import type { CommitDetails, GraphData } from '../../../shared/model.ts';
import { host, persisted } from '../../lib/host.ts';
import { icon } from '../../lib/icons.ts';
import { buildRows, type Rows, searchRows } from '../../lib/rows.ts';
import { PALETTE_SIZE, tokens } from '../../lib/styles.ts';
import type { CommitDetailsEvents } from '../commit-details.ts';
import type { GraphList, GraphListEvents } from '../graph-list.ts';
import type { SearchField } from '../search-field.ts';
import { RepoView } from './repo-view.ts';
import '../commit-details.ts';
import '../graph-list.ts';
import '../search-field.ts';

const DEFAULT_DETAILS_HEIGHT = 320;
const MIN_PANE = 140;

const shortRefName = (full: string): string => full.replace(/^refs\/(heads|remotes|tags)\//, '');

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-graph-view': GraphView;
  }
}

@customElement('gitbough-graph-view')
export class GraphView extends RepoView {
  @state() private accessor graph: GraphData | undefined;
  @state() private accessor rows: Rows = { rows: [], lanes: 1 };
  @state() private accessor branches: readonly string[] = persisted.get().branches ?? [];
  @state() private accessor limit = 0;
  @state() private accessor loading = false;
  @state() private accessor loadingMore = false;
  @state() private accessor error = '';

  @state() private accessor selectedHash: string | undefined = persisted.get().selected;
  @state() private accessor detailsOpen = false;
  @state() private accessor details: CommitDetails | undefined;
  @state() private accessor detailsLoading = false;
  @state() private accessor detailsError = '';
  @state() private accessor detailsHeight = persisted.get().detailsHeight ?? DEFAULT_DETAILS_HEIGHT;

  @state() private accessor searchQuery = '';
  @state() private accessor searchMatches: readonly number[] = [];
  @state() private accessor matchPos = -1;

  @query('gitbough-graph-list') private accessor list: GraphList | null = null;
  @query('gitbough-search-field') private accessor search: SearchField | null = null;
  @query('.body') private accessor body: HTMLElement | null = null;

  #graphRequest = 0;
  #detailsRequest = 0;
  #clock: ReturnType<typeof setInterval> | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('keydown', this.#onKey);
    // Keep relative dates fresh.
    this.#clock = setInterval(() => this.list?.requestUpdate(), 60_000);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('keydown', this.#onKey);
    clearInterval(this.#clock);
  }

  override focusSearch(): void {
    this.search?.focus();
  }

  /** Selects a commit and scrolls to it, loading more history if needed. */
  async revealCommit(hash: string): Promise<void> {
    if (!this.graph) await this.load();
    for (let attempts = 0; attempts < 12; attempts++) {
      const index = this.rows.rows.findIndex((r) => r.commit.hash === hash);
      if (index !== -1) {
        this.#select(index, true);
        await this.updateComplete;
        this.list?.reveal(index, true);
        return;
      }
      if (!this.graph?.hasMore) break;
      this.limit += this.settings.pageSize;
      await this.load();
    }
    // Not reachable from the current filter: show all branches and try once more.
    if (this.branches.length > 0) {
      this.branches = [];
      persisted.update({ branches: [] });
      this.limit = this.settings.pageSize;
      await this.load();
      await this.revealCommit(hash);
    }
  }

  protected override resetForRepo(): void {
    this.graph = undefined;
    this.branches = [];
    this.selectedHash = undefined;
    this.detailsOpen = false;
    this.details = undefined;
    this.limit = 0;
    persisted.update({ branches: [] });
  }

  protected override willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    if (changed.has('graph') && this.graph) {
      this.rows = buildRows(this.graph, PALETTE_SIZE);
      this.#updateMatches(false);
    }
  }

  // ── Data ──────────────────────────────────────────────────────────────

  protected override async load(): Promise<void> {
    if (!this.repo) return;
    if (this.limit === 0) this.limit = this.settings.pageSize;
    const request = ++this.#graphRequest;
    this.loading = true;
    try {
      const graph = await host.request('graph/load', {
        repo: this.repo,
        limit: this.limit,
        branches: this.branches,
      });
      if (request !== this.#graphRequest) return;
      this.graph = graph;
      if (
        graph.branches.length !== this.branches.length ||
        graph.branches.some((name, i) => name !== this.branches[i])
      ) {
        this.branches = graph.branches;
        persisted.update({ branches: graph.branches });
      }
      this.error = '';
      if (this.detailsOpen && this.selectedHash) void this.#loadDetails(this.selectedHash);
    } catch (error) {
      if (request === this.#graphRequest)
        this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (request === this.#graphRequest) {
        this.loading = false;
        this.loadingMore = false;
      }
    }
  }

  async #loadDetails(hash: string): Promise<void> {
    const request = ++this.#detailsRequest;
    this.detailsLoading = true;
    this.detailsError = '';
    try {
      const details = await host.request('commit/details', { repo: this.repo, hash });
      if (request === this.#detailsRequest) this.details = details;
    } catch (error) {
      if (request === this.#detailsRequest) {
        this.details = undefined;
        this.detailsError = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (request === this.#detailsRequest) this.detailsLoading = false;
    }
  }

  #loadMore = (): void => {
    if (this.loadingMore || !this.graph?.hasMore) return;
    this.loadingMore = true;
    this.limit += this.settings.pageSize;
    void this.load();
  };

  // ── Rendering ─────────────────────────────────────────────────────────

  override render(): TemplateResult {
    const filtered = this.branches.length > 0;
    return html`
      <div class="toolbar">
        <button class="pill-button ${filtered ? 'active' : ''}" title="Choose which branches to show" @click=${this.#pickBranches}>
          ${icon(filtered ? 'filter' : 'git-branch', 'small')}
          <span class="label">${this.#branchLabel()}</span>
          ${icon('chevron-down', 'small dim')}
        </button>
        <gitbough-search-field
          class="search"
          placeholder="Search messages, authors, hashes, refs"
          navigable
          shortcut
          .value=${this.searchQuery}
          .status=${this.#searchStatus()}
          ?empty=${this.searchMatches.length === 0}
          @search-input=${(e: CustomEvent<{ query: string }>) => this.#search(e.detail.query)}
          @search-step=${(e: CustomEvent<{ direction: 1 | -1 }>) => this.#stepMatch(e.detail.direction)}
          @search-exit=${this.#exitSearch}
        ></gitbough-search-field>
        <span class="spacer"></span>
        ${
          this.graph
            ? html`<span class="count" title="Loaded commits">${this.graph.commits.length.toLocaleString()}${this.graph.hasMore ? '+' : ''} commits</span>`
            : nothing
        }
        ${this.loading ? html`<span class="progress" aria-label="Loading"></span>` : nothing}
      </div>
      <div class="body">${this.#renderBody()}</div>
    `;
  }

  #renderBody(): TemplateResult {
    if (this.error) {
      return html`<div class="empty">
        <div class="empty-icon error">${icon('warning')}</div>
        <h3>Couldn’t load the history</h3>
        <p>${this.error}</p>
        <button class="pill-button primary" @click=${() => this.reload()}>Try again</button>
      </div>`;
    }
    if (this.graph && this.rows.rows.length === 0) {
      const filtered = this.branches.length > 0;
      return html`<div class="empty">
        <div class="empty-icon">${icon('git-commit')}</div>
        <h3>${filtered ? 'No commits on these branches' : 'No commits yet'}</h3>
        <p>${
          filtered
            ? 'The selected branches have no commits, or they are not in this repository.'
            : 'Make your first commit and it will appear here.'
        }</p>
      </div>`;
    }
    return html`
      <gitbough-graph-list
        .rows=${this.rows.rows}
        .lanes=${this.rows.lanes}
        .selected=${this.#selectedIndex}
        .matchSet=${new Set(this.searchMatches)}
        .currentMatch=${this.searchMatches[this.matchPos] ?? -1}
        .query=${this.searchQuery}
        .repo=${this.repo}
        .dateFormat=${this.settings.dateFormat}
        .uncommitted=${this.graph?.uncommitted ?? 0}
        ?hasMore=${this.graph?.hasMore ?? false}
        ?loadingMore=${this.loadingMore}
        @row-select=${(e: CustomEvent<GraphListEvents['row-select']>) => this.#select(e.detail.index, e.detail.open)}
        @row-activate=${() => this.#toggleDetails()}
        @badge-activate=${(e: CustomEvent<GraphListEvents['badge-activate']>) => {
          const ref = e.detail.badge.ref;
          if (ref) void host.request('ref/checkout', { repo: this.repo, ref });
        }}
        @load-more=${this.#loadMore}
      ></gitbough-graph-list>
      ${
        this.detailsOpen
          ? html`<div
                class="sash"
                role="separator"
                aria-orientation="horizontal"
                title="Drag to resize · double-click to reset"
                @pointerdown=${this.#startResize}
                @dblclick=${() => this.#setDetailsHeight(DEFAULT_DETAILS_HEIGHT)}
              ></div>
              <gitbough-commit-details
                style=${styleMap({ height: `${this.detailsHeight}px` })}
                .details=${this.details}
                ?loading=${this.detailsLoading}
                .error=${this.detailsError}
                @close=${this.#closeDetails}
                @navigate=${(e: CustomEvent<CommitDetailsEvents['navigate']>) => void this.revealCommit(e.detail.hash)}
                @open-diff=${(e: CustomEvent<CommitDetailsEvents['open-diff']>) => {
                  const d = this.details;
                  if (d)
                    host.notify('file/diff', {
                      repo: this.repo,
                      hash: d.hash,
                      baseRef: d.baseRef,
                      file: e.detail.file,
                    });
                }}
                @open-file=${(e: CustomEvent<CommitDetailsEvents['open-file']>) => {
                  const d = this.details;
                  if (d)
                    host.notify('file/open', {
                      repo: this.repo,
                      hash: d.hash,
                      path: e.detail.file.path,
                    });
                }}
                @copy=${(e: CustomEvent<CommitDetailsEvents['copy']>) => host.notify('clipboard/write', e.detail)}
              ></gitbough-commit-details>`
          : nothing
      }
    `;
  }

  get #selectedIndex(): number {
    return this.selectedHash === undefined
      ? -1
      : this.rows.rows.findIndex((r) => r.commit.hash === this.selectedHash);
  }

  #branchLabel(): string {
    const [first, ...rest] = this.branches;
    if (first === undefined) return 'All branches';
    return rest.length === 0 ? shortRefName(first) : `${shortRefName(first)} + ${rest.length} more`;
  }

  #searchStatus(): string {
    if (!this.searchQuery.trim()) return '';
    if (this.searchMatches.length === 0) return 'No results';
    return `${this.matchPos + 1} of ${this.searchMatches.length}${this.graph?.hasMore ? '+' : ''}`;
  }

  // ── Selection & details ───────────────────────────────────────────────

  #select(index: number, open: boolean): void {
    const hash = this.rows.rows[index]?.commit.hash;
    if (hash === undefined) return;
    const changed = hash !== this.selectedHash;
    this.selectedHash = hash;
    persisted.update({ selected: hash });
    if (open) this.detailsOpen = true;
    if (this.detailsOpen && (changed || open)) {
      if (changed) this.details = undefined;
      void this.#loadDetails(hash);
    }
  }

  #toggleDetails(): void {
    if (this.detailsOpen) this.#closeDetails();
    else if (this.selectedHash) {
      this.detailsOpen = true;
      void this.#loadDetails(this.selectedHash);
    }
  }

  #closeDetails = (): void => {
    this.detailsOpen = false;
    this.details = undefined;
    this.list?.focus();
  };

  // ── Search ────────────────────────────────────────────────────────────

  #search(query: string): void {
    this.searchQuery = query;
    this.#updateMatches(true);
  }

  #updateMatches(jump: boolean): void {
    this.searchMatches = searchRows(this.rows.rows, this.searchQuery);
    if (this.searchMatches.length === 0) {
      this.matchPos = -1;
      return;
    }
    const from = Math.max(0, this.#selectedIndex);
    const at = this.searchMatches.findIndex((i) => i >= from);
    this.matchPos = at === -1 ? 0 : at;
    if (jump) this.#goToMatch();
  }

  #stepMatch(direction: 1 | -1): void {
    if (this.searchMatches.length === 0) return;
    this.matchPos =
      (this.matchPos + direction + this.searchMatches.length) % this.searchMatches.length;
    this.#goToMatch();
  }

  #goToMatch(): void {
    const index = this.searchMatches[this.matchPos];
    if (index === undefined) return;
    this.#select(index, false);
    void this.updateComplete.then(() => this.list?.reveal(index));
  }

  #exitSearch = (): void => {
    this.#search('');
    this.list?.focus();
  };

  // ── Actions ───────────────────────────────────────────────────────────

  #pickBranches = async (): Promise<void> => {
    const picked = await host.request('branches/pick', {
      repo: this.repo,
      selected: this.branches,
    });
    if (picked === null) return;
    this.branches = picked;
    this.limit = this.settings.pageSize;
    persisted.update({ branches: picked });
    await this.load();
  };

  #onKey = (event: KeyboardEvent): void => {
    if (this.active && event.key === 'Escape' && this.detailsOpen && !event.defaultPrevented) {
      this.#closeDetails();
    }
  };

  // ── Resizing ──────────────────────────────────────────────────────────

  #startResize = (down: PointerEvent): void => {
    const sash = down.currentTarget as HTMLElement;
    sash.setPointerCapture(down.pointerId);
    const startY = down.clientY;
    const startHeight = this.detailsHeight;
    const move = (e: PointerEvent): void =>
      this.#setDetailsHeight(startHeight + startY - e.clientY, false);
    const up = (): void => {
      sash.removeEventListener('pointermove', move);
      persisted.update({ detailsHeight: this.detailsHeight });
    };
    sash.addEventListener('pointermove', move);
    sash.addEventListener('pointerup', up, { once: true });
    sash.addEventListener('pointercancel', up, { once: true });
  };

  #setDetailsHeight(height: number, persist = true): void {
    const max = (this.body?.clientHeight ?? 800) - MIN_PANE;
    this.detailsHeight = Math.round(Math.min(Math.max(height, MIN_PANE), Math.max(MIN_PANE, max)));
    if (persist) persisted.update({ detailsHeight: this.detailsHeight });
  }

  static override styles = [
    tokens,
    css`
      :host {
        display: flex;
        flex-direction: column;
        min-height: 0;
      }
      .toolbar {
        padding: 0 12px;
      }
      .label {
        max-width: 220px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .search {
        flex: 0 1 400px;
      }
      .spacer {
        flex: 1;
      }
      .count {
        font-size: 11.5px;
        color: var(--gitbough-muted);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      @media (max-width: 640px) {
        .label,
        .count {
          display: none;
        }
      }

      .body {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
      }
      gitbough-graph-list {
        flex: 1;
      }
      gitbough-commit-details {
        flex: none;
        animation: rise 220ms var(--gitbough-ease);
      }
      .sash {
        flex: none;
        height: 7px;
        margin: -3px 0;
        position: relative;
        z-index: 1;
        cursor: ns-resize;
        touch-action: none;
      }
      .sash::after {
        content: '';
        position: absolute;
        inset: 3px 0;
        background: var(--gitbough-border);
        transition: background-color 150ms ease 250ms, inset 150ms ease 250ms;
      }
      .sash:hover::after,
      .sash:active::after {
        inset: 2px 0;
        background: var(--vscode-sash-hoverBorder, var(--gitbough-accent));
      }
    `,
  ];
}
