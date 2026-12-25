// SPDX-License-Identifier: AGPL-3.0-only
import { I18n } from '../i18n/i18n';
import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  PendingTasks,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiLink, TuiNotification } from '@taiga-ui/core';
import {
  ISSUE_PAGE_SIZE_MAX,
  ISSUE_PRIORITIES,
  type Issue,
  type IssueCountsResponse,
  type IssueStatus,
  type ProjectPerson,
  type ProjectSummary,
} from '@vectora-os/contracts';
import { isTypingTarget } from '@vectora-os/ui';
import { map } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { errorMessage } from '../auth/error-message';
import { PageCommands } from '../command-palette/page-commands';

import { ProjectsApi } from '../projects/projects.api';
import { dialogsClosed } from './dialog-focus';
import {
  FilterFinder,
  type FilterGroup,
  type FilterToggle,
} from './filter-finder';
import { FilterMenu } from './filter-menu';
import { PRIORITY_LABEL, STATUS_ICON } from './issue-display';
import { parseFilters } from './issue-filters';
import { type IssueListOptions, IssuesApi } from './issues.api';
import { IssueBoard } from './issue-board';
import { type IssueGroup, IssueList } from './issue-list';
import { NewIssueDialog } from './new-issue-dialog';
import { ProjectSwitch } from './project-switch';

type State = 'loading' | 'not-found' | 'error' | 'ready';
type IssueView = 'list' | 'board';
type PropertyFilters = Pick<
  IssueListOptions,
  'priority' | 'assignee' | 'creator'
>;

/**
 * `?status=<id>,<id>` → those of the project's statuses, in the project's order, without repeats;
 * ids the project does not have are ignored.
 */
export function parseStatusFilter(
  value: string | null,
  statuses: readonly IssueStatus[],
): IssueStatus[] {
  const asked = new Set((value ?? '').toLowerCase().split(','));
  return statuses.filter((s) => asked.has(s.id));
}

/**
 * `/projects/:projectId/issues` (VX-123): a project's issues as a dense keyboard list (VX-99), grouped
 * by status (VX-164), each group with its own "Show more", with a filter by the project's statuses (VX-130) in the URL and the "New issue" dialog (button, `C`, or the command palette).
 */
