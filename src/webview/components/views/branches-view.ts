/**
 * The Branches view: the current branch up front, then every other branch
 * as a card showing how far it has drifted from the default branch, then
 * tags. Right-click any card for the full native menu.
 */
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';
import { styleMap } from 'lit/directives/style-map.js';
import type {
  BranchOverview,
  BranchSummary,
  Divergence,
  TagSummary,
} from '../../../shared/model.ts';
import type { RunnableCommand } from '../../../shared/protocol.ts';
import {
  formatAbsolute,
  formatFull,
  formatRelative,
  hashIndex,
  initials,
  plural,
} from '../../lib/format.ts';
import { host } from '../../lib/host.ts';
import { type IconName, icon } from '../../lib/icons.ts';
import { commandContext, menuContext } from '../../lib/menuContext.ts';
import { PALETTE_SIZE, tokens } from '../../lib/styles.ts';
import type { SearchField } from '../search-field.ts';
import { RepoView } from './repo-view.ts';
import '../search-field.ts';

const STALE_AFTER_DAYS = 90;
const TAG_PAGE = 200;

type Filter = 'all' | 'active' | 'stale' | 'merged';

const FILTERS: readonly { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'stale', label: 'Stale' },
  { id: 'merged', label: 'Merged' },
];

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-branches-view': BranchesView;
  }
}

@customElement('gitbough-branches-view')
export class BranchesView extends RepoView {
  @state() private accessor overview: BranchOverview | undefined;
  @state() private accessor loading = false;
  @state() private accessor error = '';
  @state() private accessor filterText = '';
  @state() private accessor filter: Filter = 'all';
  @state() private accessor tagLimit = TAG_PAGE;

  @query('gitbough-search-field') private accessor search: SearchField | null = null;

  #request = 0;
  #showTimer: ReturnType<typeof setTimeout> | undefined;

  override focusSearch(): void {
    this.search?.focus();
  }

  protected override resetForRepo(): void {
    this.overview = undefined;
  }

