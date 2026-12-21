/**
 * The Activity Bar view: one compact row of buttons that open GitBough, and
 * below it, per repository, a commit message box and the working tree's
 * changes, staged and unstaged, with buttons to move files between them.
 * Clicking a file opens its diff.
 */
import { css, html, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import type {
  OperationAction,
  RepoChanges,
  ViewId,
  WorkingChange,
  WorkingStatus,
} from '../../shared/model.ts';
import type { ChangeArea } from '../../shared/protocol.ts';
import { splitPath } from '../lib/format.ts';
import { type IconName, icon } from '../lib/icons.ts';
import { sidebar, sidebarState } from '../lib/sidebarHost.ts';
import { tokens } from '../lib/styles.ts';
import type { OperationBannerEvents } from './operation-banner.ts';
import './operation-banner.ts';

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-sidebar': SidebarView;
  }
}

const LAUNCHERS: readonly { view: ViewId; label: string; title: string; icon: IconName }[] = [
  { view: 'graph', label: 'Graph', title: 'Show GitBough', icon: 'git-commit' },
  { view: 'branches', label: 'Branches', title: 'Show Branches', icon: 'git-branch' },
  { view: 'history', label: 'History', title: 'Show File History', icon: 'history' },
];

/** Letters as in Source Control, where untracked is `U` and a conflict `!`. */
const STATUS: Record<WorkingStatus, { label: string; letter: string; className: string }> = {
  A: { label: 'Added', letter: 'A', className: 'added' },
  M: { label: 'Modified', letter: 'M', className: 'modified' },
  D: { label: 'Deleted', letter: 'D', className: 'deleted' },
  R: { label: 'Renamed', letter: 'R', className: 'renamed' },
  C: { label: 'Copied', letter: 'C', className: 'renamed' },
  T: { label: 'Type changed', letter: 'T', className: 'modified' },
  U: { label: 'Conflict', letter: '!', className: 'conflict' },
  '?': { label: 'Untracked', letter: 'U', className: 'added' },
};

const AREAS: Record<
  ChangeArea,
  { title: string; action: string; allAction: string; icon: IconName }
> = {
  staged: { title: 'Staged Changes', action: 'Unstage', allAction: 'Unstage All', icon: 'remove' },
  unstaged: { title: 'Changes', action: 'Stage', allAction: 'Stage All', icon: 'add' },
};

@customElement('gitbough-sidebar')
export class SidebarView extends LitElement {
  /** `undefined` until the host sends the first status. */
  @state() private accessor repos: readonly RepoChanges[] | undefined;
  @state() private accessor collapsed = new Set(sidebarState.get().collapsed ?? []);
  /** Commit messages being written, by repository root. Kept across reloads. */
  @state() private accessor drafts: Readonly<Record<string, string>> =
    sidebarState.get().drafts ?? {};
  /** Repositories with a commit in flight. */
  @state() private accessor committing: ReadonlySet<string> = new Set();
  /** Repositories with a banner action in flight. */
  @state() private accessor operating: ReadonlySet<string> = new Set();

  override connectedCallback(): void {
    super.connectedCallback();
    sidebar.on('changes/update', ({ repos }) => {
      this.repos = repos;
    });
    sidebar.notify('ready');
  }

  override render(): TemplateResult {
    return html`
      <nav class="launch" aria-label="Open GitBough">
        ${LAUNCHERS.map(
          (l) => html`
            <button
              class="launch-button"
              title=${l.title}
              aria-label=${l.title}
              @click=${() => sidebar.notify('view/open', { view: l.view })}
            >
              ${icon(l.icon, 'small')}<span class="label">${l.label}</span>
            </button>
          `,
        )}
      </nav>
      <div class="changes">${this.#renderChanges()}</div>
    `;
  }

