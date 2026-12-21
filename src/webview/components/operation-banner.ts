/**
 * Shown while a merge, rebase, cherry-pick or revert is unfinished: what it
 * is, what it waits for, and the ways out. Used by the panel and the sidebar,
 * which run the actions themselves.
 */
import { css, html, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { OperationAction, OperationState } from '../../shared/model.ts';
import { icon } from '../lib/icons.ts';
import { describeOperation } from '../lib/operation.ts';
import { tokens } from '../lib/styles.ts';

export interface OperationBannerEvents {
  'operation-action': { action: OperationAction };
}

declare global {
  interface HTMLElementTagNameMap {
    'gitbough-operation-banner': OperationBanner;
  }
}

@customElement('gitbough-operation-banner')
export class OperationBanner extends LitElement {
  @property({ attribute: false }) accessor operation: OperationState | undefined;
  @property({ type: Boolean }) accessor busy = false;
  /** Offer a way to the conflicts. The sidebar lists them itself. */
  @property({ type: Boolean }) accessor resolvable = false;

  override render(): TemplateResult | typeof nothing {
    const operation = this.operation;
    if (!operation) return nothing;
    const { title, status } = describeOperation(operation);
    const blocked = operation.conflicts > 0;
    return html`<section class=${blocked ? 'blocked' : ''} aria-label="Unfinished operation">
      <span class="glyph">${icon(blocked ? 'warning' : 'pass')}</span>
      <div class="text" role="status">
        <b>${title}</b>
        ${operation.detail ? html`<span class="detail" title=${operation.detail}>${operation.detail}</span>` : nothing}
        <span class="muted">${status}</span>
      </div>
      <div class="buttons">
        ${blocked && this.resolvable ? this.#button('resolve', 'Resolve Conflicts', true) : nothing}
        ${this.#button('continue', 'Continue', !blocked, blocked ? 'Resolve and stage the conflicted files first' : undefined)}
        ${operation.kind === 'merge' ? nothing : this.#button('skip', 'Skip', false, 'Leave this commit out')}
        ${this.#button('abort', 'Abort', false, `Go back to before the ${operation.kind}`)}
      </div>
    </section>`;
  }

  #button(action: OperationAction, label: string, primary: boolean, title = label): TemplateResult {
    const blocked = action === 'continue' && (this.operation?.conflicts ?? 0) > 0;
    return html`<button
      class="pill-button ${primary ? 'primary' : ''}"
      title=${title}
      ?disabled=${this.busy || blocked}
      @click=${() =>
        this.dispatchEvent(
          new CustomEvent<OperationBannerEvents['operation-action']>('operation-action', {
            detail: { action },
          }),
        )}
    >${label}</button>`;
  }

  static override styles = [
    tokens,
    css`
      :host {
        display: block;
        flex: none;
        container-type: inline-size;
      }
      section {
        --tone: var(--gitbough-added);
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 8px 12px 8px 16px;
        border-bottom: 1px solid color-mix(in srgb, var(--tone) 45%, transparent);
        background: color-mix(in srgb, var(--tone) 10%, var(--gitbough-bg));
      }
      section.blocked {
        --tone: var(--vscode-editorWarning-foreground, var(--gitbough-modified));
      }
      .glyph {
        display: inline-flex;
        color: var(--tone);
      }
      .text {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 2px 8px;
        line-height: 1.4;
      }
      .detail {
        min-width: 0;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .buttons {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      button:disabled {
        opacity: 0.5;
        cursor: default;
      }
      @container (max-width: 520px) {
        section {
          flex-wrap: wrap;
        }
        .text {
          flex-basis: calc(100% - 40px);
        }
      }
    `,
  ];
}
