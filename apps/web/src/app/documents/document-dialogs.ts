// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  model,
  output,
} from '@angular/core';
import { TuiButton, TuiDialog } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { I18n } from '../i18n/i18n';

const STYLES = `
  .text {
    margin: 0 0 var(--space-5);
    font-size: var(--font-size-md);
    line-height: var(--line-height-normal);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
  }
`;

/** Asks before a document is deleted. */
@Component({
  selector: 'vec-document-delete-dialog',
  imports: [TuiButton, TuiButtonLoading, TuiDialog],
  template: `
    <ng-template
      [tuiDialogOptions]="{
        label: t('document.deleteTitle', { key: documentKey() }),
        size: 's',
      }"
      [(tuiDialog)]="open"
    >
      <p class="text">{{ t('document.deleteText') }}</p>
      <div class="actions">
        <button
          appearance="primary-destructive"
          size="m"
          tuiButton
          type="button"
          [loading]="busy()"
          (click)="confirmed.emit()"
        >
          {{ t('document.delete') }}
        </button>
        <button
          appearance="secondary"
          size="m"
          tuiButton
          type="button"
          (click)="open.set(false)"
        >
          {{ t('common.cancel') }}
        </button>
      </div>
    </ng-template>
  `,
  styles: STYLES,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentDeleteDialog {
  protected readonly t = inject(I18n).t;
  readonly open = model(false);
  readonly documentKey = input.required<string>();
  readonly busy = input(false);
  readonly confirmed = output();
}

/**
 * Someone saved another version while this one was written. Closing it goes back to writing, so
 * nothing written is lost by an accident.
 */
@Component({
  selector: 'vec-document-conflict-dialog',
  imports: [TuiButton, TuiDialog],
  template: `
    <ng-template
      [tuiDialogOptions]="{
        label: t('conflict.title', { key: documentKey() }),
        size: 's',
      }"
      [(tuiDialog)]="open"
    >
      <p class="text">{{ t('document.conflictText') }}</p>
      <div class="actions">
        <button size="m" tuiButton type="button" (click)="mine.emit()">
          {{ t('document.conflictMine') }}
        </button>
        <button
          appearance="secondary"
          size="m"
          tuiButton
          type="button"
          (click)="theirs.emit()"
        >
          {{ t('document.conflictTheirs') }}
        </button>
      </div>
    </ng-template>
  `,
  styles: STYLES,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentConflictDialog {
  protected readonly t = inject(I18n).t;
  readonly open = model(false);
  readonly documentKey = input.required<string>();
  readonly mine = output();
  readonly theirs = output();
}
