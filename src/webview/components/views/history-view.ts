/**
 * The File History view: a timeline of every commit that touched a file,
 * following renames. It tracks the active editor unless pinned to a file.
 * "Show File History" opens the requested file first, then resumes tracking
 * when the editor moves on.
 */
import { css, html, nothing, type PropertyValues, svg, type TemplateResult } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import type { ActiveFile, FileHistory, FileHistoryEntry } from '../../../shared/model.ts';
import {
  formatAbsolute,
  formatFull,
  formatRelative,
  hashIndex,
  initials,
  plural,
  splitPath,
} from '../../lib/format.ts';
import { applyActiveEditor, applyHistoryFile, historyTarget } from '../../lib/historyFile.ts';
import { host, persisted } from '../../lib/host.ts';
import { icon } from '../../lib/icons.ts';
import { menuContext } from '../../lib/menuContext.ts';
import { groupByPeriod } from '../../lib/periods.ts';
import { PALETTE_SIZE, tokens } from '../../lib/styles.ts';
import { statBar } from '../commit-details.ts';
import type { SearchField } from '../search-field.ts';
import { RepoView } from './repo-view.ts';
import '../search-field.ts';

const PAGE = 100;
const ACTIVITY_BUCKETS = 40;

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-history-view': HistoryView;
  }
}

@customElement('gitbough-history-view')
export class HistoryView extends RepoView {
  /** A file chosen explicitly (picker or "Show File History" command). */
  @property({ attribute: false }) accessor file: ActiveFile | undefined;
  /** The file in the active editor. */
  @property({ attribute: false }) accessor activeFile: ActiveFile | undefined;

  @state() private accessor follow = persisted.get().followEditor ?? true;
  @state() private accessor history: FileHistory | undefined;
  @state() private accessor limit = PAGE;
  @state() private accessor loading = false;
  @state() private accessor error = '';
  @state() private accessor filterText = '';
  @state() private accessor selected: string | undefined;

  @query('gitbough-search-field') private accessor search: SearchField | null = null;

  #request = 0;
  #loadedPath: string | undefined;
  /** File a command asked to show, until the editor moves on. */
  #requested: ActiveFile | undefined;
  /** The next file change comes from the pin control or the picker, not a command. */
  #pinEcho = false;

  override focusSearch(): void {
    this.search?.focus();
  }

