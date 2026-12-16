/**
 * The details pane for the selected commit: message, people, parents and
 * the changed files (as a list or a folder tree), each opening a native diff.
 */
import { css, html, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { styleMap } from 'lit/directives/style-map.js';
import {
  type CommitDetails,
  type FileChange,
  type FileStatus,
  UNCOMMITTED,
} from '../../shared/model.ts';
import { buildFileTree, type TreeNode } from '../lib/fileTree.ts';
import {
  formatAbsolute,
  formatFull,
  formatRelative,
  hashIndex,
  initials,
  plural,
  splitPath,
} from '../lib/format.ts';
import { persisted } from '../lib/host.ts';
import { type IconName, icon } from '../lib/icons.ts';
import { PALETTE_SIZE, tokens } from '../lib/styles.ts';

export interface CommitDetailsEvents {
  close: undefined;
  /** Jump to another commit (a parent). */
  navigate: { readonly hash: string };
  'open-diff': { readonly file: FileChange };
  'open-file': { readonly file: FileChange };
  copy: { readonly text: string; readonly label: string };
}

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-commit-details': CommitDetailsPane;
  }
}

export const FILE_STATUS: Record<FileStatus, { label: string; icon: IconName; className: string }> =
  {
    A: { label: 'Added', icon: 'diff-added', className: 'added' },
    M: { label: 'Modified', icon: 'diff-modified', className: 'modified' },
    D: { label: 'Deleted', icon: 'diff-removed', className: 'deleted' },
    R: { label: 'Renamed', icon: 'diff-renamed', className: 'renamed' },
    C: { label: 'Copied', icon: 'diff-added', className: 'renamed' },
    T: { label: 'Type changed', icon: 'diff-modified', className: 'modified' },
  };

@customElement('gitbough-commit-details')
export class CommitDetailsPane extends LitElement {
  @property({ attribute: false }) accessor details: CommitDetails | undefined;
  @property({ type: Boolean }) accessor loading = false;
  @property() accessor error = '';

  @state() private accessor mode: 'list' | 'tree' = persisted.get().fileView ?? 'tree';
  @state() private accessor collapsed: ReadonlySet<string> = new Set();

  override render(): TemplateResult {
    if (this.error) return html`<div class="state">${icon('warning')} ${this.error}</div>`;
    if (!this.details) return this.loading ? this.#renderSkeleton() : html``;

    const d = this.details;
    const uncommitted = d.hash === UNCOMMITTED;
    const [subject = '', ...rest] = d.message.split('\n');
    const body = rest.join('\n').trim();

    return html`
      <article class=${this.loading ? 'stale' : ''} aria-label="Commit details">
        <header>
          <div class="title-row">
            <h2 title=${subject}>${subject}</h2>
            <button class="icon" title="Close (Escape)" @click=${() => this.#emit('close', undefined)}>${icon('close')}</button>
          </div>
          ${uncommitted ? this.#renderWorkingTreeMeta() : this.#renderMeta(d)}
        </header>
        <div class="content ${body ? 'with-body' : ''}">
          ${body ? html`<section class="card body" aria-label="Message">${body}</section>` : nothing}
          ${this.#renderFiles(d)}
        </div>
      </article>
    `;
  }

