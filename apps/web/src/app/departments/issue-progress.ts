// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import type { IssueCounts, IssueStatusType } from '@vectora-os/contracts';
import { I18n } from '../i18n/i18n';
import { STATUS_TYPE_LABEL } from '../issues/issue-display';

/** From what is finished to what is not; canceled issues are out of the count (VX-ADR-37). */
const PARTS: readonly IssueStatusType[] = [
  'done',
  'started',
  'unstarted',
  'backlog',
];

/**
 * How far a project is: a bar of its issues by status type, and the same in words, so colour is
 * never the only cue (docs/ux.md).
 */
@Component({
  selector: 'vec-issue-progress',
  template: `
    @if (total() === 0) {
      <span class="words">{{ t('progress.none') }}</span>
    } @else {
      <span class="bar" aria-hidden="true">
        @for (part of parts(); track part.type) {
          <span
            class="part"
            [class]="'part part_' + part.type"
            [style.flex-grow]="part.count"
          ></span>
        }
      </span>
      <span class="words"
        ><strong class="done">{{
          t('progress.done', { done: counts()?.done ?? 0, total: total() })
        }}</strong>
        @for (part of parts(); track part.type) {
          @if (part.type !== 'done') {
            &ngsp;<span class="part-words">{{
              t('progress.part', {
                type: t(label[part.type]),
                count: part.count,
              })
            }}</span>
          }
        }
      </span>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-1);
      min-inline-size: 0;
    }

    .bar {
      display: flex;
      gap: 2px;
      block-size: 0.5rem;
      overflow: hidden;
      border-radius: var(--radius-pill);
    }

    .part {
      flex-basis: 0;
      min-inline-size: 2px;
      background: var(--color-border-strong);
    }

    .part_done {
      background: var(--color-success);
    }

    .part_started {
      background: var(--color-warning);
    }

    .part_backlog {
      background: var(--color-border);
    }

    .words {
      display: flex;
      flex-wrap: wrap;
      gap: 0 var(--space-3);
      font-size: var(--font-size-sm);
      font-variant-numeric: tabular-nums;
      color: var(--color-text-muted);
    }

    .done {
      font-weight: var(--font-weight-medium);
      color: var(--color-text);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueProgress {
  protected readonly t = inject(I18n).t;
  protected readonly label = STATUS_TYPE_LABEL;

  /** Missing for a project without issues. */
  readonly counts = input<IssueCounts>();

  protected readonly parts = computed(() =>
    PARTS.map((type) => ({ type, count: this.counts()?.[type] ?? 0 })).filter(
      (part) => part.count > 0,
    ),
  );
  protected readonly total = computed(() =>
    this.parts().reduce((sum, part) => sum + part.count, 0),
  );
}