  /** The file this view shows: a command's file, else the editor, else the pin. */
  get #target(): ActiveFile | undefined {
    return historyTarget(
      this.repo,
      { follow: this.follow, ...(this.#requested && { requested: this.#requested }) },
      this.file,
      this.activeFile,
    );
  }

  protected override resetForRepo(): void {
    this.history = undefined;
    this.#loadedPath = undefined;
    this.#requested = undefined;
  }

  protected override willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    let selection = {
      follow: this.follow,
      ...(this.#requested && { requested: this.#requested }),
    };
    if (changed.has('file')) {
      selection = applyHistoryFile(
        selection,
        this.file,
        changed.get('file') as ActiveFile | undefined,
        this.activeFile,
        this.#pinEcho,
      );
      this.#pinEcho = false;
    }
    if (changed.has('activeFile')) {
      selection = applyActiveEditor(
        selection,
        this.activeFile,
        changed.get('activeFile') as ActiveFile | undefined,
      );
    }
    this.#requested = selection.requested;
    if (selection.follow !== this.follow) {
      this.follow = selection.follow;
      persisted.update({ followEditor: selection.follow });
    }
  }

  protected override updated(changed: PropertyValues): void {
    super.updated(changed);
    if (!this.active) return;
    const path = this.#target?.path;
    if (
      (changed.has('file') || changed.has('activeFile') || changed.has('follow')) &&
      path !== this.#loadedPath
    ) {
      this.limit = PAGE;
      this.selected = undefined;
      void this.load();
    }
  }

  protected override async load(): Promise<void> {
    const target = this.#target;
    this.#loadedPath = target?.path;
    if (!target) {
      this.history = undefined;
      return;
    }
    const request = ++this.#request;
    this.loading = true;
    try {
      const history = await host.request('file/history', {
        repo: this.repo,
        path: target.path,
        limit: this.limit,
      });
      if (request !== this.#request) return;
      this.history = history;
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
    const target = this.#target;
    const { dir, name } = splitPath(target?.path ?? '');
    return html`
      <div class="toolbar">
        <button class="pill-button file-pick" title="Choose a file" @click=${this.#pickFile}>
          ${icon('file', 'small')}
          ${target ? html`<span class="file-name">${name}</span>${dir ? html`<span class="muted dir">${dir}</span>` : nothing}` : html`<span>Choose a file…</span>`}
          ${icon('chevron-down', 'small dim')}
        </button>
        <button
          class="pill-button ${this.follow ? 'active' : ''}"
          role="switch"
          aria-checked=${this.follow}
          title=${this.follow ? 'Following the active editor — click to pin this file' : 'Pinned — click to follow the active editor'}
          @click=${this.#toggleFollow}
        >
          ${icon(this.follow ? 'eye' : 'pinned', 'small')} ${this.follow ? 'Following editor' : 'Pinned'}
        </button>
        <gitbough-search-field
          class="search"
          placeholder="Filter commits"
          shortcut
          .value=${this.filterText}
          @search-input=${(e: CustomEvent<{ query: string }>) => (this.filterText = e.detail.query)}
          @search-exit=${() => (this.filterText = '')}
        ></gitbough-search-field>
        <span class="spacer"></span>
        ${this.loading ? html`<span class="progress" aria-label="Loading"></span>` : nothing}
      </div>
      <div class="scroll">${this.#renderContent(target)}</div>
    `;
  }

  #renderContent(target: ActiveFile | undefined): TemplateResult {
    if (!target) {
      const elsewhere = (this.follow ? this.activeFile : this.file)?.repo !== undefined;
      return html`<div class="empty">
        <div class="empty-icon">${icon('history')}</div>
        <h3>${elsewhere ? 'That file is in another repository' : 'No file selected'}</h3>
        <p>${elsewhere ? 'Switch repositories in the header, or pick a file from this one.' : 'Open a file in the editor, or choose one to see how it evolved.'}</p>
        <button class="pill-button primary" @click=${this.#pickFile}>${icon('file', 'small')} Choose a file</button>
      </div>`;
    }
    if (this.error) return html`<div class="message error">${icon('warning')} ${this.error}</div>`;
    const history = this.history;
    if (!history) return this.#renderSkeleton();
    if (history.entries.length === 0) {
      return html`<div class="empty">
        <div class="empty-icon">${icon('file')}</div>
        <h3>No history yet</h3>
        <p>${target.path} isn’t tracked by Git, or has never been committed.</p>
      </div>`;
    }

    const text = this.filterText.trim().toLowerCase();
    const entries = text
      ? history.entries.filter(
          (e) =>
            e.subject.toLowerCase().includes(text) ||
            e.author.name.toLowerCase().includes(text) ||
            e.hash.startsWith(text),
        )
      : history.entries;

    return html`
      ${this.#renderSummary(history)}
      <div class="timeline">
        ${groupByPeriod(entries, (e) => e.authorDate).map(
          (group) => html`<section>
            <h3><span>${group.label}</span></h3>
            <ol>${group.items.map((entry) => this.#renderEntry(entry))}</ol>
          </section>`,
        )}
        ${entries.length === 0 ? html`<div class="message">${icon('search')} No commits match.</div>` : nothing}
        ${
          history.hasMore
            ? html`<div class="more">
                <button class="pill-button" ?disabled=${this.loading} @click=${() => {
                  this.limit += PAGE;
                  void this.load();
                }}>${icon(this.loading ? 'loading' : 'history', this.loading ? 'small spin' : 'small')} Load older commits</button>
              </div>`
            : html`<div class="origin">${icon('circle-small-filled', 'small')} Beginning of history</div>`
        }
      </div>
    `;
  }

  #renderSummary(history: FileHistory): TemplateResult {
    const entries = history.entries;
    const newest = entries[0];
    const oldest = entries.at(-1);
    const authors = new Map<string, { name: string; email: string; count: number }>();
    for (const e of entries) {
      const a = authors.get(e.author.email) ?? { ...e.author, count: 0 };
      a.count++;
      authors.set(e.author.email, a);
    }
    const top = [...authors.values()].sort((a, b) => b.count - a.count);
    const { dir, name } = splitPath(history.path);

    return html`<header class="summary">
      <div class="summary-main">
        <div class="eyebrow">File history</div>
        <h2 title=${history.path}>${name}</h2>
        ${dir ? html`<div class="muted path">${dir}</div>` : nothing}
        <div class="facts">
          <span><b>${entries.length.toLocaleString()}${history.hasMore ? '+' : ''}</b> ${entries.length === 1 ? 'commit' : 'commits'}</span>
          <span class="people">
            <span class="stack">
              ${top
                .slice(0, 5)
                .map(
                  (a) =>
                    html`<span class="avatar c${hashIndex(a.email, PALETTE_SIZE)}" title="${a.name} · ${plural(a.count, 'commit')}">${initials(a.name).slice(0, 1)}</span>`,
                )}
            </span>
            <b>${top.length.toLocaleString()}${history.hasMore ? '+' : ''}</b> ${top.length === 1 ? 'contributor' : 'contributors'}
          </span>
          ${newest ? html`<span title=${formatFull(newest.authorDate)}>Last changed <b>${formatRelative(newest.authorDate)}</b></span>` : nothing}
          ${oldest && !history.hasMore ? html`<span title=${formatFull(oldest.authorDate)}>Created <b>${formatAbsolute(oldest.authorDate)}</b></span>` : nothing}
        </div>
      </div>
      ${this.#renderActivity(entries)}
    </header>`;
  }

  /** Commit activity over the file's lifetime, as a small bar chart. */
  #renderActivity(entries: readonly FileHistoryEntry[]): TemplateResult | typeof nothing {
    const first = entries.at(-1)?.authorDate;
    const last = Date.now() / 1000;
    if (first === undefined || entries.length < 2) return nothing;
    const span = Math.max(last - first, 86400);
    const buckets = new Array<number>(ACTIVITY_BUCKETS).fill(0);
    for (const e of entries) {
      const i = Math.min(
        ACTIVITY_BUCKETS - 1,
        Math.floor(((e.authorDate - first) / span) * ACTIVITY_BUCKETS),
      );
      buckets[i] = (buckets[i] ?? 0) + 1;
    }
    const max = Math.max(...buckets);
    const w = 6;
    const gap = 2;
    const h = 44;
    return html`<figure class="activity" aria-label="Commit activity over time">
      <svg width=${ACTIVITY_BUCKETS * (w + gap)} height=${h} role="img">
        ${buckets.map((n, i) => {
          const bh = n === 0 ? 2 : Math.max(4, (n / max) * h);
          return svg`<rect class=${n === 0 ? 'none' : ''} x=${i * (w + gap)} y=${h - bh} width=${w} height=${bh} rx="1.5"><title>${plural(n, 'commit')}</title></rect>`;
        })}
      </svg>
      <figcaption><span>${formatAbsolute(first).split(',')[0]}</span><span>now</span></figcaption>
    </figure>`;
  }

  #renderEntry(entry: FileHistoryEntry): TemplateResult {
    const color = hashIndex(entry.author.email, PALETTE_SIZE);
    const selected = entry.hash === this.selected;
    const note =
      entry.status === 'A'
        ? html`<span class="note added">${icon('diff-added', 'small')} Created as ${entry.path}</span>`
        : entry.status === 'R'
          ? html`<span class="note renamed">${icon('diff-renamed', 'small')} Renamed from ${entry.oldPath}</span>`
          : nothing;
    return html`<li class="entry c${color} ${selected ? 'selected' : ''}">
      <span class="dot" aria-hidden="true"></span>
      <div
        class="entry-card"
        tabindex="0"
        title="Click to see this change"
        data-vscode-context=${JSON.stringify(
          menuContext({
            section: 'commit',
            repo: this.repo,
            hash: entry.hash,
            subject: entry.subject,
          }),
        )}
        @click=${() => this.#openDiff(entry)}
        @keydown=${(e: KeyboardEvent) => {
          if (e.key === 'Enter') this.#openDiff(entry);
        }}
      >
        <div class="entry-top">
          <span class="subject">${entry.subject}</span>
          ${statBar(entry)}
        </div>
        <div class="entry-meta">
          <span class="avatar small c${color}">${initials(entry.author.name)}</span>
          <span>${entry.author.name}</span>
          <span class="muted" title=${formatFull(entry.authorDate)}>· ${this.settings.dateFormat === 'absolute' ? formatAbsolute(entry.authorDate) : formatRelative(entry.authorDate)}</span>
          ${note}
          <span class="spacer"></span>
          <span class="mono muted">${entry.hash.slice(0, 7)}</span>
          <span class="entry-actions">
            <button class="icon small" title="Open file at this revision" @click=${(e: Event) => {
              e.stopPropagation();
              host.notify('file/open', { repo: this.repo, hash: entry.hash, path: entry.path });
            }}>${icon('go-to-file', 'small')}</button>
            <button class="icon small" title="Show in graph" @click=${(e: Event) => {
              e.stopPropagation();
              this.dispatchEvent(
                new CustomEvent('show-commit', {
                  detail: { hash: entry.hash },
                  bubbles: true,
                  composed: true,
                }),
              );
            }}>${icon('target', 'small')}</button>
          </span>
        </div>
      </div>
    </li>`;
  }

  #renderSkeleton(): TemplateResult {
    return html`<div class="summary skeleton"></div>
      <div class="timeline">${Array.from({ length: 5 }, () => html`<div class="entry-card skeleton"></div>`)}</div>`;
  }

