import { LitElement, type PropertyValues } from 'lit';
import { property } from 'lit/decorators.js';
import type { ViewSettings } from '../../../shared/model.ts';

export const DEFAULT_SETTINGS: ViewSettings = {
  pageSize: 400,
  dateFormat: 'relative',
  showUncommittedChanges: true,
};

/**
 * Base for the panel's views. Handles the lifecycle they share: reload when
 * shown after something changed, reset when the repository changes, and
 * stay idle while hidden.
 */
export abstract class RepoView extends LitElement {
  @property() accessor repo = '';
  @property({ attribute: false }) accessor settings: ViewSettings = DEFAULT_SETTINGS;
  @property({ type: Boolean, reflect: true }) accessor active = false;

  #stale = true;

  /** Something changed in the repository: reload now if visible, else when next shown. */
  invalidate(): void {
    this.#stale = true;
    if (this.active && this.repo) this.#refresh();
  }

  /** Reload now, regardless of visibility. */
  reload(): void {
    this.#stale = true;
    this.#refresh();
  }

  /** Focus the view's search box, if it has one. */
  focusSearch(): void {}

  /** Fetches the view's data. */
  protected abstract load(): Promise<void>;

  /** Clears state that belongs to the previous repository. */
  protected resetForRepo(): void {}

  protected override willUpdate(changed: PropertyValues): void {
    if (changed.has('repo') && changed.get('repo') !== undefined) {
      this.resetForRepo();
      this.#stale = true;
    }
  }

  protected override updated(changed: PropertyValues): void {
    if ((changed.has('active') || changed.has('repo')) && this.active && this.repo && this.#stale) {
      this.#refresh();
    }
  }

  #refresh(): void {
    this.#stale = false;
    void this.load();
  }
}
