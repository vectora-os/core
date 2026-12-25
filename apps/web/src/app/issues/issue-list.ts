// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  PendingTasks,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import {
  ISSUE_PRIORITIES,
  type Issue,
  type IssueSort,
  type IssueStatus,
  type UpdateIssueRequest,
} from '@vectora-os/contracts';
import type { MessageKey } from '@vectora-os/i18n';
import {
  VecBulkBar,
  VecList,
  VecListPrimary,
  VecListRow,
  isTypingTarget,
} from '@vectora-os/ui';
import { errorCode } from '../auth/error-message';
import { PageCommands } from '../command-palette/page-commands';
import {
  type IssueProperty,
  subjectCommands,
} from '../command-palette/subject-commands';
import { I18n } from '../i18n/i18n';
import { type PickerOption, VecPicker } from '../picker/picker';
import { IdempotentAttempt } from '../projects/projects.api';
import {
  PRIORITY_LABEL,
  STATUS_ICON,
  STATUS_TYPE_LABEL,
} from './issue-display';
import { IssueInlineCreate } from './issue-inline-create';
import { IssuesApi } from './issues.api';
import { PriorityIcon } from './priority-icon';
import { StatusLabel } from './status-label';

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

type Change = Omit<UpdateIssueRequest, 'expectedVersion'>;