  // ── Actions ───────────────────────────────────────────────────────────

  #openDiff(entry: FileHistoryEntry): void {
    this.selected = entry.hash;
    // An empty base ref makes the host show an empty left side (file created here).
    const baseRef = entry.parents[0] ?? '';
    host.notify('file/diff', {
      repo: this.repo,
      hash: entry.hash,
      baseRef,
      file: {
        status: entry.status === 'A' || !baseRef ? 'A' : entry.status,
        path: entry.path,
        ...(entry.oldPath !== undefined && { oldPath: entry.oldPath }),
      },
    });
  }

  #pickFile = async (): Promise<void> => {
    const path = await host.request('file/pick', { repo: this.repo });
    if (path === null) return;
    this.#pinEcho = true;
    this.follow = false;
    persisted.update({ followEditor: false });
    this.dispatchEvent(
      new CustomEvent('file-change', {
        detail: { file: { repo: this.repo, path } },
        bubbles: true,
        composed: true,
      }),
    );
  };

  #toggleFollow = (): void => {
    if (this.follow) {
      // Pin whatever is showing now. The echo must not be read as a command.
      const target = this.#target;
      this.#requested = undefined;
      if (target && (target.repo !== this.file?.repo || target.path !== this.file.path)) {
        this.#pinEcho = true;
        this.dispatchEvent(
          new CustomEvent('file-change', {
            detail: { file: target },
            bubbles: true,
            composed: true,
          }),
        );
      }
      this.follow = false;
    } else {
      this.#requested = undefined;
      this.follow = true;
    }
    persisted.update({ followEditor: this.follow });
  };

  static override styles = [
    tokens,
    css`
      :host {
        display: flex;
        flex-direction: column;
        min-height: 0;
      }
      .file-pick {
        max-width: 420px;
        min-width: 0;
      }
      .file-pick .file-name {
        font-weight: 600;
      }
      .file-pick .dir {
        overflow: hidden;
        text-overflow: ellipsis;
        direction: rtl;
        font-size: 0.92em;
      }
      .search {
        flex: 0 1 260px;
      }
      .spacer {
        flex: 1;
      }
      .scroll {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding: 4px 16px 28px;
      }

      /* Summary */
      .summary {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-end;
        justify-content: space-between;
        gap: 16px 32px;
        padding: 18px 20px;
        margin-bottom: 18px;
        border-radius: 12px;
        border: 1px solid var(--gitbough-card-border);
        background:
          radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--gitbough-accent) 12%, transparent) 0%, transparent 60%),
          var(--gitbough-card);
        box-shadow: var(--gitbough-shadow);
        animation: rise 240ms var(--gitbough-ease);
      }
      .summary-main {
        min-width: 0;
        flex: 1 1 320px;
      }
      .eyebrow {
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--gitbough-accent);
      }
      .summary h2 {
        margin: 4px 0 2px;
        font-size: 1.6em;
        font-weight: 650;
        letter-spacing: -0.015em;
        overflow-wrap: anywhere;
      }
      .path {
        font-family: var(--gitbough-mono);
        font-size: 0.92em;
      }
      .facts {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 18px;
        margin-top: 12px;
        color: var(--gitbough-muted);
      }
      .facts b {
        color: var(--gitbough-fg);
        font-weight: 600;
      }
      .people {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .stack {
        display: inline-flex;
      }
      .stack .avatar {
        width: 24px;
        height: 24px;
        font-size: 9px;
        margin-left: -6px;
        box-shadow: 0 0 0 2px var(--gitbough-card), inset 0 0 0 1px color-mix(in srgb, var(--c) 35%, transparent);
        background: color-mix(in srgb, var(--c) 30%, var(--gitbough-card));
      }
      .stack .avatar:first-child {
        margin-left: 0;
      }
      .activity {
        margin: 0;
        display: grid;
        gap: 4px;
      }
      .activity rect {
        fill: var(--gitbough-accent);
        opacity: 0.85;
      }
      .activity rect.none {
        fill: color-mix(in srgb, var(--gitbough-fg) 14%, transparent);
        opacity: 1;
      }
      .activity figcaption {
        display: flex;
        justify-content: space-between;
        font-size: 10.5px;
        color: var(--gitbough-muted);
      }

      /* Timeline */
      .timeline {
        position: relative;
        padding-left: 4px;
      }
      section {
        position: relative;
        animation: rise 260ms var(--gitbough-ease) both;
      }
      /* One continuous rail per period, running behind its header chip. */
      section::before {
        content: '';
        position: absolute;
        left: 8px;
        top: 0;
        bottom: 0;
        width: 2px;
        background: color-mix(in srgb, var(--gitbough-fg) 12%, transparent);
      }
      h3 {
        position: sticky;
        top: -4px;
        z-index: 2;
        margin: 0;
        padding: 10px 0 8px 28px;
        font-size: 12px;
        font-weight: 600;
        color: var(--gitbough-muted);
        pointer-events: none;
      }
      h3 span {
        background: color-mix(in srgb, var(--gitbough-fg) 7%, var(--gitbough-bg));
      }
      h3 span {
        position: relative;
        padding: 2px 8px;
        border-radius: 6px;
        background: var(--gitbough-subtle);
      }
      ol {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      .entry {
        position: relative;
        padding: 0 0 8px 28px;
      }
      .dot {
        position: absolute;
        left: 3px;
        top: 15px;
        width: 12px;
        height: 12px;
        border-radius: 50%;
        background: var(--c);
        box-shadow: 0 0 0 3px var(--gitbough-bg), 0 0 0 6px color-mix(in srgb, var(--c) 18%, transparent);
        transition: transform 160ms var(--gitbough-ease);
      }
      .entry:hover .dot,
      .entry.selected .dot {
        transform: scale(1.2);
      }
      .entry-card {
        display: grid;
        gap: 6px;
        padding: 10px 12px;
        border-radius: 10px;
        border: 1px solid var(--gitbough-card-border);
        background: var(--gitbough-card);
        cursor: pointer;
        outline: none;
        transition: transform 160ms var(--gitbough-ease), box-shadow 160ms var(--gitbough-ease), border-color 160ms ease, background-color 160ms ease;
      }
      .entry-card:hover,
      .entry-card:focus-visible {
        transform: translateX(2px);
        background: var(--gitbough-card-hover);
        border-color: color-mix(in srgb, var(--c) 40%, var(--gitbough-card-border));
        box-shadow: var(--gitbough-shadow);
      }
      .entry-card:focus-visible {
        outline: 1px solid var(--gitbough-focus);
      }
      .entry.selected .entry-card {
        border-color: color-mix(in srgb, var(--gitbough-accent) 60%, transparent);
        background: color-mix(in srgb, var(--gitbough-accent) 10%, var(--gitbough-card));
      }
      .entry-top {
        display: flex;
        align-items: baseline;
        gap: 12px;
      }
      .subject {
        flex: 1;
        min-width: 0;
        font-weight: 550;
        overflow-wrap: anywhere;
      }
      .entry-meta {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        font-size: 12px;
      }
      .avatar.small {
        width: 18px;
        height: 18px;
        font-size: 8px;
      }
      .note {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 0 6px;
        height: 18px;
        border-radius: 5px;
        font-size: 11px;
        background: var(--gitbough-subtle);
      }
      .note.added {
        color: var(--gitbough-added);
      }
      .note.renamed {
        color: var(--gitbough-renamed);
      }
      .entry-actions {
        display: inline-flex;
        gap: 2px;
        opacity: 0;
        transition: opacity 120ms ease;
      }
      .entry-card:hover .entry-actions,
      .entry-card:focus-within .entry-actions {
        opacity: 1;
      }
      .entry-actions .icon.small {
        width: 22px;
        height: 22px;
      }
      .stat {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex: none;
        font-size: 11px;
        font-variant-numeric: tabular-nums;
        color: var(--gitbough-muted);
      }
      .blocks {
        display: inline-flex;
        gap: 1.5px;
      }
      .blocks i {
        width: 6px;
        height: 6px;
        border-radius: 1.5px;
        background: color-mix(in srgb, var(--gitbough-fg) 12%, transparent);
      }
      .blocks i.add { background: var(--gitbough-added); }
      .blocks i.del { background: var(--gitbough-deleted); }
      .more,
      .origin {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 0 0 22px;
        color: var(--gitbough-muted);
        font-size: 12px;
      }

      /* Sits in the scrolling timeline, so it is not vertically centered. */
      .empty {
        margin: 12vh auto 0;
        max-width: 380px;
      }
      .message {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 16px 4px;
        color: var(--gitbough-muted);
      }
      .message.error {
        color: var(--vscode-errorForeground);
      }
      .skeleton {
        min-height: 64px;
        margin: 0 0 10px 28px;
        border: 1px solid var(--gitbough-card-border);
        background: linear-gradient(90deg, var(--gitbough-card) 0%, var(--gitbough-card-hover) 50%, var(--gitbough-card) 100%);
        background-size: 200% 100%;
        animation: shimmer 1.4s ease-in-out infinite;
        box-shadow: none;
      }
      .summary.skeleton {
        min-height: 130px;
        margin-left: 0;
      }
      @keyframes shimmer {
        from { background-position: 100% 0; }
        to { background-position: -100% 0; }
      }
    `,
  ];
}
