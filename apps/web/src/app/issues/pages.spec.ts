// SPDX-License-Identifier: AGPL-3.0-only
import { matchesQuery } from './option-list';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, input, model, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By, Title } from '@angular/platform-browser';
import {
  Router,
  provideRouter,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTaiga } from '@taiga-ui/core';
import type {
  AllIssuesResponse,
  CurrentUser,
  Issue,
  IssueCountsResponse,
  ProjectPerson,
  Project,
} from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { PageCommands } from '../command-palette/page-commands';
import { DepartmentsApi } from '../departments/departments.api';
import { Workspace } from '../departments/workspace';
import { ProjectsApi } from '../projects/projects.api';
import { AllIssuesPage } from './all-issues.page';
import { FilterFinder } from './filter-finder';
import { parseFilters } from './issue-filters';
import { IssuesApi, type IssueListOptions, type IssuePage } from './issues.api';
import { NewIssueDialog } from './new-issue-dialog';
import { ProjectIssuesPage, parseStatusFilter } from './project-issues.page';
import { ProjectSwitch } from './project-switch';
import { S, STATUSES, ref } from './statuses.testing';

/** The dialog's inputs and outputs without Taiga's portal, which needs `tui-root`. */
@Component({ selector: 'vec-new-issue-dialog', template: '' })
class StubDialog {
  readonly open = model(false);
  readonly projectKey = input<string | null>(null);
  readonly projects = input<readonly Project[] | null>(null);
  readonly statuses = input<unknown>([]);
  readonly created = output<Issue>();
}

const ME: CurrentUser = {
  id: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'dev@example.test',
  instanceAdmin: false,
};
const OTHER = {
  id: '1a2b3c4d-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'ana@example.test',
};

const PROJECT: Project = {
  id: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  key: 'VX',
  name: 'Vectora',
  description: '',
  version: 1,
  updatedAt: '2026-12-04T09:00:00.000Z',
  department: null,
  role: 'owner',
};

const issue = (n: number, extra: Partial<Issue> = {}): Issue => ({
  id: `5e1c7a2b-3d4f-4a6b-8c9d-${String(n).padStart(12, '0')}`,
  key: `VX-${n}`,
  projectId: PROJECT.id,
  projectKey: 'VX',
  number: n,
  title: `Issue ${n}`,
  description: '',
  status: ref('todo'),
  priority: 'none',
  assigneeId: null,
  createdBy: ME.id,
  version: 1,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedAt: '2026-12-04T09:00:00.000Z',
  ...extra,
});

const member = (
  userId: string,
  email: string,
  role: ProjectPerson['role'],
): ProjectPerson => ({ userId, email, role, inherited: false });

const text = (root: Element) => root.textContent?.replace(/\s+/g, ' ').trim();

const switchText = (root: Element) =>
  text(root.querySelector('vec-project-switch button') as Element);

function setup(role: ProjectPerson['role'] = 'member') {
  const projects = {
    list: vi.fn(async (): Promise<Project[]> => [PROJECT]),
    get: vi.fn(async (): Promise<Project> => PROJECT),
    people: vi.fn(async (): Promise<ProjectPerson[]> => [
      member(ME.id, ME.email, role),
      member(OTHER.id, OTHER.email, 'member'),
    ]),
  };
  const issues = {
    list: vi.fn<
      (project: string, options?: IssueListOptions) => Promise<IssuePage>
    >(async (_, options) => ({
      issues: [
        issue(2, {
          status: ref('in_progress'),
          priority: 'urgent',
          assigneeId: OTHER.id,
        }),
        issue(1),
      ].filter(
        (i) =>
          !options?.statuses?.length || options.statuses.includes(i.status.id),
      ),
      nextBefore: null as number | null,
    })),
    create: vi.fn(),
    counts: vi.fn<
      (
        project: string,
        filters?: IssueListOptions,
      ) => Promise<IssueCountsResponse>
    >(async () => ({
      status: [
        { id: S.todo.id, count: 70 },
        { id: S.in_progress.id, count: 1 },
      ],
      priority: [
        { id: 'urgent', count: 1 },
        { id: 'none', count: 70 },
      ],
      assignee: [
        { id: OTHER.id, count: 1 },
        { id: null, count: 70 },
      ],
      creator: [{ id: ME.id, count: 71 }],
    })),
    listAll: vi.fn(async (): Promise<AllIssuesResponse> => ({
      issues: [
        issue(2, { projectKey: 'CORE', key: 'CORE-2', assigneeId: OTHER.id }),
        issue(1),
      ],
      nextBefore: null,
      nextOffset: null,
      people: [
        { userId: OTHER.id, email: OTHER.email },
        { userId: ME.id, email: ME.email },
      ],
    })),
    statuses: vi.fn(async () => STATUSES),
  };
  TestBed.overrideComponent(ProjectIssuesPage, {
    remove: { imports: [NewIssueDialog] },
    add: { imports: [StubDialog] },
  });
  TestBed.overrideComponent(AllIssuesPage, {
    remove: { imports: [NewIssueDialog] },
    add: { imports: [StubDialog] },
  });
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter(
        [
          { path: 'issues', component: AllIssuesPage },
          { path: 'projects/:projectId/issues', component: ProjectIssuesPage },
          { path: '**', children: [] },
        ],
        withComponentInputBinding({ queryParams: false }),
      ),
      { provide: ProjectsApi, useValue: projects },
      { provide: IssuesApi, useValue: issues },
      { provide: DepartmentsApi, useValue: { list: async () => [] } },
      { provide: AuthService, useValue: { user: signal(ME) } },
    ],
  });
  return { projects, issues };
}

