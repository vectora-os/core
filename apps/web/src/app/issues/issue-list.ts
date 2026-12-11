// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import type { Issue } from '@vectora-os/contracts';
import {
  VecBulkBar,
  VecList,
  VecListPrimary,
  VecListRow,
} from '@vectora-os/ui';
import { I18n } from '../i18n/i18n';
import { PRIORITY_ICON, PRIORITY_LABEL, STATUS_ICON } from './issue-display';

/**
 * Issues as a dense keyboard list (VX-99, VX-123), of one project or of all. What is projected goes
 * right below the rows ("Show more").
 */
@Component({
  selector: 'vec-issue-list',
  imports: [
    RouterLink,
    TuiButton,
    TuiIcon,
    VecBulkBar,
    VecList,
    VecListPrimary,
    VecListRow,
  ],
  templateUrl: './issue-list.html',
  styleUrls: ['../projects/projects.less', './issues.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssueList {
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly rows = viewChild(VecList);

  readonly issues = input.required<readonly Issue[]>();
  /** Emails of people, by id. */
  readonly emails = input.required<ReadonlyMap<string, string>>();
  /** The rows are being refetched: they stay, marked busy. */
  readonly busy = input(false);
  /** Whether `C` creates an issue here, for the hint below the list. */
  readonly canCreate = input(false);
  /** A message for the page's live region. */
  readonly announced = output<string>();

  protected readonly statusIcon = STATUS_ICON;
  protected readonly priorityLabel = PRIORITY_LABEL;
  protected readonly priorityIcon = PRIORITY_ICON;
  protected readonly updated = this.i18n.ago;

  focusActive(): void {
    this.rows()?.focusActive();
  }

  protected assignee(issue: Issue): string | null {
    if (issue.assigneeId === null) return null;
    return this.emails().get(issue.assigneeId) ?? this.t('issue.formerMember');
  }

  /** Puts the keys of the selected issues on the clipboard, in list order: "VX-3, VX-1". */
  protected async copyKeys(ids: readonly string[]): Promise<void> {
    const byId = new Map(this.issues().map((i) => [i.id, i.key]));
    const keys = ids.map((id) => byId.get(id)).filter(Boolean);
    try {
      await navigator.clipboard.writeText(keys.join(', '));
      this.announced.emit(this.t('issues.copied', { count: keys.length }));
    } catch {
      this.announced.emit(this.t('issues.copyFailed'));
    }
  }
}