  #renderChanges(): TemplateResult | typeof nothing {
    const repos = this.repos;
    if (!repos) return nothing;
    if (repos.length === 0) {
      return html`<p class="note muted">No Git repository is open in this workspace.</p>`;
    }
    const multiple = repos.length > 1;
    return html`${repos.map((r) => this.#renderRepo(r, multiple))}`;
  }

  #renderRepo(changes: RepoChanges, showName: boolean): TemplateResult {
    const clean = changes.staged.length === 0 && changes.unstaged.length === 0;
    return html`
      <section class="repo">
        ${
          showName
            ? html`<h2 class="repo-name" title=${changes.repo.root}>
              ${icon('repo', 'small')}<span>${changes.repo.name}</span>
            </h2>`
            : nothing
        }
        <gitbough-operation-banner
          .operation=${changes.operation}
          ?busy=${this.operating.has(changes.repo.root)}
          @operation-action=${(e: CustomEvent<OperationBannerEvents['operation-action']>) =>
            void this.#operate(changes.repo.root, e.detail.action)}
        ></gitbough-operation-banner>
        ${this.#renderCommitBox(changes)}
        ${
          clean
            ? html`<p class="note muted">No changes. The working tree is clean.</p>`
            : html`
              ${changes.staged.length ? this.#renderArea(changes, 'staged') : nothing}
              ${this.#renderArea(changes, 'unstaged')}
            `
        }
      </section>
    `;
  }

  #renderArea(changes: RepoChanges, area: ChangeArea): TemplateResult {
    const items = changes[area];
    const meta = AREAS[area];
    const key = `${changes.repo.root}\n${area}`;
    const open = !this.collapsed.has(key);
    const repo = changes.repo.root;
    return html`
      <div class="area">
        <div
          class="area-header"
          role="button"
          tabindex="0"
          aria-expanded=${open}
          @click=${() => this.#toggle(key)}
          @keydown=${(e: KeyboardEvent) => this.#activate(e, () => this.#toggle(key))}
        >
          <span class="twisty ${open ? 'expanded' : ''}">${icon('chevron-right', 'small')}</span>
          <span class="area-title">${meta.title}</span>
          <span class="actions">
            ${
              items.length
                ? html`<button
                  class="icon"
                  title=${meta.allAction}
                  aria-label=${meta.allAction}
                  @click=${(e: Event) => {
                    e.stopPropagation();
                    this.#move(repo, area, []);
                  }}
                >
                  ${icon(meta.icon, 'small')}
                </button>`
                : nothing
            }
          </span>
          <span class="count">${items.length}</span>
        </div>
        ${
          open
            ? html`<ul role="list">
              ${items.map((c) => this.#renderChange(repo, area, c))}
            </ul>`
            : nothing
        }
      </div>
    `;
  }

  #renderChange(repo: string, area: ChangeArea, change: WorkingChange): TemplateResult {
    const status = STATUS[change.status];
    const meta = AREAS[area];
    const { dir, name } = splitPath(change.path);
    const openDiff = (): void => sidebar.notify('change/diff', { repo, area, change });
    const from = change.oldPath ? `${change.oldPath} → ` : '';
    return html`
      <li
        class="change"
        tabindex="0"
        title="${from}${change.path} • ${status.label}"
        @click=${openDiff}
        @keydown=${(e: KeyboardEvent) => this.#activate(e, openDiff)}
      >
        <span class="name ${change.status === 'D' ? 'gone' : ''}">${name}</span>
        <span class="dir muted">${dir}</span>
        <span class="actions">
          ${
            change.status === 'D'
              ? nothing
              : html`<button
                class="icon"
                title="Open File"
                aria-label="Open ${name}"
                @click=${(e: Event) => {
                  e.stopPropagation();
                  sidebar.notify('change/open', { repo, path: change.path });
                }}
              >
                ${icon('go-to-file', 'small')}
              </button>`
          }
          <button
            class="icon"
            title="${meta.action} Changes"
            aria-label="${meta.action} ${name}"
            @click=${(e: Event) => {
              e.stopPropagation();
              this.#move(repo, area, [change]);
            }}
          >
            ${icon(meta.icon, 'small')}
          </button>
        </span>
        <span class="status ${status.className}" aria-label=${status.label}>${status.letter}</span>
      </li>
    `;
  }

  #renderCommitBox(changes: RepoChanges): TemplateResult {
    const repo = changes.repo.root;
    const draft = this.drafts[repo] ?? '';
    const busy = this.committing.has(repo);
    const staged = changes.staged.length;
    const blocked = !staged
      ? 'Stage changes to commit them'
      : !draft.trim()
        ? 'Write a commit message first'
        : undefined;
    const shortcut = navigator.platform.startsWith('Mac') ? '⌘Enter' : 'Ctrl+Enter';
    return html`
      <div class="commit">
        <textarea
          rows="1"
          placeholder="Message (${shortcut} to commit)"
          aria-label="Commit message for ${changes.repo.name}"
          .value=${draft}
          ?disabled=${busy}
          @input=${(e: Event) => this.#setDraft(repo, (e.target as HTMLTextAreaElement).value)}
          @keydown=${(e: KeyboardEvent) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (!blocked) void this.#commit(repo);
            }
          }}
        ></textarea>
        <button
          class="commit-button"
          title=${blocked ?? `Commit ${staged} staged ${staged === 1 ? 'file' : 'files'}`}
          ?disabled=${busy || blocked !== undefined}
          @click=${() => void this.#commit(repo)}
        >
          ${icon(busy ? 'loading' : 'check', busy ? 'small spin' : 'small')}
          <span>${busy ? 'Committing…' : 'Commit'}</span>
        </button>
      </div>
    `;
  }

  async #commit(repo: string): Promise<void> {
    const message = this.drafts[repo]?.trim();
    if (!message || this.committing.has(repo)) return;
    this.committing = new Set([...this.committing, repo]);
    try {
      await sidebar.request('changes/commit', { repo, message });
      this.#setDraft(repo, '');
    } catch {
      // The host has shown why; the message stays for another try.
    } finally {
      const next = new Set(this.committing);
      next.delete(repo);
      this.committing = next;
    }
  }

  async #operate(repo: string, action: OperationAction): Promise<void> {
    this.operating = new Set([...this.operating, repo]);
    try {
      await sidebar.request('operation/run', { repo, action });
    } catch {
      // The host has shown why.
    } finally {
      const next = new Set(this.operating);
      next.delete(repo);
      this.operating = next;
    }
  }

  #setDraft(repo: string, text: string): void {
    const { [repo]: _old, ...rest } = this.drafts;
    this.drafts = text ? { ...rest, [repo]: text } : rest;
    sidebarState.update({ drafts: this.drafts });
  }

  /** Stages unstaged changes or unstages staged ones; an empty list means all of them. */
  #move(repo: string, area: ChangeArea, changes: readonly WorkingChange[]): void {
    sidebar.notify(area === 'staged' ? 'changes/unstage' : 'changes/stage', { repo, changes });
  }

  #toggle(key: string): void {
    const next = new Set(this.collapsed);
    if (!next.delete(key)) next.add(key);
    this.collapsed = next;
    sidebarState.update({ collapsed: [...next] });
  }

  #activate(event: KeyboardEvent, run: () => void): void {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    run();
  }

  static override styles = [
    tokens,
    css`
      :host {
        --gitbough-bg: var(--vscode-sideBar-background, var(--vscode-editor-background));
        display: flex;
        flex-direction: column;
        height: 100vh;
        container-type: inline-size;
      }

      .launch {
        display: flex;
        gap: 4px;
        padding: 8px 12px 8px 20px;
      }
      .launch-button {
        flex: 1 1 0;
        min-width: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        height: 24px;
        padding: 0 6px;
        border: 1px solid var(--vscode-button-border, transparent);
        border-radius: 4px;
        background: var(--vscode-button-secondaryBackground, var(--gitbough-card));
        color: var(--vscode-button-secondaryForeground, var(--gitbough-fg));
        font: inherit;
        font-size: 12px;
        cursor: pointer;
      }
      .launch-button:hover {
        background: var(--vscode-button-secondaryHoverBackground, var(--gitbough-card-hover));
      }
      .launch-button .label {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      /* Too narrow for words: icons only, the tooltip still names each one. */
      @container (max-width: 230px) {
        .launch-button .label { display: none; }
      }

      .changes {
        flex: 1;
        overflow-y: auto;
        padding-bottom: 8px;
      }
      .note {
        margin: 6px 20px;
        line-height: 1.5;
      }

      gitbough-operation-banner {
        --gitbough-bg: var(--vscode-sideBar-background, var(--vscode-editor-background));
        margin-bottom: 6px;
      }
      .commit {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 4px 12px 8px 20px;
      }
      textarea {
        field-sizing: content;
        min-height: 26px;
        max-height: 160px;
        resize: none;
        padding: 4px 6px;
        border: 1px solid var(--vscode-input-border, transparent);
        border-radius: 2px;
        background: var(--vscode-input-background);
        color: var(--vscode-input-foreground);
        font: inherit;
        line-height: 1.4;
      }
      textarea::placeholder { color: var(--vscode-input-placeholderForeground); }
      textarea:focus { outline: 1px solid var(--gitbough-focus); outline-offset: -1px; }
      .commit-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 26px;
        border: 1px solid var(--vscode-button-border, transparent);
        border-radius: 2px;
        background: var(--vscode-button-background);
        color: var(--vscode-button-foreground);
        font: inherit;
        cursor: pointer;
      }
      .commit-button:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
      .commit-button:disabled { opacity: 0.5; cursor: default; }

      .repo-name {
        display: flex;
        align-items: center;
        gap: 6px;
        margin: 6px 0 0;
        padding: 0 12px 0 8px;
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--gitbough-muted);
      }

      .area-header,
      li.change {
        display: grid;
        align-items: center;
        height: 22px;
        padding-right: 12px;
        cursor: pointer;
        outline: none;
      }
      .area-header {
        grid-template-columns: 16px minmax(0, 1fr) auto auto;
        gap: 2px;
        padding-left: 4px;
        font-size: 11px;
        font-weight: 600;
      }
      .twisty {
        display: grid;
        place-items: center;
        transition: transform 140ms var(--gitbough-ease);
      }
      .twisty.expanded { transform: rotate(90deg); }
      .area-title {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .count {
        min-width: 18px;
        padding: 0 5px;
        margin-left: 4px;
        border-radius: 9px;
        line-height: 16px;
        text-align: center;
        font-size: 11px;
        font-weight: 400;
        background: var(--vscode-badge-background);
        color: var(--vscode-badge-foreground);
      }

      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      li.change {
        grid-template-columns: auto minmax(0, 1fr) auto 14px;
        gap: 6px;
        padding-left: 24px;
      }
      .area-header:hover,
      li.change:hover {
        background: var(--vscode-list-hoverBackground);
      }
      .area-header:focus-visible,
      li.change:focus-visible {
        outline: 1px solid var(--gitbough-focus);
        outline-offset: -1px;
      }

      .name { white-space: nowrap; }
      .name.gone { text-decoration: line-through; opacity: 0.8; }
      .dir {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        direction: rtl;
        text-align: left;
        font-size: 0.92em;
      }

      .actions {
        display: inline-flex;
        visibility: hidden;
      }
      .area-header:hover .actions,
      .area-header:focus-within .actions,
      li.change:hover .actions,
      li.change:focus-within .actions {
        visibility: visible;
      }
      .actions button.icon {
        width: 20px;
        height: 20px;
        border-radius: 4px;
      }

      .status {
        font-size: 11px;
        font-weight: 600;
        text-align: center;
      }
      .status.added { color: var(--gitbough-added); }
      .status.modified { color: var(--gitbough-modified); }
      .status.deleted { color: var(--gitbough-deleted); }
      .status.renamed { color: var(--gitbough-renamed); }
      .status.conflict {
        color: var(--vscode-gitDecoration-conflictingResourceForeground, #e4676b);
      }
    `,
  ];
}