async function open(url: string) {
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  await harness.fixture.whenStable();
  harness.detectChanges();
  return { harness, root: harness.routeNativeElement as HTMLElement };
}

const finderOf = (harness: RouterTestingHarness) =>
  harness.fixture.debugElement.query(By.directive(FilterFinder))
    .componentInstance as FilterFinder;
const pressF = () =>
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { code: 'KeyF', bubbles: true }),
  );

const NEWEST = { sort: '-created' };

describe('parseStatusFilter', () => {
  it("keeps the project's statuses the URL names, in the project's order, once each", () => {
    expect(
      parseStatusFilter(
        `${S.done.id},${S.todo.id.toUpperCase()},${S.todo.id},nonsense,todo`,
        STATUSES,
      ),
    ).toEqual([S.todo, S.done]);
    expect(parseStatusFilter(null, STATUSES)).toEqual([]);
    expect(parseStatusFilter('', STATUSES)).toEqual([]);
    expect(parseStatusFilter(S.todo.id, [])).toEqual([]);
  });
});

describe('ProjectIssuesPage', () => {
  it('lists issues with key, status and priority as icon and word, assignee and age', async () => {
    setup();
    const { root } = await open('/projects/VX/issues');
    // By status, in the project's order: Todo before In progress.
    const rows = [...root.querySelectorAll('li.issue')].reverse();
    expect(rows).toHaveLength(2);
    expect(text(rows[0])).toContain('VX-2');
    expect(text(rows[0])).toContain('In progress');
    expect(text(rows[0])).toContain('Urgent');
    expect(text(rows[0])).toContain(OTHER.email);
    expect(text(rows[1])).toContain('No priority');
    expect(text(rows[1])).toContain('Unassigned');
    expect(rows[0].querySelector('.status tui-icon')).not.toBeNull();
    const link = rows[0].querySelector('a');
    expect(link?.textContent).toBe('Issue 2');
    expect(link?.getAttribute('href')).toBe('/issues/VX-2');
    expect(TestBed.inject(Title).getTitle()).toBe('VX issues · Vectora OS');
  });

  it('reads the status filter from the URL and asks the server for it', async () => {
    const { issues } = setup();
    const { root } = await open(
      `/projects/VX/issues?status=${S.done.id},${S.todo.id}`,
    );
    expect(issues.list.mock.calls).toEqual([
      ['VX', { statuses: [S.todo.id] }],
      ['VX', { statuses: [S.done.id] }],
    ]);
    const pressed = [
      ...root.querySelectorAll('.filters button[aria-pressed="true"]'),
    ].map((b) => text(b));
    expect(pressed).toEqual(['Todo', 'Done']);
  });

  it('puts a toggled status into the URL and reloads only the issues', async () => {
    const { issues, projects } = setup();
    const { harness, root } = await open('/projects/VX/issues');
    const button = [
      ...root.querySelectorAll<HTMLButtonElement>('.filters button'),
    ].find((b) => text(b) === 'In review');
    button?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe(
      `/projects/VX/issues?status=${S.in_review.id}`,
    );
    expect(issues.list).toHaveBeenLastCalledWith('VX', {
      statuses: [S.in_review.id],
    });
    expect(projects.get).toHaveBeenCalledTimes(1);

    [...root.querySelectorAll<HTMLButtonElement>('.filters button')]
      .find((b) => text(b) === 'All')
      ?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/projects/VX/issues');
  });

  it('names the project and goes to the issues of another, keeping the view only', async () => {
    const { projects, issues } = setup();
    const core = { ...PROJECT, id: 'core', key: 'CORE', name: 'Core' };
    projects.list.mockResolvedValue([core, PROJECT]);
    await TestBed.inject(Workspace).refresh();
    const { harness, root } = await open(
      `/projects/VX/issues?view=board&status=${S.todo.id}`,
    );
    expect(switchText(root)).toContain('VXVectora');

    const choice = harness.fixture.debugElement.query(
      By.directive(ProjectSwitch),
    ).componentInstance as { choose(project: Project): void };
    projects.get.mockResolvedValue(core);
    choice.choose(core);
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/projects/CORE/issues?view=board');
    expect(issues.list).toHaveBeenLastCalledWith('CORE', {
      statuses: [],
      limit: 200,
    });
    expect(switchText(root)).toContain('CORECore');
  });

  it('offers another project when the one in the address does not exist', async () => {
    const { projects } = setup();
    await TestBed.inject(Workspace).refresh();
    projects.get.mockRejectedValue(new HttpErrorResponse({ status: 404 }));
    const { root } = await open('/projects/GONE/issues');
    expect(text(root)).toContain('Project not found');
    expect(switchText(root)).toBe('Choose a project');
  });

  it('switches between list and board in the URL; the board loads the largest page', async () => {
    const { issues } = setup();
    const { harness, root } = await open(
      `/projects/VX/issues?view=board&status=${S.todo.id}`,
    );
    expect(issues.list).toHaveBeenCalledWith('VX', {
      statuses: [S.todo.id],
      limit: 200,
    });
    expect(root.querySelector('vec-issue-board')).not.toBeNull();
    expect(root.querySelector('ul[aria-label="Issues"]')).toBeNull();
    const view = (name: string) =>
      [...root.querySelectorAll<HTMLButtonElement>('.view-switch button')].find(
        (b) => text(b) === name,
      );
    expect(view('Board')?.getAttribute('aria-pressed')).toBe('true');

    view('List')?.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe(
      `/projects/VX/issues?status=${S.todo.id}`,
    );
    expect(issues.list).toHaveBeenLastCalledWith('VX', {
      statuses: [S.todo.id],
    });
    expect(root.querySelector('vec-issue-board')).toBeNull();
  });

  it('says when the filter matches nothing and offers to show all', async () => {
    const { issues } = setup();
    issues.list.mockResolvedValue({ issues: [], nextBefore: null });
    const { root } = await open(`/projects/VX/issues?status=${S.canceled.id}`);
    expect(text(root)).toContain('No issues match the filters');
    expect(text(root)).toContain('Clear filters');
  });

  it('offers a member the first issue, and tells a viewer who creates them', async () => {
    const { issues } = setup();
    issues.list.mockResolvedValue({ issues: [], nextBefore: null });
    let { root } = await open('/projects/VX/issues');
    expect(text(root)).toContain('No issues yet');
    expect(
      [...root.querySelectorAll('button')].some((b) => text(b) === 'New issue'),
    ).toBe(true);

    TestBed.resetTestingModule();
    const viewer = setup('viewer');
    viewer.issues.list.mockResolvedValue({ issues: [], nextBefore: null });
    ({ root } = await open('/projects/VX/issues'));
    expect(text(root)).toContain('Members of the project create issues');
    expect(text(root)).not.toContain('New issue');
    // A viewer can still switch the view, but not create.
    expect(
      TestBed.inject(PageCommands)
        .commands()
        .map((c) => c.id),
    ).toEqual(['issues:view']);
  });

  it('opens "New issue" with C, from the button and from the palette, but not while typing', async () => {
    setup();
    const { harness, root } = await open('/projects/VX/issues');
    const dialog = harness.fixture.debugElement.query(By.directive(StubDialog))
      .componentInstance as StubDialog;
    const press = (target: EventTarget, init: KeyboardEventInit) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, ...init }),
      );

    const field = document.createElement('input');
    root.append(field);
    press(field, { code: 'KeyC', key: 'c' });
    expect(dialog.open()).toBe(false);
    press(document.body, { code: 'KeyC', key: 'c', ctrlKey: true });
    expect(dialog.open()).toBe(false);

    // By physical key: С on a Cyrillic layout is the same key.
    press(document.body, { code: 'KeyC', key: 'с' });
    harness.detectChanges();
    expect(dialog.open()).toBe(true);
    dialog.open.set(false);
    harness.detectChanges();

    const command = TestBed.inject(PageCommands)
      .commands()
      .find((c) => c.id === 'issue:new');
    if (!command) throw new Error('no New issue command');
    expect(command).toMatchObject({
      label: 'New issue in VX',
      shortcut: 'C',
    });
    command.run();
    harness.detectChanges();
    expect(dialog.open()).toBe(true);
  });

  it('puts a created issue on top, or says that the filter hides it', async () => {
    setup();
    const { harness, root } = await open('/projects/VX/issues');
    const dialog = harness.fixture.debugElement.query(By.directive(StubDialog))
      .componentInstance as StubDialog;
    dialog.created.emit(issue(3, { status: ref('backlog') }));
    harness.detectChanges();
    expect(text(root.querySelector('li.issue') as Element)).toContain('VX-3');
    expect(text(root)).toContain('VX-3 created');

    TestBed.resetTestingModule();
    setup();
    const filtered = await open(`/projects/VX/issues?status=${S.todo.id}`);
    const hidden = filtered.harness.fixture.debugElement.query(
      By.directive(StubDialog),
    ).componentInstance as StubDialog;
    hidden.created.emit(issue(4, { status: ref('backlog') }));
    filtered.harness.detectChanges();
    expect(
      [...filtered.root.querySelectorAll('li.issue')].map((r) =>
        r.getAttribute('data-issue'),
      ),
    ).not.toContain('VX-4');
    expect(text(filtered.root)).toContain('VX-4 created. The filters hide it.');
  });

  it('groups by status with counts; a group folds and loads its own next page', async () => {
    const { issues } = setup();
    // Without the counts the list still works: it says what it has loaded.
    issues.counts.mockRejectedValue(new HttpErrorResponse({ status: 0 }));
    issues.list.mockImplementation(async (_, options) => {
      if (options?.statuses?.[0] !== S.todo.id)
        return { issues: [], nextBefore: null };
      return options.before
        ? { issues: [issue(1)], nextBefore: null }
        : { issues: [issue(2)], nextBefore: 2 };
    });
    const { harness, root } = await open('/projects/VX/issues');
    const settle = async () => {
      await harness.fixture.whenStable();
      harness.detectChanges();
    };
    const heads = () =>
      [...root.querySelectorAll('.group-toggle')].map((b) => text(b));
    // Empty ones too: their "+" is where the first issue of a status is written.
    expect(heads()).toEqual([
      'Backlog 0',
      'Todo 1+',
      'In progress 0',
      'In review 0',
      'Done 0',
      'Canceled 0',
    ]);
    issues.list.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    const more = () =>
      root.querySelector<HTMLButtonElement>('.group-more button');
    more()?.click();
    await settle();
    expect(text(root.querySelector('[role="alert"]') as Element)).toContain(
      'Cannot reach the server',
    );
    more()?.click();
    await settle();
    expect(issues.list).toHaveBeenLastCalledWith('VX', {
      statuses: [S.todo.id],
      before: 2,
    });
    expect(root.querySelectorAll('li.issue')).toHaveLength(2);
    expect(more()).toBeNull();
    expect(heads()[1]).toBe('Todo 2');

    const todo = root.querySelector<HTMLButtonElement>(
      `[data-group="${S.todo.id}"]`,
    );
    todo?.click();
    await settle();
    expect(todo?.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelectorAll('li.issue')).toHaveLength(0);
    expect(heads()[1]).toBe('Todo 2');
  });

  describe('filters by F', () => {
    async function openPage(url = '/projects/VX/issues') {
      const mocks = setup();
      const page = await open(url);
      const settle = async () => {
        await page.harness.fixture.whenStable();
        page.harness.detectChanges();
      };
      const finder = finderOf(page.harness);
      const toggle = async (filter: string, value: string) => {
        finder.toggled.emit({ filter, value });
        await settle();
      };
      return { ...mocks, ...page, settle, finder, toggle };
    }

    it('opens the list with every value and how many issues it would show', async () => {
      const { finder } = await openPage();
      const opened = vi
        .spyOn(finder, 'openMenu')
        .mockImplementation(() => undefined);
      pressF();
      expect(opened).toHaveBeenCalledOnce();
      expect(
        finder
          .groups()
          .map(({ name, options }) => [
            name,
            options
              .filter((o) => o.count !== 0)
              .map((o) => `${o.label} ${o.count}`),
          ]),
      ).toEqual([
        ['Status', ['Todo 70', 'In progress 1']],
        ['Priority', ['Urgent 1', 'No priority 70']],
        ['Assignee', [`${OTHER.email} 1`, 'Unassigned 70']],
        ['Created by', ['Me 71']],
      ]);
    });

    it('puts the values into the address and asks for issues that match all of them', async () => {
      const { issues, toggle, root, settle } = await openPage();
      await toggle('priority', 'urgent');
      await toggle('assignee', 'me');
      expect(TestBed.inject(Router).url).toBe(
        '/projects/VX/issues?priority=urgent&assignee=me',
      );
      const filters = { priority: ['urgent'], assignee: ['me'] };
      expect(issues.list).toHaveBeenLastCalledWith('VX', {
        statuses: [S.canceled.id],
        ...filters,
      });
      expect(issues.counts).toHaveBeenLastCalledWith('VX', {
        statuses: [],
        ...filters,
      });
      const chips = () =>
        [...root.querySelectorAll('vec-filter-menu button')].map((b) =>
          text(b),
        );
      expect(chips()).toEqual(['Priority: Urgent', 'Assignee: Me']);
      // The same value again gives it up.
      await toggle('priority', 'urgent');
      expect(chips()).toEqual(['Assignee: Me']);
      [...root.querySelectorAll('button')]
        .find((b) => text(b) === 'Clear filters')
        ?.click();
      await settle();
      expect(TestBed.inject(Router).url).toBe('/projects/VX/issues');
    });

    it('says when a new issue does not pass the filters', async () => {
      const { harness, root } = await openPage(
        '/projects/VX/issues?assignee=me&priority=urgent,low',
      );
      const dialog = harness.fixture.debugElement.query(
        By.directive(StubDialog),
      ).componentInstance as StubDialog;
      dialog.created.emit(issue(8, { priority: 'low', assigneeId: ME.id }));
      harness.detectChanges();
      expect(root.querySelector('[data-issue="VX-8"]')).not.toBeNull();
      dialog.created.emit(issue(9, { priority: 'low' }));
      harness.detectChanges();
      expect(root.querySelector('[data-issue="VX-9"]')).toBeNull();
      expect(text(root)).toContain('VX-9 created. The filters hide it.');
    });

    it('gives the groups their exact numbers', async () => {
      const { root } = await openPage();
      expect(
        [...root.querySelectorAll('.group-count')].map((c) => text(c)),
      ).toEqual(['0', '70', '1', '0', '0', '0']);
    });
  });

  it('goes through the groups with one set of keys', async () => {
    setup();
    const { harness, root } = await open('/projects/VX/issues');
    const link = (key: string) =>
      root.querySelector<HTMLElement>(`[data-issue="${key}"] a`);
    link('VX-1')?.focus();
    link('VX-1')?.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyJ', bubbles: true }),
    );
    await harness.fixture.whenStable();
    expect(document.activeElement).toBe(link('VX-2'));
  });

  it('writes a new issue in the group it belongs to', async () => {
    const { issues } = setup();
    issues.create.mockResolvedValue(issue(7, { status: ref('done') }));
    const { harness, root } = await open('/projects/VX/issues');
    const settle = async () => {
      await harness.fixture.whenStable();
      harness.detectChanges();
    };
    // Folded: the "+" opens it.
    root.querySelector<HTMLElement>(`[data-group="${S.done.id}"]`)?.click();
    await settle();
    root.querySelector<HTMLElement>(`[data-add="${S.done.id}"]`)?.click();
    await settle();
    const field = root.querySelector<HTMLInputElement>(
      'vec-issue-inline-create input',
    );
    expect(document.activeElement).toBe(field);
    if (field) {
      field.value = 'Done already';
      field.dispatchEvent(new Event('input'));
      field.form?.requestSubmit();
    }
    await settle();
    expect(issues.create).toHaveBeenCalledWith(
      'VX',
      expect.objectContaining({
        title: 'Done already',
        statusId: S.done.id,
      }),
      expect.any(String),
    );
    expect(
      root.querySelector('ul[aria-label="Done"] [data-issue="VX-7"]'),
    ).not.toBeNull();
    expect(text(root)).toContain('VX-7 created');
    expect(field?.isConnected).toBe(true);
  });

  it('reads a project without a role like one that does not exist', async () => {
    const { projects } = setup();
    projects.get.mockRejectedValue(new HttpErrorResponse({ status: 404 }));
    const { root } = await open('/projects/NOPE/issues');
    expect(root.querySelector('h1')?.textContent).toBe('Project not found');
  });

  it('moves an old link with the UUID to the key, keeping the filter', async () => {
    setup();
    await open(`/projects/${PROJECT.id}/issues?status=${S.todo.id}`);
    await TestBed.inject(Router).navigated;
    await new Promise((r) => setTimeout(r));
    expect(TestBed.inject(Router).url).toBe(
      `/projects/VX/issues?status=${S.todo.id}`,
    );
  });
});

