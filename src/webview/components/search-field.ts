import { css, html, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { icon } from '../lib/icons.ts';
import { tokens } from '../lib/styles.ts';

export interface SearchFieldEvents {
  'search-input': { readonly query: string };
  /** Move between matches: +1 next, -1 previous. */
  'search-step': { readonly direction: 1 | -1 };
  'search-exit': undefined;
}

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-search-field': SearchField;
  }
}

/** A compact search box with an optional "3 of 12" counter and match navigation. */
@customElement('gitbough-search-field')
export class SearchField extends LitElement {
  @property() accessor value = '';
  @property() accessor placeholder = 'Search';
  /** Text shown at the end of the field when there is a query, e.g. "3 of 12". */
  @property() accessor status = '';
  @property({ type: Boolean }) accessor empty = false;
  /** Show previous/next buttons. */
  @property({ type: Boolean }) accessor navigable = false;
  /** Show the ⌘F hint when empty. */
  @property({ type: Boolean }) accessor shortcut = false;

  @query('input') private accessor input!: HTMLInputElement;

  override focus(): void {
    this.input.focus();
    this.input.select();
  }

  override render(): TemplateResult {
    const hasQuery = this.value.trim().length > 0;
    return html`
      <div class="field" role="search">
        ${icon('search', 'small lead')}
        <input
          type="search"
          spellcheck="false"
          aria-label=${this.placeholder}
          placeholder=${this.placeholder}
          .value=${this.value}
          @input=${(e: Event) => this.#emit('search-input', { query: (e.target as HTMLInputElement).value })}
          @keydown=${this.#onKey}
        />
        ${
          hasQuery
            ? html`${this.status ? html`<span class="status ${this.empty ? 'none' : ''}" aria-live="polite">${this.status}</span>` : nothing}
              ${
                this.navigable
                  ? html`<button class="icon small" title="Previous match (Shift+Enter)" ?disabled=${this.empty}
                        @click=${() => this.#emit('search-step', { direction: -1 })}>${icon('arrow-up', 'small')}</button>
                      <button class="icon small" title="Next match (Enter)" ?disabled=${this.empty}
                        @click=${() => this.#emit('search-step', { direction: 1 })}>${icon('arrow-down', 'small')}</button>`
                  : nothing
              }
              <button class="icon small" title="Clear (Escape)" @click=${() => this.#emit('search-exit', undefined)}>
                ${icon('close', 'small')}
              </button>`
            : this.shortcut
              ? html`<kbd>${navigator.userAgent.includes('Mac') ? '⌘F' : 'Ctrl+F'}</kbd>`
              : nothing
        }
      </div>
    `;
  }

  #onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      this.#emit('search-step', { direction: event.shiftKey ? -1 : 1 });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.#emit('search-exit', undefined);
    }
  };

  #emit<K extends keyof SearchFieldEvents>(type: K, detail: SearchFieldEvents[K]): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  static override styles = [
    tokens,
    css`
      :host {
        display: block;
        min-width: 160px;
      }
      .field {
        display: flex;
        align-items: center;
        gap: 2px;
        height: 28px;
        padding: 0 3px 0 9px;
        border-radius: 8px;
        border: 1px solid var(--vscode-input-border, var(--gitbough-card-border));
        background: var(--vscode-input-background);
        color: var(--vscode-input-foreground);
        transition: border-color 120ms ease, box-shadow 120ms ease;
      }
      .field:focus-within {
        border-color: var(--gitbough-accent);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--gitbough-accent) 18%, transparent);
      }
      .lead {
        opacity: 0.65;
        margin-right: 5px;
      }
      input {
        flex: 1;
        min-width: 0;
        border: none;
        outline: none;
        background: transparent;
        color: inherit;
        font: inherit;
      }
      input:focus-visible {
        outline: none;
      }
      input::placeholder {
        color: var(--vscode-input-placeholderForeground);
      }
      input::-webkit-search-cancel-button {
        display: none;
      }
      .status {
        flex: none;
        padding: 0 6px;
        font-size: 11.5px;
        font-variant-numeric: tabular-nums;
        color: var(--gitbough-muted);
      }
      .status.none {
        color: var(--vscode-errorForeground);
      }
      button.icon.small {
        width: 22px;
        height: 22px;
      }
      kbd {
        flex: none;
        margin-right: 3px;
        padding: 1px 5px;
        border-radius: 4px;
        font: 11px var(--vscode-font-family);
        color: var(--gitbough-muted);
        border: 1px solid var(--gitbough-card-border);
        background: var(--gitbough-subtle);
      }
    `,
  ];
}