  protected override async load(): Promise<void> {
    const request = ++this.#request;
    this.loading = true;
    try {
      const overview = await host.request('branches/overview', { repo: this.repo });
      if (request !== this.#request) return;
      this.overview = overview;
      this.error = '';
    } catch (error) {
      if (request === this.#request)
        this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (request === this.#request) this.loading = false;
    }
  }

  // ── Rendering ─────────────────────────────────────────────────────────

  override render(): TemplateResult {
    return html`
      <div class="toolbar">
        <gitbough-search-field
          class="search"
          placeholder="Filter branches and tags"
          shortcut
          .value=${this.filterText}
          @search-input=${(e: CustomEvent<{ query: string }>) => this.#setFilterText(e.detail.query)}
          @search-exit=${() => this.#setFilterText('')}
        ></gitbough-search-field>
        <div class="filters" role="radiogroup" aria-label="Show">
          ${FILTERS.map(
            (
              f,
            ) => html`<button role="radio" aria-checked=${this.filter === f.id} class=${this.filter === f.id ? 'on' : ''}
              @click=${() => this.#setFilter(f.id)}>${f.label}</button>`,
          )}
        </div>
        <span class="spacer"></span>
        ${this.loading ? html`<span class="progress" aria-label="Loading"></span>` : nothing}
      </div>
      <div class="scroll">${this.#renderContent()}</div>
    `;
  }

  #renderContent(): TemplateResult {
    if (this.error) return html`<div class="message error">${icon('warning')} ${this.error}</div>`;
    const overview = this.overview;
    if (!overview) return this.#renderSkeleton();

    const now = Date.now() / 1000;
    const isStale = (b: BranchSummary): boolean => now - b.date > STALE_AFTER_DAYS * 86400;
    const text = this.filterText.trim().toLowerCase();
    const matchesText = (b: {
      name: string;
      subject: string;
      author?: { name: string };
    }): boolean =>
      !text ||
      b.name.toLowerCase().includes(text) ||
      b.subject.toLowerCase().includes(text) ||
      (b.author?.name.toLowerCase().includes(text) ?? false);
    const matchesFilter = (b: BranchSummary): boolean =>
      this.filter === 'all' ||
      (this.filter === 'stale' && isStale(b)) ||
      (this.filter === 'merged' && b.merged) ||
      (this.filter === 'active' && !isStale(b) && !b.merged);

    const current = overview.branches.find((b) => b.current);
    const visible = overview.branches.filter(
      (b) => !b.current && matchesText(b) && matchesFilter(b),
    );
    const locals = visible.filter((b) => b.kind === 'head');
    const remotes = visible.filter((b) => b.kind === 'remote');
    const tags = this.filter === 'all' ? overview.tags.filter((t) => matchesText(t)) : [];
    const showCurrent = current && this.filter === 'all' && matchesText(current);
    const nothingShown = !showCurrent && locals.length + remotes.length + tags.length === 0;

    return html`
      ${showCurrent ? this.#renderCurrent(current, overview.defaultBranch) : nothing}
      ${this.#section('Local branches', 'git-branch', locals, (b) => this.#renderCard(b, overview.defaultBranch, isStale(b)))}
      ${this.#section('Remote branches', 'cloud', remotes, (b) => this.#renderCard(b, overview.defaultBranch, isStale(b)))}
      ${
        tags.length
          ? html`<section>
              <h3>${icon('tag', 'small')} Tags <span class="count">${tags.length}</span></h3>
              <ol class="tags">${tags.slice(0, this.tagLimit).map((t) => this.#renderTag(t))}</ol>
              ${
                tags.length > this.tagLimit
                  ? html`<button class="pill-button tags-more" @click=${() => {
                      this.tagLimit += TAG_PAGE;
                    }}>Show ${Math.min(tags.length - this.tagLimit, TAG_PAGE).toLocaleString()} more</button>`
                  : nothing
              }
            </section>`
          : nothing
      }
      ${nothingShown ? html`<div class="message">${icon('search')} Nothing matches.</div>` : nothing}
    `;
  }

  #section<T>(
    title: string,
    glyph: IconName,
    items: readonly T[],
    render: (item: T) => TemplateResult,
  ): TemplateResult | typeof nothing {
    if (items.length === 0) return nothing;
    return html`<section>
      <h3>${icon(glyph, 'small')} ${title} <span class="count">${items.length}</span></h3>
      <div class="grid">${items.map(render)}</div>
    </section>`;
  }

  #renderCurrent(branch: BranchSummary, defaultBranch: string | undefined): TemplateResult {
    const sync = branch.sync;
    const status = branch.upstreamGone
      ? html`<span class="sync warn">${icon('warning', 'small')} Upstream ${branch.upstream} is gone</span>`
      : !branch.upstream
        ? html`<span class="sync">${icon('cloud-upload', 'small')} Not published yet</span>`
        : sync && (sync.ahead || sync.behind)
          ? html`<span class="sync">
              ${sync.behind ? html`<b class="behind">${icon('arrow-down', 'small')}${sync.behind}</b>` : nothing}
              ${sync.ahead ? html`<b class="ahead">${icon('arrow-up', 'small')}${sync.ahead}</b>` : nothing}
              vs ${branch.upstream}</span>`
          : html`<span class="sync ok">${icon('pass', 'small')} Up to date with ${branch.upstream}</span>`;

    return html`<section class="hero c${hashIndex(branch.name, PALETTE_SIZE)}" data-vscode-context=${JSON.stringify(this.#context(branch))}>
      <div class="hero-main">
        <div class="eyebrow">Current branch</div>
        <h2>${icon('git-branch')} ${branch.name}</h2>
        <div class="hero-status">${status}</div>
        ${this.#renderCommitLine(branch)}
      </div>
      <div class="hero-side">
        ${branch.base && defaultBranch ? this.#renderDivergence(branch.base, defaultBranch, true) : nothing}
        <div class="actions">
          ${branch.upstream && sync?.behind ? this.#action('gitbough.branch.pull', branch, 'repo-pull', 'Pull', true) : nothing}
          ${
            !branch.upstream
              ? this.#action('gitbough.branch.push', branch, 'cloud-upload', 'Publish', true)
              : sync?.ahead
                ? this.#action('gitbough.branch.push', branch, 'repo-push', 'Push', !sync.behind)
                : nothing
          }
          ${this.#action('gitbough.commit.createBranch', branch, 'git-branch', 'New branch')}
          <button class="pill-button" title="Show in graph" @click=${() => this.#showCommit(branch.hash)}>${icon('target', 'small')}</button>
        </div>
      </div>
    </section>`;
  }

  #renderCard(
    branch: BranchSummary,
    defaultBranch: string | undefined,
    stale: boolean,
  ): TemplateResult {
    const color = hashIndex(branch.name, PALETTE_SIZE);
    const remote = branch.kind === 'remote';
    const checkout: RunnableCommand = remote
      ? 'gitbough.remoteBranch.checkout'
      : 'gitbough.branch.checkout';
    return html`<article
      class="card c${color} ${stale ? 'stale' : ''}"
      tabindex="0"
      title="Click to show in graph · double-click to check out"
      data-vscode-context=${JSON.stringify(this.#context(branch))}
      @click=${() => this.#scheduleShow(branch.hash)}
      @dblclick=${() => this.#checkout(checkout, branch)}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key === 'Enter') this.#showCommit(branch.hash);
      }}
    >
      <div class="card-head">
        <span class="branch-icon">${icon(remote ? 'cloud' : 'git-branch', 'small')}</span>
        <span class="name" title=${branch.name}>${branch.name}</span>
        ${branch.merged ? html`<span class="tag merged" title="Fully merged into ${defaultBranch}">${icon('git-merge', 'small')} merged</span>` : nothing}
        ${stale ? html`<span class="tag" title="No commits in ${STALE_AFTER_DAYS} days">stale</span>` : nothing}
        ${branch.upstreamGone ? html`<span class="tag warn" title="Upstream branch was deleted">gone</span>` : nothing}
        ${
          branch.sync && (branch.sync.ahead || branch.sync.behind)
            ? html`<span class="tag" title="Compared with ${branch.upstream}">
                ${branch.sync.ahead ? html`↑${branch.sync.ahead}` : nothing}${branch.sync.behind ? html` ↓${branch.sync.behind}` : nothing}
              </span>`
            : nothing
        }
      </div>
      <p class="subject" title=${branch.subject}>${branch.subject}</p>
      ${this.#renderCommitLine(branch)}
      ${branch.base && defaultBranch ? this.#renderDivergence(branch.base, defaultBranch, false) : nothing}
      <div class="card-actions">
        <button class="icon small" title="Check out" @click=${(e: Event) => {
          e.stopPropagation();
          this.#run(checkout, branch);
        }}>${icon('check', 'small')}</button>
        ${
          remote
            ? nothing
            : html`<button class="icon small" title=${branch.upstream ? 'Push' : 'Publish'} @click=${(
                e: Event,
              ) => {
                e.stopPropagation();
                this.#run('gitbough.branch.push', branch);
              }}>${icon(branch.upstream ? 'repo-push' : 'cloud-upload', 'small')}</button>`
        }
        <button class="icon small" title="Delete…" @click=${(e: Event) => {
          e.stopPropagation();
          this.#run(remote ? 'gitbough.remoteBranch.delete' : 'gitbough.branch.delete', branch);
        }}>${icon('trash', 'small')}</button>
      </div>
    </article>`;
  }

  #renderCommitLine(branch: BranchSummary): TemplateResult {
    return html`<div class="commit-line">
      <span class="avatar small c${hashIndex(branch.author.email, PALETTE_SIZE)}">${initials(branch.author.name)}</span>
      <span class="author">${branch.author.name}</span>
      <span class="muted" title=${formatFull(branch.date)}>· ${formatRelative(branch.date)}</span>
      <span class="hash mono muted">${branch.hash.slice(0, 7)}</span>
    </div>`;
  }

  /**
   * A diverging bar: commits behind the default branch grow left, commits
   * ahead grow right. Square-root scaled so 1 and 400 are both readable.
   */
  #renderDivergence(d: Divergence, base: string, large: boolean): TemplateResult {
    const scale = (n: number): string =>
      `${n === 0 ? 0 : Math.max(6, Math.min(100, Math.sqrt(n) * 14))}%`;
    const label =
      d.ahead === 0 && d.behind === 0
        ? `Same as ${base}`
        : `${plural(d.behind, 'commit')} behind, ${plural(d.ahead, 'commit')} ahead of ${base}`;
    return html`<div class="divergence ${large ? 'large' : ''}" title=${label}>
      <span class="num behind">${d.behind ? `↓${d.behind.toLocaleString()}` : ''}</span>
      <span class="bar left"><i style=${styleMap({ width: scale(d.behind) })}></i></span>
      <span class="axis"></span>
      <span class="bar right"><i style=${styleMap({ width: scale(d.ahead) })}></i></span>
      <span class="num ahead">${d.ahead ? `↑${d.ahead.toLocaleString()}` : ''}</span>
      ${large ? html`<span class="base">vs ${base}</span>` : nothing}
    </div>`;
  }

  #renderTag(tag: TagSummary): TemplateResult {
    return html`<li
      tabindex="0"
      data-vscode-context=${JSON.stringify(
        menuContext({
          section: 'tag',
          repo: this.repo,
          hash: tag.hash,
          refName: tag.name,
          subject: tag.subject,
        }),
      )}
      @click=${() => this.#showCommit(tag.hash)}
      title="Click to show in graph"
    >
      <span class="tag-name">${icon('tag', 'small')} ${tag.name}</span>
      <span class="tag-subject">${tag.subject}</span>
      <span class="muted" title=${formatFull(tag.date)}>${tag.date ? formatAbsolute(tag.date) : ''}</span>
    </li>`;
  }

  #renderSkeleton(): TemplateResult {
    return html`<div class="hero skeleton"></div>
      <div class="grid">${Array.from({ length: 6 }, () => html`<div class="card skeleton"></div>`)}</div>`;
  }

  // ── Actions ───────────────────────────────────────────────────────────

  #action(
    command: RunnableCommand,
    branch: BranchSummary,
    glyph: IconName,
    label: string,
    primary = false,
  ): TemplateResult {
    return html`<button class="pill-button ${primary ? 'primary' : ''}" @click=${() => this.#run(command, branch)}>
      ${icon(glyph, 'small')} ${label}
    </button>`;
  }

  #context(branch: BranchSummary) {
    return menuContext(
      branch.kind === 'remote'
        ? {
            section: 'remoteBranch',
            repo: this.repo,
            hash: branch.hash,
            refName: branch.name,
            subject: branch.subject,
          }
        : {
            section: 'branch',
            repo: this.repo,
            hash: branch.hash,
            subject: branch.subject,
            refName: branch.name,
            current: branch.current,
            ...(branch.upstream !== undefined && { upstream: branch.upstream }),
          },
    );
  }

  #run(command: RunnableCommand, branch: BranchSummary): void {
    void host.request('command/run', {
      command,
      context: commandContext(
        {
          repo: this.repo,
          hash: branch.hash,
          subject: branch.subject,
          refName: branch.name,
          ...(branch.upstream !== undefined && { upstream: branch.upstream }),
        },
        true,
      ),
    });
  }

  #showCommit(hash: string): void {
    this.dispatchEvent(
      new CustomEvent('show-commit', { detail: { hash }, bubbles: true, composed: true }),
    );
  }

  /** A single click shows the commit; a double-click checks out and cancels that. */
  #scheduleShow(hash: string): void {
    clearTimeout(this.#showTimer);
    this.#showTimer = setTimeout(() => this.#showCommit(hash), 250);
  }

  #checkout(command: RunnableCommand, branch: BranchSummary): void {
    clearTimeout(this.#showTimer);
    this.#run(command, branch);
  }

  #setFilterText(query: string): void {
    this.filterText = query;
    this.tagLimit = TAG_PAGE;
  }

  #setFilter(filter: Filter): void {
    this.filter = filter;
    this.tagLimit = TAG_PAGE;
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
        gap: 10px;
      }
      .search {
        flex: 0 1 320px;
      }
      .spacer {
        flex: 1;
      }
      .filters {
        display: inline-flex;
        gap: 2px;
        padding: 2px;
        border-radius: 8px;
        background: var(--gitbough-subtle);
      }
      .filters button {
        height: 22px;
        padding: 0 10px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: var(--gitbough-muted);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
      }
      .filters button:hover {
        color: var(--gitbough-fg);
      }
      .filters button.on {
        color: var(--gitbough-fg);
        background: var(--gitbough-bg);
        box-shadow: 0 0 0 1px var(--gitbough-card-border);
      }
      .scroll {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding: 4px 16px 24px;
      }
      section {
        margin-bottom: 22px;
        animation: rise 260ms var(--gitbough-ease) both;
      }
      h3 {
        display: flex;
        align-items: center;
        gap: 7px;
        margin: 0 0 10px;
        font-size: 12px;
        font-weight: 600;
        color: var(--gitbough-muted);
      }
      .count {
        padding: 0 6px;
        border-radius: 8px;
        font-weight: 500;
        background: var(--gitbough-subtle);
      }

      /* Current branch */
      .hero {
        position: relative;
        display: flex;
        flex-wrap: wrap;
        align-items: flex-end;
        justify-content: space-between;
        gap: 16px 32px;
        padding: 18px 20px;
        border-radius: 12px;
        border: 1px solid color-mix(in srgb, var(--c) 35%, var(--gitbough-card-border));
        background:
          radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--c) 16%, transparent) 0%, transparent 60%),
          var(--gitbough-card);
        box-shadow: var(--gitbough-shadow);
        overflow: hidden;
      }
      .eyebrow {
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--c);
      }
      .hero h2 {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 4px 0 6px;
        font-size: 1.6em;
        font-weight: 650;
        letter-spacing: -0.015em;
        overflow-wrap: anywhere;
      }
      .hero h2 .codicon {
        font-size: 20px;
        color: var(--c);
      }
      .hero-main {
        min-width: 0;
        flex: 1 1 320px;
      }
      .hero-status {
        margin-bottom: 12px;
      }
      .hero-side {
        display: grid;
        justify-items: end;
        gap: 12px;
      }
      .sync {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        color: var(--gitbough-muted);
      }
      .sync b {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      .sync .behind {
        color: var(--gitbough-modified);
      }
      .sync .ahead {
        color: var(--gitbough-added);
      }
      .sync.ok .codicon {
        color: var(--gitbough-added);
      }
      .sync.warn {
        color: var(--vscode-editorWarning-foreground, var(--gitbough-modified));
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        justify-content: flex-end;
      }

      /* Branch cards */
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
        gap: 10px;
      }
      .card {
        position: relative;
        display: grid;
        gap: 8px;
        align-content: start;
        min-height: 138px;
        padding: 12px 14px 12px;
        border-radius: 10px;
        border: 1px solid var(--gitbough-card-border);
        background: var(--gitbough-card);
        cursor: pointer;
        outline: none;
        transition: transform 160ms var(--gitbough-ease), box-shadow 160ms var(--gitbough-ease), border-color 160ms ease, background-color 160ms ease;
      }
      .card:hover,
      .card:focus-visible {
        transform: translateY(-2px);
        border-color: color-mix(in srgb, var(--c) 45%, var(--gitbough-card-border));
        background: var(--gitbough-card-hover);
        box-shadow: var(--gitbough-shadow);
      }
      .card:focus-visible {
        outline: 1px solid var(--gitbough-focus);
      }
      .card.stale {
        opacity: 0.72;
      }
      .card.stale:hover {
        opacity: 1;
      }
      .card-head {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .branch-icon {
        display: grid;
        place-items: center;
        flex: none;
        width: 22px;
        height: 22px;
        border-radius: 6px;
        color: var(--c);
        background: color-mix(in srgb, var(--c) 16%, transparent);
      }
      .name {
        flex: 1;
        min-width: 0;
        font-weight: 600;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .tag {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        flex: none;
        padding: 0 6px;
        height: 18px;
        border-radius: 5px;
        font-size: 11px;
        color: var(--gitbough-muted);
        background: var(--gitbough-subtle);
      }
      .tag.merged {
        color: var(--gitbough-lane-1);
        background: color-mix(in srgb, var(--gitbough-lane-1) 14%, transparent);
      }
      .tag.warn {
        color: var(--vscode-editorWarning-foreground, var(--gitbough-modified));
      }
      .subject {
        margin: 0;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        line-height: 1.45;
        min-height: 2.9em;
      }
      .commit-line {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        font-size: 12px;
      }
      .author {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .commit-line .hash {
        margin-left: auto;
      }
      .hero .commit-line .hash {
        margin-left: 6px;
      }
      .avatar.small {
        width: 18px;
        height: 18px;
        font-size: 8px;
      }
      .card-actions {
        position: absolute;
        top: 8px;
        right: 8px;
        display: flex;
        gap: 2px;
        padding: 2px;
        border-radius: 8px;
        background: var(--gitbough-card-hover);
        box-shadow: 0 0 0 1px var(--gitbough-card-border);
        opacity: 0;
        transform: translateY(-2px);
        transition: opacity 140ms ease, transform 140ms var(--gitbough-ease);
      }
      .card:hover .card-actions,
      .card:focus-within .card-actions {
        opacity: 1;
        transform: none;
      }
      .card-actions .icon.small {
        width: 24px;
        height: 24px;
      }

      /* Divergence bar */
      .divergence {
        display: grid;
        grid-template-columns: 40px 1fr 2px 1fr 40px;
        align-items: center;
        gap: 4px;
        font-size: 11px;
        font-variant-numeric: tabular-nums;
        color: var(--gitbough-muted);
      }
      .divergence.large {
        grid-template-columns: 46px 120px 2px 120px 46px auto;
        font-size: 12px;
      }
      .divergence .num.behind {
        text-align: right;
      }
      .divergence .bar {
        display: flex;
        height: 6px;
        border-radius: 3px;
        background: color-mix(in srgb, var(--gitbough-fg) 7%, transparent);
        overflow: hidden;
      }
      .divergence .bar.left {
        justify-content: flex-end;
      }
      .divergence .bar i {
        display: block;
        height: 100%;
        border-radius: 3px;
        transition: width 400ms var(--gitbough-ease);
      }
      .divergence .bar.left i {
        background: var(--gitbough-modified);
      }
      .divergence .bar.right i {
        background: var(--gitbough-added);
      }
      .divergence .axis {
        height: 12px;
        border-radius: 1px;
        background: color-mix(in srgb, var(--gitbough-fg) 25%, transparent);
      }
      .divergence .base {
        margin-left: 6px;
      }

      /* Tags */
      .tags {
        list-style: none;
        margin: 0;
        padding: 4px;
        border-radius: 10px;
        border: 1px solid var(--gitbough-card-border);
        background: var(--gitbough-card);
      }
      .tags-more {
        margin-top: 8px;
      }
      .tags li {
        display: grid;
        grid-template-columns: minmax(120px, max-content) minmax(0, 1fr) auto;
        align-items: center;
        gap: 14px;
        height: 30px;
        padding: 0 10px;
        border-radius: 7px;
        cursor: pointer;
        outline: none;
      }
      .tags li:hover {
        background: var(--gitbough-card-hover);
      }
      .tags li:focus-visible {
        outline: 1px solid var(--gitbough-focus);
      }
      .tag-name {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-weight: 600;
        font-family: var(--gitbough-mono);
        font-size: 0.95em;
      }
      .tag-name .codicon {
        color: var(--gitbough-muted);
      }
      .tag-subject {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        color: var(--gitbough-muted);
      }

      .message {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 24px 4px;
        color: var(--gitbough-muted);
      }
      .message.error {
        color: var(--vscode-errorForeground);
      }
      .skeleton {
        min-height: 138px;
        border: 1px solid var(--gitbough-card-border);
        background: linear-gradient(90deg, var(--gitbough-card) 0%, var(--gitbough-card-hover) 50%, var(--gitbough-card) 100%);
        background-size: 200% 100%;
        animation: shimmer 1.4s ease-in-out infinite;
        box-shadow: none;
        cursor: default;
      }
      .hero.skeleton {
        min-height: 150px;
        margin-bottom: 22px;
      }
      @keyframes shimmer {
        from { background-position: 100% 0; }
        to { background-position: -100% 0; }
      }
    `,
  ];
}
