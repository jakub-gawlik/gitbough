/**
 * The commit list: a virtualised, keyboard-navigable listbox where each row
 * draws its own slice of the graph as a small SVG.
 */
import { css, html, LitElement, nothing, type PropertyValues, svg, type TemplateResult } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { styleMap } from 'lit/directives/style-map.js';
import type { Segment } from '../../shared/graph/layout.ts';
import type { DateFormat } from '../../shared/model.ts';
import {
  formatAbsolute,
  formatFull,
  formatRelative,
  hashIndex,
  initials,
  plural,
} from '../lib/format.ts';
import { icon } from '../lib/icons.ts';
import { type MenuContextRecord, menuContext } from '../lib/menuContext.ts';
import type { Badge, RowModel } from '../lib/rows.ts';
import { PALETTE_SIZE, tokens } from '../lib/styles.ts';

/** Must match `--gitbough-row` and `--gitbough-lane` in styles.ts. */
const ROW = 30;
const LANE = 16;
const PAD = 8;
/** Lanes that fit in the column before the graph scrolls sideways. */
const MAX_LANES = 14;
const OVERSCAN = 12;
const MID = ROW / 2;

const x = (lane: number): number => PAD + lane * LANE + LANE / 2;

/** A vertical S-curve between two lanes, with vertical tangents at both ends. */
function curve(x1: number, y1: number, x2: number, y2: number): string {
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  const ym = (y1 + y2) / 2;
  return `M${x1} ${y1}C${x1} ${ym} ${x2} ${ym} ${x2} ${y2}`;
}

export interface GraphListEvents {
  /** A row was selected. `open` asks for its details to be shown. */
  'row-select': { readonly index: number; readonly open: boolean };
  /** Enter was pressed on a row. */
  'row-activate': { readonly index: number };
  /** A ref badge was double-clicked. */
  'badge-activate': { readonly badge: Badge };
  /** The user scrolled near the end of the loaded commits. */
  'load-more': undefined;
}

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-graph-list': GraphList;
  }
  interface HTMLElementEventMap {
    'row-select': CustomEvent<GraphListEvents['row-select']>;
    'row-activate': CustomEvent<GraphListEvents['row-activate']>;
    'badge-activate': CustomEvent<GraphListEvents['badge-activate']>;
    'load-more': CustomEvent<undefined>;
  }
}

@customElement('gitbough-graph-list')
export class GraphList extends LitElement {
  @property({ attribute: false }) accessor rows: readonly RowModel[] = [];
  @property({ type: Number }) accessor lanes = 1;
  @property({ type: Number }) accessor selected = -1;
  @property({ attribute: false }) accessor matchSet: ReadonlySet<number> = new Set();
  @property({ type: Number }) accessor currentMatch = -1;
  @property() accessor query = '';
  @property() accessor repo = '';
  @property() accessor dateFormat: DateFormat = 'relative';
  @property({ type: Number }) accessor uncommitted = 0;
  @property({ type: Boolean }) accessor hasMore = false;
  @property({ type: Boolean }) accessor loadingMore = false;

  @state() private accessor scrollOffset = 0;
  @state() private accessor viewportHeight = 600;

  /** Shared horizontal scroll of the graph column. Not reactive, so dragging it does not rebuild the rows. */
  #graphScroll = 0;

  @query('.viewport') private accessor viewport!: HTMLElement;