/** Of the assignee picker: nobody. */
const UNASSIGNED = 'none';
/** Changes on their way at once, so a long selection does not flood the server. */
const AT_ONCE = 5;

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
    StatusLabel,
    TuiButton,
    TuiIcon,
    VecBulkBar,
    VecList,
    VecListPrimary,
    VecListRow,
    VecPicker,
  ],
  host: { '(keydown)': 'onKeydown($event)' },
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

  // ── Changing the selection (VX-158) ────────────────────────────────────────

  /** What the selected issues may be changed to; without them the selection is only copied. */
  readonly statuses = input<readonly IssueStatus[]>([]);
  readonly people = input<readonly { userId: string; email: string }[]>([]);
  readonly canEdit = input(false);
  /** The issues as they are now: changed here, or by someone else meanwhile. */
  readonly changed = output<readonly Issue[]>();

  private readonly api = inject(IssuesApi);
  private readonly pending = inject(PendingTasks);
  private readonly injector = inject(Injector);
  private readonly statusPicker = viewChild<VecPicker>('statusPicker');
  private readonly priorityPicker = viewChild<VecPicker>('priorityPicker');
  private readonly assigneePicker = viewChild<VecPicker>('assigneePicker');
  /** One per issue: picking the same again after a lost answer repeats the request, not the change. */
  private readonly attempts = new Map<string, IdempotentAttempt>();

  protected readonly unassigned = UNASSIGNED;
  protected readonly canChange = computed(
    () => this.canEdit() && this.statuses().length > 0,
  );
  protected readonly changing = signal(false);
  /** What came of the last change, while some of it did not go through. */
  protected readonly bulkResult = signal('');

  protected readonly statusOptions = computed<PickerOption[]>(() =>
    this.statuses().map((s) => ({
      id: s.id,
      label: s.name,
      keywords: this.t(STATUS_TYPE_LABEL[s.type]),
    })),
  );
  protected readonly priorityOptions = computed<PickerOption[]>(() =>
    (['none', ...ISSUE_PRIORITIES.filter((p) => p !== 'none')] as const).map(
      (id) => ({ id, label: this.t(PRIORITY_LABEL[id]) }),
    ),
  );
  protected readonly assigneeOptions = computed<PickerOption[]>(() => [
    { id: UNASSIGNED, label: this.t('issue.unassigned') },
    ...this.people().map((p) => ({ id: p.userId, label: p.email })),
  ]);
  protected statusOf(id: string): IssueStatus | undefined {
    return this.statuses().find((s) => s.id === id);
  }

  private readonly selectedIssues = computed(() => {
    const ids = new Set(this.rows()?.selected());
    return this.issues().filter((i) => ids.has(i.id));
  });
  /** The value all the selected issues share, for the pickers; empty when they differ. */
  protected readonly common = computed(() => {
    const issues = this.selectedIssues();
    const shared = (of: (issue: Issue) => string) => {
      const [first, ...more] = new Set(issues.map(of));
      return more.length === 0 ? (first ?? '') : '';
    };
    return {
      status: shared((i) => i.status.id),
      priority: shared((i) => i.priority),
      assignee: shared((i) => i.assigneeId ?? UNASSIGNED),
    };
  });

  constructor() {
    // What came of a change is about that selection, not the next one.
    effect(() => {
      if (this.selectedIssues().length === 0) this.bulkResult.set('');
    });
    const { copyKey, open, properties } = subjectCommands();
    inject(PageCommands).registerSubject((focused) => {
      const id = focused
        ?.closest<HTMLElement>('[data-issue]')
        ?.getAttribute('data-issue');
      const issue =
        focused && this.host.contains(focused)
          ? this.issues().find((i) => i.key === id)
          : undefined;
      if (!issue) return null;
      return {
        key: issue.key,
        title: issue.title,
        commands: [
          open(issue),
          ...(this.canChange()
            ? properties((property) => {
                // The chip names this issue: it alone is changed, whatever else was selected.
                this.rows()?.select([issue.id]);
                this.openPicker(property);
              })
            : []),
          copyKey(issue.key, (text) => this.announced.emit(text)),
        ],
      };
    });
  }

  protected clearSelection(): void {
    this.rows()?.clear();
    this.focusActive();
  }

  /** `S`, `P` and `A` change the selection, or the issue in focus, which is selected for it. */
  protected onKeydown(event: KeyboardEvent): void {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      !this.canChange()
    ) {
      return;
    }
    const property = (
      { KeyS: 'status', KeyP: 'priority', KeyA: 'assignee' } as const
    )[event.code];
    if (property && this.openPicker(property)) event.preventDefault();
  }

  /** The picker for the selection, or for the issue in focus; `false` when there is none. */
  private openPicker(property: IssueProperty): boolean {
    const picker = {
      status: this.statusPicker,
      priority: this.priorityPicker,
      assignee: this.assigneePicker,
    }[property];
    const list = this.rows();
    if (!list) return false;
    const active = list.active();
    if (list.selected().length === 0 && active) list.select([active]);
    if (list.selected().length === 0) return false;
    // The bar comes with the selection.
    afterNextRender(() => picker()?.openMenu(), { injector: this.injector });
    return true;
  }

  protected change(change: Change): void {
    if (!this.changing()) this.pending.run(() => this.runChange(change));
  }

  /**
   * Each issue on its own, at the version on screen. Those that went through leave the selection;
   * one that someone changed meanwhile shows its latest state and stays selected, as does one that
   * failed: the same choice again tries those.
   */
  private async runChange(change: Change): Promise<void> {
    const queue = this.selectedIssues().filter(
      (i) =>
        (change.statusId !== undefined && change.statusId !== i.status.id) ||
        (change.priority !== undefined && change.priority !== i.priority) ||
        (change.assigneeId !== undefined && change.assigneeId !== i.assigneeId),
    );
    const now: Issue[] = [];
    const conflicts: string[] = [];
    const failed: string[] = [];
    let done = 0;
    const one = async (issue: Issue) => {
      const attempt = this.attempts.get(issue.id) ?? new IdempotentAttempt();
      this.attempts.set(issue.id, attempt);
      const request = { ...change, expectedVersion: issue.version };
      try {
        now.push(
          await this.api.update(issue.id, request, attempt.keyFor(request)),
        );
        this.attempts.delete(issue.id);
        done++;
      } catch (error) {
        if (errorCode(error) !== 'VERSION_CONFLICT') {
          failed.push(issue.id);
          return;
        }
        conflicts.push(issue.id);
        const latest = await this.api.get(issue.id).catch(() => null);
        if (latest) now.push(latest);
      }
    };
    this.changing.set(true);
    this.bulkResult.set('');
    try {
      await Promise.all(
        Array.from({ length: AT_ONCE }, async () => {
          for (let next = queue.shift(); next; next = queue.shift()) {
            await one(next);
          }
        }),
      );
    } finally {
      this.changing.set(false);
    }
    this.changed.emit(now);
    const result = [
      this.t('bulk.changed', { count: done }),
      ...(conflicts.length
        ? [this.t('bulk.conflicts', { count: conflicts.length })]
        : []),
      ...(failed.length
        ? [this.t('bulk.failed', { count: failed.length })]
        : []),
    ].join(', ');
    this.announced.emit(result);
    const left = [...conflicts, ...failed];
    if (left.length > 0) this.bulkResult.set(result);
    // Once the changed rows are where they belong now.
    afterNextRender(
      () => {
        this.rows()?.select(left);
        if (left.length === 0) this.focusActive();
      },
      { injector: this.injector },
    );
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