  #renderMeta(d: CommitDetails): TemplateResult {
    const sameCommitter =
      d.committer.email === d.author.email && Math.abs(d.commitDate - d.authorDate) < 60;
    return html`
      <div class="meta">
        <span class="avatar large c${hashIndex(d.author.email, PALETTE_SIZE)}">${initials(d.author.name)}</span>
        <div class="people">
          <div class="who">
            <strong>${d.author.name}</strong>
            <a class="muted" href="mailto:${d.author.email}">${d.author.email}</a>
          </div>
          <div class="muted" title=${formatFull(d.authorDate)}>
            ${formatRelative(d.authorDate)} · ${formatAbsolute(d.authorDate)}${
              sameCommitter ? nothing : html` · committed by ${d.committer.name}`
            }
          </div>
        </div>
        <div class="chips">
          ${d.parents.length > 1 ? html`<span class="chip merge">${icon('git-merge', 'small')} Merge</span>` : nothing}
          <button class="chip hash mono" title="Copy full hash" @click=${() => this.#emit('copy', { text: d.hash, label: 'commit hash' })}>
            ${icon('git-commit', 'small')}${d.hash.slice(0, 7)}${icon('copy', 'small copy')}
          </button>
          ${d.parents.map(
            (
              parent,
              i,
            ) => html`<button class="chip mono parent" title="Go to ${i === 0 ? 'parent' : `parent ${i + 1}`} ${parent}"
              @click=${() => this.#emit('navigate', { hash: parent })}>${icon('arrow-down', 'small')}${parent.slice(0, 7)}</button>`,
          )}
        </div>
      </div>
    `;
  }

  #renderWorkingTreeMeta(): TemplateResult {
    return html`<div class="meta">
      <span class="avatar large working">${icon('edit')}</span>
      <div class="people">
        <div class="who"><strong>Working tree</strong></div>
        <div class="muted">Staged and unstaged changes compared to HEAD, plus untracked files</div>
      </div>
    </div>`;
  }

  #renderFiles(d: CommitDetails): TemplateResult {
    const added = d.files.reduce((sum, f) => sum + (f.additions ?? 0), 0);
    const removed = d.files.reduce((sum, f) => sum + (f.deletions ?? 0), 0);
    return html`
      <section class="card files" aria-label="Changed files">
        <div class="files-header">
          <span class="files-title">${plural(d.files.length, 'file')} changed</span>
          ${added ? html`<span class="plus">+${added.toLocaleString()}</span>` : nothing}
          ${removed ? html`<span class="minus">−${removed.toLocaleString()}</span>` : nothing}
          <span class="spacer"></span>
          <div class="toggle" role="radiogroup" aria-label="File view">
            ${this.#modeButton('tree', 'list-tree', 'View as tree')}
            ${this.#modeButton('list', 'list-flat', 'View as list')}
          </div>
        </div>
        ${
          d.files.length === 0
            ? html`<p class="muted empty">No file changes${d.parents.length > 1 ? ' against the first parent' : ''}.</p>`
            : html`<ul role="tree">
                ${this.mode === 'tree' ? this.#renderTree(buildFileTree(d.files), 0) : d.files.map((f) => this.#renderFile(f, 0, true))}
              </ul>`
        }
      </section>
    `;
  }

  #modeButton(mode: 'list' | 'tree', glyph: IconName, label: string): TemplateResult {
    return html`<button class="icon small ${this.mode === mode ? 'on' : ''}" role="radio" aria-checked=${this.mode === mode}
      title=${label} @click=${() => {
        this.mode = mode;
        persisted.update({ fileView: mode });
      }}>${icon(glyph, 'small')}</button>`;
  }

  #renderTree(nodes: readonly TreeNode[], depth: number): TemplateResult[] {
    return nodes.map((node) => {
      if (node.kind === 'file') return this.#renderFile(node.file, depth, false);
      const open = !this.collapsed.has(node.path);
      const toggle = (): void => {
        const next = new Set(this.collapsed);
        if (open) next.add(node.path);
        else next.delete(node.path);
        this.collapsed = next;
      };
      return html`<li
          class="folder"
          role="treeitem"
          aria-expanded=${open}
          tabindex="0"
          style=${styleMap({ '--depth': String(depth) })}
          @click=${toggle}
          @keydown=${(e: KeyboardEvent) => {
            if (
              e.key === 'Enter' ||
              e.key === ' ' ||
              (e.key === 'ArrowLeft' && open) ||
              (e.key === 'ArrowRight' && !open)
            ) {
              e.preventDefault();
              toggle();
            }
          }}
        >
          ${icon('chevron-right', `small twisty ${open ? 'expanded' : ''}`)}${icon(open ? 'folder-opened' : 'folder', 'small folder-icon')}
          <span class="folder-name">${node.name}</span>
        </li>
        ${open ? this.#renderTree(node.children, depth + 1) : nothing}`;
    });
  }

  #renderFile(file: FileChange, depth: number, showDir: boolean): TemplateResult {
    const status = FILE_STATUS[file.status];
    const { dir, name } = splitPath(file.path);
    const open = (): void => this.#emit('open-diff', { file });
    return html`
      <li
        class="file"
        role="treeitem"
        tabindex="0"
        style=${styleMap({ '--depth': String(depth) })}
        title="${status.label}: ${file.oldPath ? `${file.oldPath} → ` : ''}${file.path}\nClick to open the diff"
        @click=${open}
        @keydown=${(e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
          }
        }}
      >
        <span class="status ${status.className}">${icon(status.icon, 'small')}</span>
        <span class="file-name">${name}</span>
        <span class="dir muted">${file.oldPath && file.status === 'R' ? `← ${file.oldPath}` : showDir ? dir : ''}</span>
        ${statBar(file)}
        ${
          file.status === 'D'
            ? html`<span></span>`
            : html`<button class="icon open-file" title="Open file at this revision" @click=${(
                e: Event,
              ) => {
                e.stopPropagation();
                this.#emit('open-file', { file });
              }}>${icon('go-to-file', 'small')}</button>`
        }
      </li>
    `;
  }

  #renderSkeleton(): TemplateResult {
    return html`<div class="skeleton" aria-busy="true" aria-label="Loading commit">
      <div class="line w60 tall"></div>
      <div class="row"><div class="dot"></div><div class="line w35"></div></div>
      <div class="line w80"></div>
      <div class="line w70"></div>
      <div class="line w50"></div>
    </div>`;
  }

  #emit<K extends keyof CommitDetailsEvents>(type: K, detail: CommitDetailsEvents[K]): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  static override styles = [
    tokens,
    css`
      :host {
        display: block;
        overflow: auto;
        container: details / inline-size;
        background: var(--vscode-sideBar-background, var(--gitbough-bg));
      }
      article {
        padding: 16px 18px 20px;
        transition: opacity 120ms ease;
        animation: fade 160ms ease;
      }
      article.stale {
        opacity: 0.55;
      }
      .title-row {
        display: flex;
        align-items: flex-start;
        gap: 8px;
      }
      h2 {
        flex: 1;
        margin: 0 0 12px;
        font-size: 1.25em;
        font-weight: 600;
        line-height: 1.35;
        letter-spacing: -0.01em;
        overflow-wrap: anywhere;
      }
      .meta {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 10px 12px;
      }
      .avatar.large {
        width: 36px;
        height: 36px;
        font-size: 12.5px;
      }
      .avatar.working {
        --c: var(--gitbough-muted);
      }
      .people {
        flex: 1;
        min-width: 220px;
        display: grid;
        gap: 2px;
        line-height: 1.4;
      }
      .who a {
        margin-left: 6px;
        text-decoration: none;
      }
      .who a:hover {
        text-decoration: underline;
      }
      .chips {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }
      .chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 24px;
        padding: 0 8px;
        border-radius: 7px;
        border: 1px solid var(--gitbough-card-border);
        background: var(--gitbough-card);
        color: var(--gitbough-fg);
        font-size: 12px;
      }
      button.chip {
        cursor: pointer;
        transition: background-color 120ms ease;
      }
      button.chip:hover {
        background: var(--gitbough-card-hover);
      }
      .chip.parent {
        color: var(--gitbough-muted);
      }
      .chip.merge {
        color: var(--gitbough-muted);
      }
      .chip .copy {
        width: 0;
        opacity: 0;
        overflow: hidden;
        transition: width 140ms var(--gitbough-ease), opacity 140ms ease;
      }
      .chip.hash:hover .copy,
      .chip.hash:focus-visible .copy {
        width: 14px;
        opacity: 0.8;
      }

      .content {
        display: grid;
        gap: 12px;
        padding-top: 16px;
      }
      @container details (min-width: 760px) {
        .content.with-body {
          grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
          align-items: start;
        }
      }
      .card {
        border-radius: var(--gitbough-radius);
        border: 1px solid var(--gitbough-card-border);
        background: var(--gitbough-card);
      }
      .body {
        margin: 0;
        padding: 12px 14px;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        line-height: 1.6;
      }

      .files {
        padding: 6px;
      }
      .files-header {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 2px 4px 6px 8px;
      }
      .files-title {
        font-weight: 600;
      }
      .spacer {
        flex: 1;
      }
      .plus {
        color: var(--gitbough-added);
        font-variant-numeric: tabular-nums;
      }
      .minus {
        color: var(--gitbough-deleted);
        font-variant-numeric: tabular-nums;
      }
      .toggle {
        display: inline-flex;
        padding: 2px;
        border-radius: 7px;
        background: var(--gitbough-subtle);
      }
      .toggle button.icon.small {
        width: 24px;
        height: 22px;
        color: var(--gitbough-muted);
      }
      .toggle button.on {
        color: var(--gitbough-fg);
        background: var(--gitbough-bg);
        box-shadow: 0 0 0 1px var(--gitbough-card-border);
      }
      /* A one-line note in the files pane, not the full-page empty state. */
      .empty {
        margin: 4px 8px 8px;
        max-width: none;
        padding: 0;
        text-align: start;
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      li {
        display: grid;
        align-items: center;
        gap: 8px;
        height: 26px;
        padding: 0 4px 0 calc(8px + var(--depth, 0) * 16px);
        border-radius: 6px;
        cursor: pointer;
        outline: none;
      }
      li.file {
        grid-template-columns: 18px auto minmax(0, 1fr) auto 24px;
      }
      li.folder {
        grid-template-columns: 14px 16px minmax(0, 1fr);
        gap: 4px;
        color: var(--gitbough-fg);
      }
      li:hover {
        background: var(--gitbough-card-hover);
      }
      li:focus-visible {
        outline: 1px solid var(--gitbough-focus);
        outline-offset: -1px;
      }
      .twisty {
        opacity: 0.7;
        transition: transform 140ms var(--gitbough-ease);
      }
      .twisty.expanded {
        transform: rotate(90deg);
      }
      .folder-icon {
        color: var(--gitbough-muted);
      }
      .folder-name {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .status {
        display: grid;
        place-items: center;
      }
      .status.added { color: var(--gitbough-added); }
      .status.modified { color: var(--gitbough-modified); }
      .status.deleted { color: var(--gitbough-deleted); }
      .status.renamed { color: var(--gitbough-renamed); }
      .file-name {
        white-space: nowrap;
      }
      .dir {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        direction: rtl;
        text-align: left;
        font-size: 0.92em;
      }
      .stat {
        display: inline-flex;
        align-items: center;
        gap: 6px;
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
      li .open-file {
        width: 22px;
        height: 22px;
        opacity: 0;
        transition: opacity 120ms ease;
      }
      li:hover .open-file,
      li:focus-within .open-file {
        opacity: 1;
      }

      .state {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 16px 18px;
        color: var(--vscode-errorForeground);
      }
      .skeleton {
        padding: 18px;
        display: grid;
        gap: 12px;
      }
      .skeleton .row {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .dot {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: var(--gitbough-subtle);
      }
      .line {
        height: 10px;
        border-radius: 5px;
        background: linear-gradient(90deg, var(--gitbough-subtle) 0%, color-mix(in srgb, var(--gitbough-fg) 12%, transparent) 50%, var(--gitbough-subtle) 100%);
        background-size: 200% 100%;
        animation: shimmer 1.2s ease-in-out infinite;
      }
      .line.tall { height: 16px; }
      .w35 { width: 35%; }
      .w50 { width: 50%; }
      .w60 { width: 60%; }
      .w70 { width: 70%; }
      .w80 { width: 80%; }
      @keyframes shimmer {
        from { background-position: 100% 0; }
        to { background-position: -100% 0; }
      }
    `,
  ];
}

/** "+12 −3 ■■■□□" — a compact, GitHub-style change bar. */
export function statBar(file: { additions?: number; deletions?: number }): TemplateResult {
  if (file.additions === undefined || file.deletions === undefined) {
    return html`<span class="stat">binary</span>`;
  }
  const total = file.additions + file.deletions;
  const blocks = 5;
  const filled = Math.min(blocks, Math.ceil(total / 4) + (total > 0 ? 1 : 0));
  const add = total === 0 ? 0 : Math.round((file.additions / total) * filled);
  const del = total === 0 ? 0 : Math.min(blocks - add, filled - add);
  return html`<span class="stat">
    <span>${file.additions ? `+${file.additions}` : ''} ${file.deletions ? `−${file.deletions}` : ''}</span>
    <span class="blocks" aria-hidden="true">
      ${Array.from({ length: blocks }, (_, i) => html`<i class=${i < add ? 'add' : i < add + del ? 'del' : ''}></i>`)}
    </span>
  </span>`;
}