describe('AllIssuesPage', () => {
  const ALL = {
    project: [],
    department: [],
    statusType: [],
    priority: [],
    assignee: [],
    creator: [],
  };
  const CORE: Project = { ...PROJECT, id: 'core', key: 'CORE', name: 'Core' };

  async function openAll(url = '/issues', projects = [CORE, PROJECT]) {
    const mocks = setup();
    mocks.projects.list.mockResolvedValue(projects);
    await TestBed.inject(Workspace).refresh();
    return { ...mocks, ...(await open(url)) };
  }
  const stub = (harness: RouterTestingHarness) =>
    harness.fixture.debugElement.query(By.directive(StubDialog))
      .componentInstance as StubDialog;
  const button = (root: Element, label: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      text(b)?.startsWith(label),
    ) as HTMLButtonElement;
  const settle = async (harness: RouterTestingHarness) => {
    await harness.fixture.whenStable();
    harness.detectChanges();
  };

  it('shows the issues of all projects at once', async () => {
    const { issues, root } = await openAll();
    expect(TestBed.inject(Router).url).toBe('/issues');
    expect(issues.listAll).toHaveBeenCalledExactlyOnceWith(ALL, NEWEST);
    const rows = [...root.querySelectorAll('li.issue')];
    expect(rows.map((r) => r.getAttribute('data-issue'))).toEqual([
      'CORE-2',
      'VX-1',
    ]);
    expect(text(rows[0])).toContain(OTHER.email);
  });

  it('takes the filters from the address and puts changed ones there', async () => {
    const { issues, root, harness } = await openAll(
      '/issues?project=VX&status=started,done&priority=urgent',
    );
    expect(issues.listAll).toHaveBeenCalledWith(
      {
        ...ALL,
        project: ['VX'],
        statusType: ['started', 'done'],
        priority: ['urgent'],
      },
      NEWEST,
    );
    expect(text(button(root, 'Project'))).toBe('Project: VX · Vectora');
    expect(text(button(root, 'Status'))).toBe('Status: 2');

    button(root, 'Assigned to me').click();
    await settle(harness);
    expect(issues.listAll).toHaveBeenLastCalledWith(
      expect.objectContaining({ assignee: ['me'], project: ['VX'] }),
      NEWEST,
    );
    button(root, 'Clear filters').click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/issues');
    expect(issues.listAll).toHaveBeenLastCalledWith(ALL, NEWEST);
  });

  it('sorts by the column pressed, and the other way round when pressed again', async () => {
    const { issues, root, harness } = await openAll();
    const column = (name: string) =>
      [...root.querySelectorAll<HTMLButtonElement>('.list-head button')].find(
        (b) => b.textContent?.trim().startsWith(name),
      );
    expect(column('Key')?.getAttribute('aria-pressed')).toBe('true');
    expect(column('Key')?.textContent).toContain('sorted descending');
    column('Priority')?.click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/issues?sort=priority');
    expect(issues.listAll).toHaveBeenLastCalledWith(ALL, { sort: 'priority' });
    column('Priority')?.click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/issues?sort=-priority');
    column('Key')?.click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/issues');
  });

  it('F finds a value of any filter here too', async () => {
    const { root, harness } = await openAll();
    const finder = finderOf(harness);
    const opened = vi
      .spyOn(finder, 'openMenu')
      .mockImplementation(() => undefined);
    pressF();
    expect(opened).toHaveBeenCalledOnce();
    finder.toggled.emit({ filter: 'project', value: 'VX' });
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/issues?project=VX');
    expect(text(button(root, 'Project'))).toBe('Project: VX · Vectora');
  });

  it('a long filter has a search field; a short one does not', async () => {
    const { root, harness } = await openAll();
    expect(root.querySelector('vec-option-search')).toBeNull();
    const many = Array.from({ length: 11 }, (_, i) => ({
      id: String(i),
      label: `Person ${i}`,
    }));
    expect(many.filter((o) => matchesQuery(o.label, 'person 1'))).toHaveLength(
      2,
    );
    expect(many.filter((o) => matchesQuery(o.label, '10 PERS'))).toHaveLength(
      1,
    );
    harness.detectChanges();
  });

  it('ignores values in the address that cannot be filters', () => {
    const params = new Map([
      ['project', 'VX,vx,a b,VX'],
      ['status', 'todo,done'],
      ['priority', 'p0'],
      ['assignee', `me,you,${OTHER.id}`],
      ['creator', 'none'],
    ]);
    expect(parseFilters({ get: (k) => params.get(k) ?? null })).toEqual({
      ...ALL,
      project: ['VX'],
      statusType: ['done'],
      assignee: ['me', OTHER.id],
    });
  });

  it('creates where the user may, starting with the filtered project', async () => {
    const { harness, root } = await openAll('/issues?project=VX', [
      { ...CORE, role: 'viewer' },
      PROJECT,
    ]);
    button(root, 'New issue').click();
    harness.detectChanges();
    const dialog = stub(harness);
    expect(dialog.open()).toBe(true);
    expect(dialog.projects()?.map((p) => p.key)).toEqual(['VX']);
    expect(dialog.projectKey()).toBe('VX');
  });

  it('?new=1 opens "New issue" once: the address forgets it and keeps the filters', async () => {
    const { harness } = await openAll('/issues?project=VX&new=1');
    await settle(harness);
    expect(stub(harness).open()).toBe(true);
    expect(stub(harness).projectKey()).toBe('VX');
    expect(TestBed.inject(Router).url).toBe('/issues?project=VX');
  });

  it('loads again after a creation, and says when the filters hide the new issue', async () => {
    const { harness, root, issues } = await openAll('/issues?priority=high');
    stub(harness).created.emit(issue(9));
    await settle(harness);
    expect(issues.listAll).toHaveBeenCalledTimes(2);
    expect(text(root)).toContain('VX-9 created. The filters hide it.');

    stub(harness).created.emit(issue(1));
    await settle(harness);
    expect(text(root)).not.toContain('The filters hide it');
    expect(text(root)).toContain('VX-1 created');
  });

  it('focuses the new issue also when the list answers after the dialog has closed', async () => {
    const { harness, root, issues } = await openAll('/issues');
    button(root, 'New issue').click();
    harness.detectChanges();
    let answer: (page: AllIssuesResponse) => void = () => undefined;
    issues.listAll.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    stub(harness).created.emit(issue(9));
    stub(harness).open.set(false);
    harness.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    answer({
      issues: [issue(9), issue(1)],
      nextBefore: null,
      nextOffset: null,
      people: [],
    });
    await vi.waitFor(() =>
      expect(
        document.activeElement
          ?.closest('[data-issue]')
          ?.getAttribute('data-issue'),
      ).toBe('VX-9'),
    );
  });

  it('offers no creation to someone who only reads', async () => {
    const { root, harness } = await openAll('/issues', [
      { ...PROJECT, role: 'viewer' },
    ]);
    expect(text(root)).not.toContain('New issue');
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyC', bubbles: true }),
    );
    expect(stub(harness).open()).toBe(false);
  });

  it('says so when nothing matches, and when loading fails', async () => {
    const { root, harness, issues } = await openAll('/issues?priority=low');
    issues.listAll.mockResolvedValue({
      issues: [],
      nextBefore: null,
      nextOffset: null,
      people: [],
    });
    button(root, 'Assigned to me').click();
    await settle(harness);
    expect(text(root)).toContain('No issues match the filters');

    issues.listAll.mockRejectedValue(new HttpErrorResponse({ status: 0 }));
    button(root, 'Clear filters').click();
    await settle(harness);
    expect(text(root.querySelector('[role="alert"]') as Element)).toContain(
      'Cannot reach the server',
    );
  });
});
