// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  PendingTasks,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  type ParamMap,
  Router,
  RouterLink,
} from '@angular/router';
import { TuiButton, TuiIcon, TuiLink, TuiNotification } from '@taiga-ui/core';
import {
  ISSUE_PRIORITIES,
  ISSUE_SORTS,
  ISSUE_STATUS_TYPES,
  type Issue,
  type IssueSort,
  PROJECT_KEY_PATTERN,
  isUuid,
} from '@vectora-os/contracts';
import { isTypingTarget } from '@vectora-os/ui';
import { AuthService } from '../auth/auth.service';
import { errorMessage } from '../auth/error-message';
import { PageCommands } from '../command-palette/page-commands';
import { Workspace } from '../departments/workspace';
import { I18n } from '../i18n/i18n';
import { dialogsClosed } from './dialog-focus';
import { FilterMenu, type FilterOption } from './filter-menu';
import {
  STATUS_TYPE_COLOR,
  PRIORITY_LABEL,
  STATUS_ICON,
  STATUS_TYPE_LABEL,
} from './issue-display';
import { IssueList } from './issue-list';
import { type AllIssuesFilters, IssuesApi } from './issues.api';
import { NewIssueDialog } from './new-issue-dialog';

type FilterId = keyof AllIssuesFilters;

/** Each filter's name in the address: `status` for what a person calls a status. */
const PARAMS: Record<FilterId, string> = {
  project: 'project',
  department: 'department',
  statusType: 'status',
  priority: 'priority',
  assignee: 'assignee',
  creator: 'creator',
};

const isKey = (v: string) => PROJECT_KEY_PATTERN.test(v);
const ALLOWED: Record<FilterId, (value: string) => boolean> = {
  project: isKey,
  department: isKey,
  statusType: (v) => (ISSUE_STATUS_TYPES as readonly string[]).includes(v),
  priority: (v) => (ISSUE_PRIORITIES as readonly string[]).includes(v),
  assignee: (v) => v === 'me' || v === 'none' || isUuid(v),
  creator: (v) => v === 'me' || isUuid(v),
};

/** The filters in an address; values that cannot be ones are ignored, so an old link still opens. */
export function parseFilters(params: Pick<ParamMap, 'get'>): AllIssuesFilters {
  const of = (id: FilterId) => [
    ...new Set(
      (params.get(PARAMS[id]) ?? '').split(',').filter((v) => ALLOWED[id](v)),
    ),
  ];
  return {
    project: of('project'),
    department: of('department'),
    statusType: of('statusType'),
    priority: of('priority'),
    assignee: of('assignee'),
    creator: of('creator'),
  };
}

const nextPage = (page: {
  nextBefore: string | null;
  nextOffset: number | null;
}) =>
  page.nextBefore !== null
    ? { before: page.nextBefore }
    : page.nextOffset !== null
      ? { offset: page.nextOffset }
      : null;

/** The order in the address; the default, newest first, is not written there. */
export function parseSort(params: Pick<ParamMap, 'get'>): IssueSort {
  const value = params.get('sort');
  return (ISSUE_SORTS as readonly string[]).includes(value ?? '')
    ? (value as IssueSort)
    : '-created';
}

/**
 * `/issues` (VX-129): the issues of every project the user has a role in, newest first, with filters
 * in the address, and "New issue", which asks for the project; `?new=1` opens it (the "+" menu).
 */
