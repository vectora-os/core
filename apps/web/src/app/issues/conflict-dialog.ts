// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  input,
  model,
  output,
} from '@angular/core';
import { TuiButton, TuiDialog } from '@taiga-ui/core';

/**
 * Someone changed the issue after it was loaded (`409 VERSION_CONFLICT`, docs/ux.md §2): nothing was
 * saved, and the user chooses between the latest version and their change on top of it. Neither
 * button is pre-focused; Escape is the same as "Show the latest".
 */
@Component({
  selector: 'vec-issue-conflict-dialog',
  imports: [TuiButton, TuiDialog],
  template: `
    <ng-template
      [tuiDialogOptions]="{ label: 'Someone changed ' + issueKey(), size: 's' }"
      [(tuiDialog)]="open"
    >
      <p class="text">
        {{ issueKey() }} changed after you opened it, so your change was not
        saved. Apply it to the latest version, or drop it and see what changed.
      </p>
      <div class="actions">
        <button size="m" tuiButton type="button" (click)="reapply.emit()">
          Apply my change
        </button>
        <button
          appearance="secondary"
          size="m"
          tuiButton
          type="button"
          (click)="discard.emit()"
        >
          Show the latest
        </button>
      </div>
    </ng-template>
  `,
  styles: `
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
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueConflictDialog {
  readonly open = model(false);
  readonly issueKey = input.required<string>();
  readonly reapply = output();
  readonly discard = output();
}