  #resizeObserver = new ResizeObserver(([entry]) => {
    if (entry) this.viewportHeight = entry.contentRect.height;
  });
  #frame = 0;

  /** Puts keyboard focus on the list. */
  override focus(): void {
    this.viewport.focus();
  }

  /** Scrolls so the row is visible, centring it if it was far away (or if asked). */
  reveal(index: number, center = false): void {
    const top = index * ROW;
    const { scrollTop, clientHeight } = this.viewport;
    if (center) {
      this.viewport.scrollTo({ top: top - clientHeight / 2 + ROW / 2, behavior: 'smooth' });
      return;
    }
    if (top >= scrollTop && top + ROW <= scrollTop + clientHeight) return;
    const near = top >= scrollTop - ROW * 3 && top <= scrollTop + clientHeight + ROW * 3;
    this.viewport.scrollTop = near
      ? top < scrollTop
        ? top
        : top + ROW - clientHeight
      : top - clientHeight / 2 + ROW / 2;
  }

  override firstUpdated(): void {
    this.#resizeObserver.observe(this.viewport);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#resizeObserver.disconnect();
    cancelAnimationFrame(this.#frame);
  }

  protected override updated(changed: PropertyValues): void {
    if (changed.has('rows') || changed.has('scrollOffset') || changed.has('viewportHeight')) {
      this.#maybeLoadMore();
    }
    if (changed.has('rows') || changed.has('scrollOffset') || changed.has('lanes')) {
      this.#syncGraphScroll();
    }
  }

  override render(): TemplateResult {
    const laneCount = Math.max(this.lanes, 1);
    const columnWidth = PAD * 2 + Math.min(laneCount, MAX_LANES) * LANE;
    const graphWidth = PAD * 2 + laneCount * LANE;
    const first = Math.max(0, Math.floor(this.scrollOffset / ROW) - OVERSCAN);
    const last = Math.min(
      this.rows.length,
      Math.ceil((this.scrollOffset + this.viewportHeight) / ROW) + OVERSCAN,
    );
    const visible = this.rows.slice(first, last);
    const selectedRow = this.rows[this.selected];

    return html`
      <div class="frame" style=${styleMap({ '--graph-w': `${columnWidth}px` })}>
        <div class="header" aria-hidden="true">
          <div class="graph-scroll header-scroll" @scroll=${this.#onGraphScroll}>
            <span style=${styleMap({ width: `${graphWidth}px` })}></span>
          </div>
          <span>Message</span>
          <span class="col-author">Author</span>
          <span class="col-date">Date</span>
          <span class="col-hash">Commit</span>
        </div>
        <div
          class="viewport"
          tabindex="0"
          role="listbox"
          aria-label="Commits"
          aria-activedescendant=${this.selected >= 0 ? `row-${this.selected}` : nothing}
          data-vscode-context=${selectedRow ? JSON.stringify(this.#rowContext(selectedRow)) : '{}'}
          @scroll=${this.#onScroll}
          @keydown=${this.#onKeyDown}
          @click=${this.#onClick}
          @dblclick=${this.#onDoubleClick}
          @contextmenu=${this.#onContextMenu}
        >
          <div class="spacer" style=${styleMap({ height: `${this.rows.length * ROW + (this.hasMore ? ROW : 0)}px` })}>
            <div class="window" style=${styleMap({ transform: `translateY(${first * ROW}px)` })}>
              ${repeat(
                visible,
                (row) => row.commit.hash,
                (row, i) => this.#renderRow(row, first + i, graphWidth),
              )}
            </div>
            ${
              this.hasMore
                ? html`<div class="more" style=${styleMap({ top: `${this.rows.length * ROW}px` })}>
                    ${icon('loading', 'small spin')} Loading more commits…
                  </div>`
                : nothing
            }
          </div>
        </div>
      </div>
    `;
  }

  #renderRow(row: RowModel, index: number, graphWidth: number): TemplateResult {
    const { commit } = row;
    const classes = [
      'row',
      index === this.selected ? 'selected' : '',
      this.matchSet.has(index) ? 'match' : '',
      index === this.currentMatch ? 'current-match' : '',
      row.isUncommitted ? 'uncommitted' : '',
      row.isHead ? 'head' : '',
    ].join(' ');

    return html`
      <div
        class=${classes}
        id="row-${index}"
        role="option"
        aria-selected=${index === this.selected ? 'true' : 'false'}
        data-index=${index}
        data-vscode-context=${JSON.stringify(this.#rowContext(row))}
      >
        ${this.#renderGraph(row, graphWidth)}
        <div class="description">
          ${row.badges.map((badge, j) => this.#renderBadge(badge, j, row.layout.color, row.commit.hash))}
          ${
            row.isUncommitted
              ? html`<span class="subject">Uncommitted changes</span>
                  <span class="chip">${plural(this.uncommitted, 'file')}</span>`
              : html`<span class="subject" title=${commit.subject}>${highlight(commit.subject, this.query)}</span>`
          }
        </div>
        <div class="col-author">
          ${
            row.isUncommitted
              ? nothing
              : html`<span class="avatar c${hashIndex(commit.author.email, PALETTE_SIZE)}"
                    >${initials(commit.author.name)}</span
                  ><span class="author-name" title=${`${commit.author.name} <${commit.author.email}>`}
                    >${commit.author.name}</span
                  >`
          }
        </div>
        <div class="col-date" title=${row.isUncommitted ? nothing : formatFull(commit.authorDate)}>
          ${row.isUncommitted ? '' : this.#formatDate(commit.authorDate)}
        </div>
        <div class="col-hash mono">${row.isUncommitted ? '' : commit.hash.slice(0, 7)}</div>
      </div>
    `;
  }

  #renderGraph(row: RowModel, width: number): TemplateResult {
    const { layout, dashedLane } = row;
    const segment = (s: Segment, y1: number, y2: number, dashed: boolean): TemplateResult =>
      svg`<path class="c${s.color} ${dashed ? 'dashed' : ''}" d=${curve(x(s.from), y1, x(s.to), y2)} />`;

    const cx = x(layout.lane);
    const node = row.isUncommitted
      ? svg`<circle class="node uncommitted" cx=${cx} cy=${MID} r="4.5" />`
      : row.isHead
        ? svg`<circle class="halo c${layout.color}" cx=${cx} cy=${MID} r="10" />
              <circle class="node head c${layout.color}" cx=${cx} cy=${MID} r="5.5" />
              <circle class="node-dot c${layout.color}" cx=${cx} cy=${MID} r="2.25" />`
        : row.commit.parents.length > 1
          ? svg`<circle class="node merge c${layout.color}" cx=${cx} cy=${MID} r="4" />`
          : svg`<circle class="node c${layout.color}" cx=${cx} cy=${MID} r="4.5" />`;

    return html`<div class="graph-scroll" @scroll=${this.#onGraphScroll}>
      <svg class="graph" width=${width} height=${ROW} aria-hidden="true">
        ${layout.through.map(
          ({ lane, color }) =>
            svg`<path class="c${color} ${lane === dashedLane ? 'dashed' : ''}" d=${`M${x(lane)} 0V${ROW}`} />`,
        )}
        ${layout.incoming.map((s) => segment(s, 0, MID, s.from === dashedLane))}
        ${layout.outgoing.map((s) => segment(s, MID, ROW, row.isUncommitted))}
        ${node}
      </svg>
    </div>`;
  }

  #renderBadge(badge: Badge, index: number, color: number, hash: string): TemplateResult {
    const glyph =
      badge.kind === 'tag'
        ? 'tag'
        : badge.kind === 'remote'
          ? 'cloud'
          : badge.kind === 'head'
            ? 'git-commit'
            : 'git-branch';
    const title =
      badge.kind === 'branch'
        ? `Branch ${badge.name}${badge.syncedRemotes.length ? ` · in sync with ${badge.syncedRemotes.join(', ')}` : ''}${badge.current ? ' · checked out' : ''}\nDouble-click to check out`
        : badge.kind === 'remote'
          ? `Remote branch ${badge.name}\nDouble-click to check out`
          : badge.kind === 'tag'
            ? `Tag ${badge.name}`
            : 'Detached HEAD';
    return html`<span
      class="badge ${badge.kind} ${badge.current ? 'current' : ''} c${color}"
      data-badge=${index}
      title=${title}
      data-vscode-context=${JSON.stringify(badgeContext(badge, this.repo, hash))}
      >${icon(glyph, 'small')}<span class="badge-name">${badge.name}</span>${
        badge.syncedRemotes.length ? icon('cloud', 'small synced') : nothing
      }</span
    >`;
  }

  #formatDate(date: number): string {
    return this.dateFormat === 'absolute' ? formatAbsolute(date) : formatRelative(date);
  }

  #rowContext(row: RowModel): MenuContextRecord {
    return menuContext(
      row.isUncommitted
        ? { section: 'uncommitted' }
        : {
            section: 'commit',
            repo: this.repo,
            hash: row.commit.hash,
            subject: row.commit.subject,
          },
    );
  }

  // ── Events ────────────────────────────────────────────────────────────

  #onScroll = (): void => {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => {
      this.scrollOffset = this.viewport.scrollTop;
    });
  };

  #indexFrom(event: Event): number | undefined {
    const row = (event.target as Element).closest<HTMLElement>('.row');
    const index = Number(row?.dataset['index']);
    return Number.isInteger(index) ? index : undefined;
  }

  #onClick = (event: MouseEvent): void => {
    const index = this.#indexFrom(event);
    if (index !== undefined) this.#emit('row-select', { index, open: true });
  };

  #onContextMenu = (event: MouseEvent): void => {
    // Select what was right-clicked, like a native list. Never preventDefault:
    // VS Code needs the event to open its menu.
    const index = this.#indexFrom(event);
    if (index !== undefined && index !== this.selected)
      this.#emit('row-select', { index, open: false });
  };

  #onDoubleClick = (event: MouseEvent): void => {
    const badgeEl = (event.target as Element).closest<HTMLElement>('.badge');
    const index = this.#indexFrom(event);
    if (index === undefined) return;
    const badge = badgeEl ? this.rows[index]?.badges[Number(badgeEl.dataset['badge'])] : undefined;
    if (badge && badge.kind !== 'head' && !badge.current) {
      window.getSelection()?.removeAllRanges();
      this.#emit('badge-activate', { badge });
    }
  };

  #onKeyDown = (event: KeyboardEvent): void => {
    const page = Math.max(1, Math.floor(this.viewport.clientHeight / ROW) - 1);
    const last = this.rows.length - 1;
    const current = this.selected;
    const target = (() => {
      switch (event.key) {
        case 'ArrowDown':
          return current < 0 ? 0 : Math.min(last, current + 1);
        case 'ArrowUp':
          return Math.max(0, current - 1);
        case 'PageDown':
          return Math.min(last, current + page);
        case 'PageUp':
          return Math.max(0, current - page);
        case 'Home':
          return 0;
        case 'End':
          return last;
        default:
          return undefined;
      }
    })();

    if (target !== undefined && last >= 0) {
      event.preventDefault();
      this.#emit('row-select', { index: target, open: false });
      this.reveal(target);
    } else if (event.key === 'Enter' && current >= 0) {
      event.preventDefault();
      this.#emit('row-activate', { index: current });
    }
  };

  #maybeLoadMore(): void {
    if (!this.hasMore || this.loadingMore) return;
    const lastVisible = Math.ceil((this.scrollOffset + this.viewportHeight) / ROW);
    if (lastVisible >= this.rows.length - OVERSCAN * 2) this.#emit('load-more', undefined);
  }

  #emit<K extends keyof GraphListEvents>(type: K, detail: GraphListEvents[K]): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  #onGraphScroll = (event: Event): void => {
    const scroller = event.currentTarget;
    if (!(scroller instanceof HTMLElement)) return;
    const left = scroller.scrollLeft;
    if (left === this.#graphScroll) return;
    this.#graphScroll = left;
    this.#syncGraphScroll();
  };

  #syncGraphScroll(): void {
    for (const node of this.renderRoot.querySelectorAll<HTMLElement>('.graph-scroll')) {
      if (node.scrollLeft !== this.#graphScroll) node.scrollLeft = this.#graphScroll;
    }
  }

  static override styles = [
    tokens,
    css`
      :host {
        display: block;
        min-height: 0;
        container: list / inline-size;
      }
      .frame {
        display: flex;
        flex-direction: column;
        height: 100%;
      }
      .header,
      .row {
        display: grid;
        grid-template-columns: var(--graph-w) minmax(0, 1fr) 168px 116px 72px;
        align-items: center;
        column-gap: 12px;
        padding-right: 12px;
      }
      .header {
        flex: none;
        height: 26px;
        margin: 0 6px;
        font-size: 11.5px;
        color: var(--gitbough-muted);
        border-bottom: 1px solid var(--gitbough-border);
        user-select: none;
      }
      .viewport {
        flex: 1;
        min-height: 0;
        overflow: auto;
        outline: none;
        scrollbar-gutter: stable;
      }
      .spacer {
        position: relative;
      }
      .window {
        position: absolute;
        inset: 0 0 auto 0;
        will-change: transform;
      }
      .row {
        position: relative;
        height: var(--gitbough-row);
        margin: 0 6px;
        border-radius: 7px;
        cursor: default;
        user-select: none;
        --row-bg: var(--gitbough-bg);
        transition: background-color 90ms ease;
      }
      .row:hover {
        --row-bg: var(--gitbough-card-hover);
        background: var(--row-bg);
      }
      .row.match {
        background: color-mix(in srgb, var(--vscode-editor-findMatchHighlightBackground, #ea5c0055) 55%, transparent);
      }
      .row.selected {
        --row-bg: color-mix(in srgb, var(--gitbough-accent) 16%, var(--gitbough-bg));
        background: var(--row-bg);
      }
      .viewport:focus .row.selected {
        --row-bg: color-mix(in srgb, var(--gitbough-accent) 26%, var(--gitbough-bg));
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--gitbough-accent) 55%, transparent);
      }
      .row.current-match::before {
        content: '';
        position: absolute;
        left: -4px;
        top: 7px;
        bottom: 7px;
        width: 3px;
        border-radius: 2px;
        background: var(--vscode-editor-findMatchBorder, var(--gitbough-accent));
      }

      /* Graph */
      .graph-scroll {
        align-self: stretch;
        min-width: 0;
        overflow-x: auto;
        /* clip does not become a vertical scrollport, so the list still scrolls. */
        overflow-y: clip;
        scrollbar-width: none;
      }
      .graph-scroll.header-scroll {
        scrollbar-width: thin;
      }
      .header-scroll > span {
        display: block;
        height: 1px;
      }
      .graph {
        display: block;
        overflow: visible;
      }
      .graph path {
        fill: none;
        stroke: var(--c);
        stroke-width: 2;
        stroke-linecap: round;
        opacity: 0.92;
      }
      .halo {
        fill: color-mix(in srgb, var(--c) 22%, transparent);
      }
      .graph path.dashed {
        stroke: var(--gitbough-muted);
        stroke-dasharray: 2 4;
      }
      .node {
        fill: var(--c);
        stroke: var(--row-bg);
        stroke-width: 2;
      }
      .node.merge {
        fill: var(--row-bg);
        stroke: var(--c);
      }
      .node.head {
        fill: var(--row-bg);
        stroke: var(--c);
        stroke-width: 2.5;
      }
      .node-dot {
        fill: var(--c);
      }
      .node.uncommitted {
        fill: var(--row-bg);
        stroke: var(--gitbough-muted);
        stroke-dasharray: 2 2;
      }

      /* Description */
      .description {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .subject {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        min-width: 0;
      }
      .head .subject {
        font-weight: 600;
      }
      .uncommitted .subject {
        font-style: italic;
        color: var(--gitbough-muted);
      }
      mark {
        color: inherit;
        background: var(--vscode-editor-findMatchHighlightBackground, #ea5c0055);
        border-radius: 2px;
        outline: 1px solid var(--vscode-editor-findMatchHighlightBorder, transparent);
      }
      .chip {
        flex: none;
        padding: 0 7px;
        line-height: 18px;
        border-radius: 9px;
        font-size: 11px;
        background: var(--vscode-badge-background);
        color: var(--vscode-badge-foreground);
      }

      /* Ref badges */
      .badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex: none;
        max-width: 220px;
        height: 20px;
        padding: 0 8px 0 6px;
        border-radius: 6px;
        transition: transform 120ms var(--gitbough-ease), box-shadow 120ms ease;
        font-size: 11.5px;
        line-height: 1;
        white-space: nowrap;
        color: var(--gitbough-fg);
        background: color-mix(in srgb, var(--c) 16%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 45%, transparent);
        cursor: pointer;
      }
      .badge .codicon {
        color: var(--c);
        font-size: 12px;
      }
      .badge-name {
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .badge:hover {
        transform: translateY(-1px);
      }
      .badge.current,
      .badge.head {
        background: var(--c);
        color: var(--gitbough-bg);
        font-weight: 600;
        box-shadow: 0 1px 6px -1px color-mix(in srgb, var(--c) 60%, transparent);
      }
      .badge.current .codicon,
      .badge.head .codicon {
        color: inherit;
      }
      .badge.remote {
        background: transparent;
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 45%, transparent);
      }
      .badge.tag {
        border-radius: 4px;
        background: transparent;
        box-shadow: inset 0 0 0 1px var(--gitbough-border), inset 0 0 0 1px color-mix(in srgb, var(--gitbough-fg) 18%, transparent);
      }
      .badge.tag .codicon {
        color: var(--gitbough-muted);
      }
      .badge .synced {
        opacity: 0.8;
        margin-left: 1px;
      }

      /* Other columns */
      .col-author {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
      }
      .author-name {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .col-date,
      .col-hash {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        color: var(--gitbough-muted);
      }
      .row.selected .col-date,
      .row.selected .col-hash {
        color: var(--gitbough-fg);
        opacity: 0.8;
      }
      .col-hash {
        text-align: right;
      }
      .header .col-hash {
        text-align: right;
      }
      .more {
        position: absolute;
        left: 0;
        right: 0;
        height: var(--gitbough-row);
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        color: var(--gitbough-muted);
        font-size: 12px;
      }

      @container list (max-width: 720px) {
        .header,
        .row {
          grid-template-columns: var(--graph-w) minmax(0, 1fr) 116px 64px;
        }
        .col-author {
          display: none;
        }
      }
      @container list (max-width: 480px) {
        .header,
        .row {
          grid-template-columns: var(--graph-w) minmax(0, 1fr) 64px;
        }
        .col-date {
          display: none;
        }
      }
    `,
  ];
}

/** HEAD stays empty so the row's commit menu still applies through the ancestor merge. */
function badgeContext(
  badge: Badge,
  repo: string,
  hash: string,
): MenuContextRecord | Record<string, never> {
  if (badge.kind === 'head') return {};
  return menuContext({
    section: badge.kind === 'branch' ? 'branch' : badge.kind === 'remote' ? 'remoteBranch' : 'tag',
    repo,
    hash,
    refName: badge.name,
    ...(badge.kind === 'branch' && {
      current: badge.current,
      ...(badge.upstream !== undefined && { upstream: badge.upstream }),
    }),
  });
}

/** Wraps case-insensitive occurrences of `query` in <mark>. */
function highlight(text: string, query: string): TemplateResult | string {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: (string | TemplateResult)[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
    parts.push(text.slice(from, at), html`<mark>${text.slice(at, at + q.length)}</mark>`);
    from = at + q.length;
  }
  if (parts.length === 0) return text;
  parts.push(text.slice(from));
  return html`${parts}`;
}
