// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
} from '@angular/core';

/**
 * The bar of actions for the rows selected in a `vecList`. It appears while anything is selected; the
 * actions are projected. The count is announced politely, so a screen reader hears each change.
 */
@Component({
  selector: 'vec-bulk-bar',
  template: `
    @if (count() > 0) {
      <div class="bar" role="region" [attr.aria-label]="label()">
        <span class="count">{{ countText() }}</span>
        <span class="actions"><ng-content /></span>
        <button class="clear" type="button" (click)="cleared.emit()">
          {{ clearLabel() }} <kbd class="key">Esc</kbd>
        </button>
      </div>
    }
    <span class="announce" aria-live="polite">{{
      count() > 0 ? countText() : ''
    }}</span>
  `,
  styleUrl: './bulk-bar.css',
  host: { '(keydown.escape)': 'onEscape($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VecBulkBar {
  readonly count = input.required<number>();
  /** Texts in the language of the interface; English by default. */
  readonly label = input('Selection');
  readonly countLabel = input<string>();
  readonly clearLabel = input('Clear');
  readonly cleared = output();

  protected readonly countText = computed(
    () => this.countLabel() ?? `${this.count()} selected`,
  );

  /** Escape on an action clears the selection too, as it does in the list. */
  protected onEscape(event: Event): void {
    if (this.count() === 0) return;
    event.preventDefault();
    this.cleared.emit();
  }
}