@Component({
  selector: 'vec-all-issues-page',
  imports: [
    FilterMenu,
    IssueList,
    NewIssueDialog,
    RouterLink,
    TuiButton,
    TuiIcon,
    TuiLink,
    TuiNotification,
  ],
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  templateUrl: './all-issues.page.html',
  styleUrls: ['../projects/projects.less', './issues.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AllIssuesPage {
  protected readonly t = inject(I18n).t;
  private readonly api = inject(IssuesApi);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(Workspace);
  private readonly pending = inject(PendingTasks);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly list = viewChild(IssueList);

  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly filters = computed(() => parseFilters(this.params()));
  protected readonly sort = computed(() => parseSort(this.params()));
  protected readonly filtered = computed(() =>
    Object.values(this.filters()).some((values) => values.length > 0),
  );
  /** "Assigned to me", and nobody else. */
  protected readonly mine = computed(
    () => this.filters().assignee.join() === 'me',
  );

  protected readonly projects = this.workspace.projects;
  /** Where the user may create issues; the server checks it again. */
  protected readonly writable = computed(() =>
    this.projects().filter((p) => p.role !== null && p.role !== 'viewer'),
  );
  /** The only project filtered: its board is a step away, and a new issue starts in it. */
  protected readonly onlyProject = computed(() => {
    const [key, more] = this.filters().project;
    return more ? undefined : this.projects().find((p) => p.key === key);
  });

  protected readonly state = signal<'loading' | 'error' | 'ready'>('loading');
  protected readonly loadError = signal('');
  protected readonly issues = signal<Issue[]>([]);
  /** Where the next page starts: `nextBefore` newest first, `nextOffset` in another order. */
  protected readonly next = signal<{ before?: string; offset?: number } | null>(
    null,
  );
  private readonly people = signal<
    readonly { userId: string; email: string }[]
  >([]);
  /** Refetching for other filters: the rows stay, marked busy. */
  protected readonly refreshing = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly moreError = signal<string | null>(null);
  protected readonly creating = signal(false);
  protected readonly announcement = signal('');
  /** The issue just created, when the filters hide it. */
  protected readonly hiddenCreated = signal<string | null>(null);
  protected readonly skeletonRows = [1, 2, 3, 4, 5];

  protected readonly emails = computed(
    () => new Map(this.people().map((p) => [p.userId, p.email])),
  );

  protected readonly menus = computed(() => {
    const { t } = this;
    const user = this.auth.user()?.id;
    const me: FilterOption = { id: 'me', label: t('issues.me') };
    const others = this.people()
      .filter((p) => p.userId !== user)
      .map((p): FilterOption => ({ id: p.userId, label: p.email }));
    const all: { id: FilterId; name: string; options: FilterOption[] }[] = [
      {
        id: 'project',
        name: t('issue.project'),
        options: this.projects().map((p) => ({
          id: p.key,
          label: `${p.key} · ${p.name}`,
        })),
      },
      {
        id: 'department',
        name: t('project.department'),
        options: this.workspace
          .groups()
          .flatMap(({ department: d }) =>
            d ? [{ id: d.key, label: `${d.key} · ${d.name}` }] : [],
          ),
      },
      {
        id: 'statusType',
        name: t('issue.status'),
        options: ISSUE_STATUS_TYPES.map((type) => ({
          id: type,
          label: t(STATUS_TYPE_LABEL[type]),
          icon: STATUS_ICON[type],
          color: STATUS_TYPE_COLOR[type],
        })),
      },
      {
        id: 'priority',
        name: t('issue.priority'),
        options: ISSUE_PRIORITIES.map((priority) => ({
          id: priority,
          label: t(PRIORITY_LABEL[priority]),
          priority,
        })),
      },
      {
        id: 'assignee',
        name: t('issue.assignee'),
        options: [me, { id: 'none', label: t('issue.unassigned') }, ...others],
      },
      { id: 'creator', name: t('issues.creator'), options: [me, ...others] },
    ];
    // A filter with nothing to choose is noise, unless the address already sets it.
    return all.filter(
      ({ id, options }) => options.length > 0 || this.filters()[id].length > 0,
    );
  });

  private sequence = 0;
  private returnFocus: HTMLElement | null = null;
  /** The key of the issue just created in the dialog, once it is on screen; to focus then. */
  private created: Promise<string | null> | null = null;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    effect(() => {
      this.filters();
      this.sort();
      untracked(() => {
        this.hiddenCreated.set(null);
        this.load();
      });
    });
    // Once the projects to create in are known; the address then forgets it, so a reload does not repeat it.
    effect(() => {
      if (!this.params().has('new') || this.writable().length === 0) return;
      untracked(() => {
        this.openCreate();
        this.navigate({ new: null }, true);
      });
    });
    inject(PageCommands).register(
      computed(() =>
        this.writable().length === 0
          ? []
          : [
              {
                id: 'issue:new',
                label: this.t('issues.new'),
                icon: '@tui.plus',
                shortcut: 'C',
                run: () => this.openCreate(),
              },
            ],
      ),
    );
  }

  protected setFilter(id: FilterId, values: readonly string[]): void {
    this.navigate({ [PARAMS[id]]: values.join(',') || null });
  }

  protected setSort(sort: IssueSort): void {
    this.navigate({ sort: sort === '-created' ? null : sort });
  }

  protected toggleMine(): void {
    this.setFilter('assignee', this.mine() ? [] : ['me']);
  }

  protected clearFilters(): void {
    this.hiddenCreated.set(null);
    this.navigate(
      Object.fromEntries(Object.values(PARAMS).map((name) => [name, null])),
    );
  }

  private navigate(
    queryParams: Record<string, string | null>,
    replaceUrl = false,
  ): void {
    void this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams,
        queryParamsHandling: 'merge',
        replaceUrl,
      })
      .catch(() => undefined);
  }

  protected load(): void {
    this.pending.run(() => this.runLoad());
  }

  private async runLoad(): Promise<void> {
    const seq = ++this.sequence;
    if (this.state() === 'ready') this.refreshing.set(true);
    else this.state.set('loading');
    this.moreError.set(null);
    try {
      const page = await this.api.listAll(this.filters(), {
        sort: this.sort(),
      });
      if (seq !== this.sequence) return;
      this.issues.set(page.issues);
      this.next.set(nextPage(page));
      this.people.set(page.people);
      this.state.set('ready');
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
    const next = this.next();
    if (next === null || this.loadingMore()) return;
    const seq = this.sequence;
    this.loadingMore.set(true);
    this.moreError.set(null);
    try {
      const page = await this.api.listAll(this.filters(), {
        ...next,
        sort: this.sort(),
      });
      if (seq !== this.sequence) return;
      this.issues.update((all) => [...all, ...page.issues]);
      this.next.set(nextPage(page));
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
    if (this.writable().length === 0 || this.creating()) return;
    const active = this.document.activeElement;
    this.returnFocus =
      active instanceof HTMLElement &&
      active !== this.document.body &&
      !active.closest('tui-dialog')
        ? active
        : null;
    this.creating.set(true);
  }

  /** A new issue takes focus, so the next key acts on it; otherwise focus goes back. */
  protected onCreateOpenChange(open: boolean): void {
    this.creating.set(open);
    if (open) return;
    const target = this.returnFocus;
    const created = this.created;
    this.created = null;
    void Promise.all([created, dialogsClosed(this.document)]).then(([key]) => {
      if (this.destroyed) return;
      // The list may have answered just now: its rows are there after the next render.
      afterNextRender(() => this.focusAfterCreate(key, target), {
        injector: this.injector,
      });
    });
  }

  private focusAfterCreate(
    key: string | null,
    target: HTMLElement | null,
  ): void {
    const row =
      key &&
      this.document.querySelector<HTMLElement>(
        `[data-issue="${CSS.escape(key)}"] [vecListPrimary]`,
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
  }

  /** Whether the filters let a new issue through is the server's to say: the list loads again. */
  protected onCreated(issue: Issue): void {
    this.hiddenCreated.set(null);
    const done = this.pending.add();
    this.created = this.runLoad()
      .then(() => {
        const shown = this.issues().some((i) => i.id === issue.id);
        const failed = this.state() === 'error';
        if (!shown && !failed) this.hiddenCreated.set(issue.key);
        this.announcement.set(
          this.t(
            shown || failed ? 'issues.created' : 'issues.createdFiltered',
            {
              key: issue.key,
            },
          ),
        );
        return shown ? issue.key : null;
      })
      .finally(done);
  }

  /** `C` creates an issue (docs/ux.md §1), unless focus is in a field or a dialog or menu is open. */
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
      this.writable().length === 0 ||
      this.document.querySelector('tui-dialog, tui-dropdown')
    ) {
      return;
    }
    event.preventDefault();
    this.openCreate();
  }
}
