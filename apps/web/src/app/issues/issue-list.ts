// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import type { Issue, IssueSort, IssueStatus } from '@vectora-os/contracts';
import type { MessageKey } from '@vectora-os/i18n';
import {
  VecBulkBar,
  VecList,
  VecListPrimary,
  VecListRow,
} from '@vectora-os/ui';
import { I18n } from '../i18n/i18n';
import { PRIORITY_LABEL, STATUS_ICON } from './issue-display';
import { IssueInlineCreate } from './issue-inline-create';
import { PriorityIcon } from './priority-icon';

/** The issues of one status, under its own heading. */
export interface IssueGroup {
  readonly status: IssueStatus;
  readonly issues: readonly Issue[];
  /** How many there are, loaded or not; `null` while it is not known. */
  readonly total: number | null;
  /** More of them are not loaded yet. */
  readonly more: boolean;
  readonly loading: boolean;
  readonly error: string | null;
}

interface Column {
  readonly field: string;
  readonly label: MessageKey;
  /** The order a first press gives. */
  readonly first: IssueSort;
  readonly class: string;
}

const COLUMNS: readonly Column[] = [
  {
    field: 'created',
    label: 'issues.sortKey',
    first: '-created',
    class: 'col-key',
  },
  {
    field: 'title',
    label: 'issue.titleField',
    first: 'title',
    class: 'col-title',
  },
  {
    field: 'status',
    label: 'issue.status',
    first: 'status',
    class: 'col-status',
  },
  {
    field: 'priority',
    label: 'issue.priority',
    first: 'priority',
    class: 'col-priority',
  },
  {
    field: 'updated',
    label: 'issue.updatedAt',
    first: '-updated',
    class: 'col-updated',
  },
];

/**
 * Issues as a dense keyboard list (VX-99, VX-123), of one project or of all; with `groups`, under a
 * heading per status that folds and has a "+" for new issues (VX-164). What is projected goes right
 * below the rows ("Show more").
 */
@Component({
  selector: 'vec-issue-list',
  imports: [
    IssueInlineCreate,
    PriorityIcon,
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
  /** The same issues by status; without it they are one plain list. */
  readonly groups = input<readonly IssueGroup[] | null>(null);
  /** The project new issues of a group go into. */
  readonly projectKey = input<string | null>(null);
  readonly created = output<Issue>();
  /** "Show more" of a group: the id of its status. */
  readonly more = output<string>();
  /** Emails of people, by id. */
  readonly emails = input.required<ReadonlyMap<string, string>>();
  /** The rows are being refetched: they stay, marked busy. */
  readonly busy = input(false);
  /** Whether `C` creates an issue here, for the hint below the list. */
  readonly canCreate = input(false);
  /** A message for the page's live region. */
  readonly announced = output<string>();
  /** The order; with one, the columns above the rows choose it. */
  readonly sort = input<IssueSort | null>(null);
  readonly sortChange = output<IssueSort>();

  protected readonly columns = COLUMNS;

  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly collapsed = signal<ReadonlySet<string>>(new Set());
  /** The group whose line for new issues is open. */
  protected readonly creatingIn = signal<string | null>(null);

  protected readonly shown = computed(
    () =>
      this.groups() ?? [
        {
          status: null,
          issues: this.issues(),
          total: null,
          more: false,
          loading: false,
          error: null,
        },
      ],
  );

  /** All of the group's; "50+" when that is not known and more of them are not loaded. */
  protected countOf(group: Omit<IssueGroup, 'status'>): string {
    const loaded = group.issues.length;
    if (group.total !== null) return String(Math.max(group.total, loaded));
    return group.more ? `${loaded}+` : String(loaded);
  }

  protected isCollapsed(statusId: string | undefined): boolean {
    return statusId !== undefined && this.collapsed().has(statusId);
  }

  protected toggleGroup(statusId: string): void {
    this.collapsed.update((all) => {
      const next = new Set(all);
      if (!next.delete(statusId)) next.add(statusId);
      return next;
    });
  }

  /** Opens a folded group, to show an issue in it. */
  expand(statusId: string): void {
    if (this.isCollapsed(statusId)) this.toggleGroup(statusId);
  }

  protected toggleCreate(statusId: string): void {
    if (this.creatingIn() === statusId) {
      this.closeCreate();
      return;
    }
    this.expand(statusId);
    this.creatingIn.set(statusId);
  }

  /** Focus goes back to the "+" the line was opened with. */
  protected closeCreate(): void {
    const id = this.creatingIn();
    this.creatingIn.set(null);
    this.host.querySelector<HTMLElement>(`[data-add="${id}"]`)?.focus();
  }

  protected field(sort: IssueSort): string {
    return sort.replace('-', '');
  }

  protected descending(sort: IssueSort): boolean {
    return sort.startsWith('-');
  }

  /** The same column again turns the order round; another one starts from its own first order. */
  protected sortBy(column: Column): void {
    const current = this.sort();
    if (current && this.field(current) === column.field) {
      this.sortChange.emit(
        (this.descending(current)
          ? column.field
          : `-${column.field}`) as IssueSort,
      );
    } else {
      this.sortChange.emit(column.first);
    }
  }

  protected readonly statusIcon = STATUS_ICON;
  protected readonly priorityLabel = PRIORITY_LABEL;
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