@Component({
  selector: 'vec-project-issues-page',
  imports: [
    FilterFinder,
    FilterMenu,
    IssueBoard,
    IssueList,
    NewIssueDialog,
    ProjectSwitch,
    RouterLink,
    TuiButton,
    TuiIcon,
    TuiLink,
    TuiNotification,
  ],
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  templateUrl: './project-issues.page.html',
  styleUrls: ['../projects/projects.less', './issues.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectIssuesPage {
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  private readonly projects = inject(ProjectsApi);
  private readonly issuesApi = inject(IssuesApi);
  /** Loads count as pending work, so the app (and its tests) are stable only once data is in. */
  private readonly pending = inject(PendingTasks);
  private readonly auth = inject(AuthService);
  private readonly title = inject(Title);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);
  private readonly list = viewChild(IssueList);
  private readonly finder = viewChild(FilterFinder);

  /** Bound from the route parameter (withComponentInputBinding): the key, or a UUID from old links. */
  readonly projectId = input.required<string>();

  /** The status filter as the URL has it (`?status=<id>,<id>`). */
  private readonly statusParam = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('status'))),
    { initialValue: null },
  );

  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  /** The other filters of the address, as in the issues of all projects; only those that are set. */
  private readonly filters = computed<PropertyFilters>(
    () => {
      const { priority, assignee, creator } = parseFilters(this.params());
      return {
        ...(priority.length > 0 && { priority }),
        ...(assignee.length > 0 && { assignee }),
        ...(creator.length > 0 && { creator }),
      };
    },
    // The same values are the same filters, however often the address is read.
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  /** How many issues each value of a filter would show; `null` until it is known. */
  private readonly counts = signal<IssueCountsResponse | null>(null);
  private countsSequence = 0;

  /** The project's statuses, in its order (VX-130). */
  protected readonly projectStatuses = signal<IssueStatus[]>([]);

  /** The status filter: the project's statuses the URL names. */
  protected readonly statuses = computed(() =>
    parseStatusFilter(this.statusParam(), this.projectStatuses()),
  );

  /** List or board, from the URL (`?view=board`); the list is the default. */
  protected readonly view = toSignal(
    this.route.queryParamMap.pipe(
      map((params): IssueView =>
        params.get('view') === 'board' ? 'board' : 'list',
      ),
    ),
    { initialValue: 'list' as IssueView },
  );

  protected readonly statusIcon = STATUS_ICON;
  protected readonly skeletonRows = [1, 2, 3, 4, 5];

  protected readonly state = signal<State>('loading');
  protected readonly loadError = signal('');
  protected readonly project = signal<ProjectSummary | null>(null);
  protected readonly members = signal<ProjectPerson[]>([]);
  protected readonly issues = signal<Issue[]>([]);
  /** Where the board's next page starts; the list has one per group. */
  protected readonly nextBefore = signal<number | null>(null);
  /** By status id: where the next page of a group starts, if there is one. */
  private readonly groupNext = signal<ReadonlyMap<string, number>>(new Map());
  private readonly groupLoading = signal<string | null>(null);
  private readonly groupError = signal<{ id: string; message: string } | null>(
    null,
  );
  /** The list by status: those of the filter, or all, in the project's order; empty ones too. */
  protected readonly groups = computed<IssueGroup[]>(() => {
    const error = this.groupError();
    return this.shownStatuses().map((status) => ({
      status,
      issues: this.issues().filter((i) => i.status.id === status.id),
      total: this.countOf('status', status.id),
      more: this.groupNext().has(status.id),
      loading: this.groupLoading() === status.id,
      error: error?.id === status.id ? error.message : null,
    }));
  });
  /** The list is being refetched for a new filter: rows stay, the list is marked busy. */
  protected readonly refreshing = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly moreError = signal<string | null>(null);
  protected readonly creating = signal(false);
  /** Announced in a polite live region: creations and copies. */
  protected readonly announcement = signal('');
  /** The last created issue, when the filter hides it. */
  protected readonly hiddenCreated = signal<string | null>(null);

  protected readonly emails = computed(
    () => new Map(this.members().map((m) => [m.userId, m.email])),
  );

  /** Members and above create issues; a viewer only reads (VX-ADR-31). The server checks it again. */
  protected readonly canCreate = computed(() => {
    const me = this.auth.user()?.id;
    const role = this.members().find((m) => m.userId === me)?.role;
    return role !== undefined && role !== 'viewer';
  });

  private loadedProject: string | null = null;
  private sequence = 0;
  private returnFocus: HTMLElement | null = null;
  /** The issue just created in the dialog, to focus once the dialog has gone. */
  private createdKey: string | null = null;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    effect(() => {
      const id = this.projectId();
      this.statusParam();
      this.filters();
      this.view();
      untracked(() => {
        // After the redirect from a UUID to the key, the project is the same one.
        const loaded =
          this.state() === 'ready' &&
          (id === this.loadedProject || id === this.project()?.key);
        if (loaded) {
          this.pending.run(() => this.runLoadIssues(this.statuses()));
        } else {
          this.load();
        }
      });
    });
    inject(PageCommands).register(
      computed(() => {
        const p = this.project();
        if (!p) return [];
        const view = this.view() === 'board' ? 'list' : 'board';
        const switchView = {
          id: 'issues:view',
          label: this.t(
            view === 'board' ? 'issues.showAsBoard' : 'issues.showAsList',
            { project: p.key },
          ),
          icon: view === 'board' ? '@tui.square-kanban' : '@tui.list',
          run: () => this.setView(view),
        };
        if (!this.canCreate()) return [switchView];
        return [
          switchView,
          {
            id: 'issue:new',
            label: this.t('issues.newIn', { project: p.key }),
            icon: '@tui.plus',
            shortcut: 'C',
            run: () => this.openCreate(),
          },
        ];
      }),
    );
  }

  private readonly shownStatuses = computed(() =>
    this.statuses().length ? this.statuses() : this.projectStatuses(),
  );

  protected isFiltered(status: IssueStatus): boolean {
    return this.statuses().some((s) => s.id === status.id);
  }

  /** Whether the filters show this issue: all are shown without any. */
  private shows(issue: Issue): boolean {
    const me = this.auth.user()?.id;
    const { priority, assignee, creator } = this.filters();
    const has = (values: readonly string[] | undefined, id: string | null) =>
      !values ||
      values.includes(id ?? 'none') ||
      (id === me && values.includes('me'));
    return (
      this.shownStatuses().some((s) => s.id === issue.status.id) &&
      (!priority || priority.includes(issue.priority)) &&
      has(assignee, issue.assigneeId) &&
      has(creator, issue.createdBy)
    );
  }

  /** Every filter and its values, with how many issues each would show. */
  protected readonly menus = computed<FilterGroup[]>(() => {
    const { t } = this;
    const user = this.auth.user()?.id ?? '';
    const people = this.members().filter((m) => m.userId !== user);
    const persons = (counted: 'assignee' | 'creator') => [
      { id: 'me', label: t('issues.me'), count: this.count(counted, user) },
      ...people.map((p) => ({
        id: p.userId,
        label: p.email,
        count: this.count(counted, p.userId),
      })),
    ];
    return [
      {
        id: 'status',
        name: t('issue.status'),
        options: this.projectStatuses().map((s) => ({
          id: s.id,
          label: s.name,
          icon: STATUS_ICON[s.type],
          color: s.color,
          count: this.count('status', s.id),
        })),
      },
      {
        id: 'priority',
        name: t('issue.priority'),
        options: ISSUE_PRIORITIES.map((priority) => ({
          id: priority,
          label: t(PRIORITY_LABEL[priority]),
          priority,
          count: this.count('priority', priority),
        })),
      },
      {
        id: 'assignee',
        name: t('issue.assignee'),
        options: [
          ...persons('assignee'),
          {
            id: 'none',
            label: t('issue.unassigned'),
            count: this.count('assignee', null),
          },
        ],
      },
      {
        id: 'creator',
        name: t('issues.creator'),
        options: persons('creator'),
      },
    ];
  });
  protected readonly selected = computed<Record<string, readonly string[]>>(
    () => ({ ...this.filters(), status: this.statuses().map((s) => s.id) }),
  );
  /** The filters beside status that are set, each with its values to change. */
  protected readonly activeMenus = computed(() =>
    this.menus().filter((m) => m.id in this.filters()),
  );
  protected readonly filtered = computed(
    () => this.statuses().length > 0 || this.activeMenus().length > 0,
  );

  private countOf(
    filter: keyof IssueCountsResponse,
    id: string | null,
  ): number | null {
    const counts = this.counts();
    if (!counts) return null;
    return counts[filter].find((c) => c.id === id)?.count ?? 0;
  }

  private count(
    filter: keyof IssueCountsResponse,
    id: string | null,
  ): number | undefined {
    return this.countOf(filter, id) ?? undefined;
  }

  /** Not worth an error on the page: without the counts the list still works. */
  private async loadCounts(
    project: string,
    filter: readonly IssueStatus[],
  ): Promise<void> {
    const seq = ++this.countsSequence;
    const counts = await this.issuesApi
      .counts(project, {
        statuses: filter.map((s) => s.id),
        ...this.filters(),
      })
      .catch(() => null);
    if (seq === this.countsSequence) this.counts.set(counts);
  }

  private refreshCounts(): void {
    this.pending.run(() => this.loadCounts(this.projectId(), this.statuses()));
  }

  protected toggleFilter({ filter, value }: FilterToggle): void {
    const values = this.selected()[filter] ?? [];
    this.setValues(
      filter,
      values.includes(value)
        ? values.filter((v) => v !== value)
        : [...values, value],
    );
  }

  protected setValues(filter: string, values: readonly string[]): void {
    this.navigate({ [filter]: values.join(',') || null });
  }

  protected clearFilters(): void {
    this.navigate({
      status: null,
      priority: null,
      assignee: null,
      creator: null,
    });
  }

  private navigate(queryParams: Record<string, string | null>): void {
    this.hiddenCreated.set(null);
    void this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams,
        queryParamsHandling: 'merge',
      })
      .catch(() => undefined);
  }

  /** Shows one more status, or one fewer; the URL carries the result. */
  protected toggleStatus(status: IssueStatus): void {
    const current = this.statuses();
    const next = this.isFiltered(status)
      ? current.filter((s) => s.id !== status.id)
      : [...current, status];
    this.setFilter(
      this.projectStatuses().filter((s) => next.some((n) => n.id === s.id)),
    );
  }

  protected setView(view: IssueView): void {
    void this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: { view: view === 'board' ? 'board' : null },
        queryParamsHandling: 'merge',
      })
      .catch(() => undefined);
  }

  /** The board shows up to the largest page at once. */
  private boardOptions(filter: readonly IssueStatus[]) {
    return {
      statuses: filter.map((s) => s.id),
      ...this.filters(),
      limit: ISSUE_PAGE_SIZE_MAX,
    };
  }

  /** The board's page, or the first page of every group of the list. */
  private async fetch(
    project: string,
    filter: readonly IssueStatus[],
    all: readonly IssueStatus[],
  ) {
    void this.loadCounts(project, filter);
    if (this.view() === 'board') {
      const page = await this.issuesApi.list(
        project,
        this.boardOptions(filter),
      );
      return { ...page, groupNext: new Map<string, number>() };
    }
    const shown = filter.length ? filter : all;
    const pages = await Promise.all(
      shown.map((s) =>
        this.issuesApi.list(project, { statuses: [s.id], ...this.filters() }),
      ),
    );
    // An issue moved between two of the requests comes twice: once is enough.
    const issues = new Map(
      pages.flatMap((page) => page.issues).map((i) => [i.id, i]),
    );
    const groupNext = new Map<string, number>();
    pages.forEach(({ nextBefore }, i) => {
      const status = shown[i];
      if (status && nextBefore !== null) groupNext.set(status.id, nextBefore);
    });
    return { issues: [...issues.values()], nextBefore: null, groupNext };
  }

  private showPage(page: Awaited<ReturnType<typeof this.fetch>>): void {
    this.issues.set(page.issues);
    this.nextBefore.set(page.nextBefore);
    this.groupNext.set(page.groupNext);
    this.groupError.set(null);
  }

  /** "Show more" of one group. */
  protected loadGroup(statusId: string): void {
    this.pending.run(() => this.runLoadGroup(statusId));
  }

  private async runLoadGroup(statusId: string): Promise<void> {
    const before = this.groupNext().get(statusId);
    if (before === undefined || this.groupLoading()) return;
    const seq = this.sequence;
    this.groupLoading.set(statusId);
    this.groupError.set(null);
    try {
      const page = await this.issuesApi.list(this.projectId(), {
        statuses: [statusId],
        ...this.filters(),
        before,
      });
      if (seq !== this.sequence) return;
      const known = new Set(this.issues().map((i) => i.id));
      this.issues.update((all) => [
        ...all,
        ...page.issues.filter((i) => !known.has(i.id)),
      ]);
      this.groupNext.update((all) => {
        const next = new Map(all);
        if (page.nextBefore === null) next.delete(statusId);
        else next.set(statusId, page.nextBefore);
        return next;
      });
    } catch (error) {
      if (seq !== this.sequence) return;
      this.groupError.set({
        id: statusId,
        message: errorMessage(this.t, error, this.t('issues.loadMoreFailed')),
      });
    } finally {
      this.groupLoading.set(null);
    }
  }

  /** A card moved on the board, or its latest state after a conflict. */
  protected onBoardChanged(changed: Issue): void {
    this.onListChanged([changed]);
  }

  /** Changed in the list, or their latest state: those the filters hide now leave it. */
  protected onListChanged(changed: readonly Issue[]): void {
    const now = new Map(changed.map((i) => [i.id, i]));
    this.issues.update((all) =>
      all
        .map((i) => now.get(i.id) ?? i)
        .filter((i) => !now.has(i.id) || this.shows(i)),
    );
    this.refreshCounts();
  }

  /** Created in a column or a group: it is there, and focus stays in the line for the next one. */
  protected onCreatedInPlace(issue: Issue): void {
    this.refreshCounts();
    if (!this.shows(issue)) {
      this.sayHidden(issue);
      return;
    }
    this.issues.update((all) => [
      issue,
      ...all.filter((i) => i.id !== issue.id),
    ]);
    this.announcement.set(this.t('issues.created', { key: issue.key }));
  }

  protected setFilter(statuses: readonly IssueStatus[]): void {
    this.setValues(
      'status',
      statuses.map((s) => s.id),
    );
  }

  /** Created, but the filters do not let it through: the page says so and offers to show all. */
  private sayHidden({ key }: Issue): void {
    this.hiddenCreated.set(key);
    this.announcement.set(this.t('issues.createdFiltered', { key }));
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    const id = this.projectId();
    const seq = ++this.sequence;
    this.state.set('loading');
    // What was said about the project shown before does not carry over to another one.
    this.hiddenCreated.set(null);
    this.moreError.set(null);
    this.announcement.set('');
    this.refreshing.set(false);
    try {
      const [project, members, statuses] = await Promise.all([
        this.projects.get(id),
        this.projects.people(id),
        this.issuesApi.statuses(id),
      ]);
      // The filter names statuses by id: it is known once the project's statuses are.
      const filter = parseStatusFilter(this.statusParam(), statuses);
      const page = await this.fetch(id, filter, statuses);
      if (seq !== this.sequence) return;
      this.projectStatuses.set(statuses);
      this.project.set(project);
      this.members.set(members);
      this.showPage(page);
      this.loadedProject = id;
      this.state.set('ready');
      this.title.setTitle(
        this.t('page.title', {
          page: this.t('issues.page', { project: project.key }),
        }),
      );
      // Old links name the project by UUID or in lower case: show its key in the address instead.
      if (id !== project.key) {
        void this.router
          .navigate(['/projects', project.key, 'issues'], {
            replaceUrl: true,
            queryParamsHandling: 'preserve',
          })
          .catch(() => undefined);
      }
    } catch (error) {
      if (seq !== this.sequence) return;
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.title.setTitle(
          this.t('page.title', { page: this.t('issues.projectNotFound') }),
        );
        this.state.set('not-found');
        return;
      }
      this.loadError.set(
        errorMessage(this.t, error, this.t('issues.loadFailed')),
      );
      this.state.set('error');
    }
  }

  private async runLoadIssues(statuses: readonly IssueStatus[]): Promise<void> {
    const seq = ++this.sequence;
    this.refreshing.set(true);
    this.moreError.set(null);
    try {
      const page = await this.fetch(
        this.projectId(),
        statuses,
        this.projectStatuses(),
      );
      if (seq !== this.sequence) return;
      this.showPage(page);
    } catch (error) {
      if (seq !== this.sequence) return;
      this.loadError.set(
        errorMessage(this.t, error, this.t('issues.loadFailed')),
      );
      this.state.set('error');
    } finally {
      if (seq === this.sequence) this.refreshing.set(false);
    }
  }

  protected loadMore(): void {
    this.pending.run(() => this.runLoadMore());
  }

  private async runLoadMore(): Promise<void> {
    const before = this.nextBefore();
    if (before === null || this.loadingMore()) return;
    const seq = this.sequence;
    this.loadingMore.set(true);
    this.moreError.set(null);
    try {
      const page = await this.issuesApi.list(this.projectId(), {
        ...this.boardOptions(this.statuses()),
        before,
      });
      if (seq !== this.sequence) return;
      const known = new Set(this.issues().map((i) => i.id));
      this.issues.update((all) => [
        ...all,
        ...page.issues.filter((i) => !known.has(i.id)),
      ]);
      this.nextBefore.set(page.nextBefore);
    } catch (error) {
      if (seq !== this.sequence) return;
      this.moreError.set(
        errorMessage(this.t, error, this.t('issues.loadMoreFailed')),
      );
    } finally {
      this.loadingMore.set(false);
    }
  }

  protected openCreate(): void {
    if (!this.canCreate() || this.creating()) return;
    const active = this.document.activeElement;
    this.returnFocus =
      active instanceof HTMLElement &&
      active !== this.document.body &&
      !active.closest('tui-dialog')
        ? active
        : null;
    this.creating.set(true);
  }

  /** The dialog closed without creating: focus goes back where it was (docs/ux.md §1). */
  protected onCreateOpenChange(open: boolean): void {
    this.creating.set(open);
    if (open) return;
    const target = this.returnFocus;
    const created = this.createdKey;
    this.createdKey = null;
    void dialogsClosed(this.document).then(() => {
      if (this.destroyed) return;
      // A new issue takes focus, so the next key acts on it; otherwise focus goes back.
      const row =
        created &&
        this.document.querySelector<HTMLElement>(
          `[data-issue="${CSS.escape(created)}"] [vecListPrimary]`,
        );
      if (row) {
        row.focus();
        return;
      }
      const active = this.document.activeElement;
      if (!active || active === this.document.body) {
        if (target?.isConnected) target.focus();
        else this.list()?.focusActive();
      }
    });
  }

  protected onCreated(issue: Issue): void {
    this.refreshCounts();
    if (!this.shows(issue)) {
      this.sayHidden(issue);
      return;
    }
    this.hiddenCreated.set(null);
    this.issues.update((all) => [
      issue,
      ...all.filter((i) => i.id !== issue.id),
    ]);
    this.list()?.expand(issue.status.id);
    this.announcement.set(this.t('issues.created', { key: issue.key }));
    // The dialog closes right after this; its close handler moves focus to the new row.
    this.createdKey = issue.key;
  }

  /** `C` creates an issue, `F` filters (docs/ux.md §1), unless focus is in a field or a dialog or menu is open. */
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (
      (event.code !== 'KeyC' && event.code !== 'KeyF') ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      this.state() !== 'ready' ||
      this.document.querySelector('tui-dialog, tui-dropdown')
    ) {
      return;
    }
    if (event.code === 'KeyF') {
      event.preventDefault();
      this.finder()?.openMenu();
    } else if (this.canCreate()) {
      event.preventDefault();
      this.openCreate();
    }
  }
}
