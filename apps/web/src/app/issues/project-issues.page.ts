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
  type Issue,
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
import { STATUS_ICON } from './issue-display';
import { IssuesApi } from './issues.api';
import { IssueBoard } from './issue-board';
import { type IssueGroup, IssueList } from './issue-list';
import { NewIssueDialog } from './new-issue-dialog';
import { ProjectSwitch } from './project-switch';

type State = 'loading' | 'not-found' | 'error' | 'ready';
type IssueView = 'list' | 'board';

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

  /** Bound from the route parameter (withComponentInputBinding): the key, or a UUID from old links. */
  readonly projectId = input.required<string>();

  /** The status filter as the URL has it (`?status=<id>,<id>`). */
  private readonly statusParam = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('status'))),
    { initialValue: null },
  );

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

  /** Whether the filter shows issues in this status: all do without a filter. */
  private shows(status: { id: string }): boolean {
    const statuses = this.statuses();
    return !statuses.length || statuses.some((s) => s.id === status.id);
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
    return { statuses: filter.map((s) => s.id), limit: ISSUE_PAGE_SIZE_MAX };
  }

  /** The board's page, or the first page of every group of the list. */
  private async fetch(
    project: string,
    filter: readonly IssueStatus[],
    all: readonly IssueStatus[],
  ) {
    if (this.view() === 'board') {
      const page = await this.issuesApi.list(
        project,
        this.boardOptions(filter),
      );
      return { ...page, groupNext: new Map<string, number>() };
    }
    const shown = filter.length ? filter : all;
    const pages = await Promise.all(
      shown.map((s) => this.issuesApi.list(project, { statuses: [s.id] })),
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
    this.issues.update((all) =>
      !this.shows(changed.status)
        ? all.filter((i) => i.id !== changed.id)
        : all.map((i) => (i.id === changed.id ? changed : i)),
    );
  }

  /** Created in a column or a group: it is there, and focus stays in the line for the next one. */
  protected onCreatedInPlace(issue: Issue): void {
    this.issues.update((all) => [
      issue,
      ...all.filter((i) => i.id !== issue.id),
    ]);
    this.announcement.set(this.t('issues.created', { key: issue.key }));
  }

  protected setFilter(statuses: readonly IssueStatus[]): void {
    this.hiddenCreated.set(null);
    void this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: {
          status: statuses.length ? statuses.map((s) => s.id).join(',') : null,
        },
        queryParamsHandling: 'merge',
      })
      .catch(() => undefined);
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
    if (!this.shows(issue.status)) {
      this.hiddenCreated.set(issue.key);
      this.announcement.set(this.t('issues.createdHidden', { key: issue.key }));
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

  /** `C` creates an issue (docs/ux.md §1), unless focus is in a field or a dialog is open. */
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (
      event.code !== 'KeyC' ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      this.state() !== 'ready' ||
      !this.canCreate() ||
      this.document.querySelector('tui-dialog')
    ) {
      return;
    }
    event.preventDefault();
    this.openCreate();
  }
}
