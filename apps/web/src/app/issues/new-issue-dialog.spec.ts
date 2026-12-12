// SPDX-License-Identifier: AGPL-3.0-only
import type { Editor } from '@tiptap/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import type { Issue } from '@vectora-os/contracts';
import { IssuesApi } from './issues.api';
import { ProjectsApi } from '../projects/projects.api';
import { NewIssueDialog } from './new-issue-dialog';
import { STATUSES, ref } from './statuses.testing';

const ISSUE: Issue = {
  id: '5e1c7a2b-3d4f-4a6b-8c9d-0e1f2a3b4c5d',
  key: 'VX-7',
  projectId: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  projectKey: 'VX',
  number: 7,
  title: 'Write the docs',
  description: '',
  status: ref('todo'),
  priority: 'high',
  assigneeId: null,
  createdBy: null,
  version: 1,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedAt: '2026-12-04T09:00:00.000Z',
};

@Component({
  imports: [NewIssueDialog, TuiRoot],
  template: `<tui-root
    ><vec-new-issue-dialog
      projectKey="VX"
      [statuses]="statuses"
      [(open)]="open"
      (created)="created.push($event)"
  /></tui-root>`,
})
class Host {
  readonly open = signal(true);
  readonly statuses = STATUSES;
  readonly created: Issue[] = [];
}

const ANA = '1a2b3c4d-1c3e-4b8f-9a4e-2f6d1c0b5e91';
const BOB = '2a2b3c4d-1c3e-4b8f-9a4e-2f6d1c0b5e91';
const person = (userId: string, email: string) => ({
  userId,
  email,
  role: 'member' as const,
  inherited: false,
});
/** Ana is in every project; Bob only in VX. */
const people = vi.fn(async (key: string) =>
  key === 'VX'
    ? [person(ANA, 'ana@example.test'), person(BOB, 'bob@example.test')]
    : [person(ANA, 'ana@example.test')],
);

function setup() {
  const api = { create: vi.fn(async (): Promise<Issue> => ISSUE) };
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      { provide: IssuesApi, useValue: api },
      { provide: ProjectsApi, useValue: { people } },
    ],
  });
  const fixture = TestBed.createComponent(Host);
  return { api, fixture };
}

const dialog = () => document.querySelector('tui-dialog') as HTMLElement;

// Drafts live in sessionStorage, which outlives each test.
beforeEach(() => sessionStorage.clear());

function fill(selector: string, value: string) {
  const field = dialog().querySelector<HTMLInputElement | HTMLTextAreaElement>(
    selector,
  );
  if (!field) throw new Error(`no field ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

/** A property's chip in the dialog, found by the property's name ("Status"). */
const chip = (property: string) =>
  dialog().querySelector<HTMLButtonElement>(
    `vec-picker button[aria-label^="${property}"]`,
  ) as HTMLButtonElement;

/** What a chip shows now. */
const chipValue = (property: string) =>
  chip(property)
    .getAttribute('aria-label')
    ?.slice(property.length + 2);

/** Clicks the option with this label in the open menu. */
async function pick(
  fixture: { whenStable: () => Promise<unknown> },
  label: string,
) {
  const option = [
    ...document.querySelectorAll<HTMLElement>('[role="option"]'),
  ].find((o) => o.querySelector('.content')?.textContent?.trim() === label);
  if (!option) throw new Error(`no option ${label}`);
  option.click();
  await fixture.whenStable();
}

/** Opens a chip's menu and clicks the option with this label. */
async function choose(
  fixture: { whenStable: () => Promise<unknown> },
  property: string,
  label: string,
) {
  chip(property).click();
  await fixture.whenStable();
  await pick(fixture, label);
}

const submit = () =>
  dialog().querySelector<HTMLButtonElement>('button[type="submit"]')?.click();

describe('NewIssueDialog', () => {
  it('creates the issue with its title, description, status and priority', async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    fill('input[formcontrolname="title"]', '  Write the docs  ');
    // The editor comes right after the dialog.
    const surface = await vi.waitFor(() => {
      const found = dialog().querySelector('.ProseMirror');
      if (!found) throw new Error('no editor yet');
      return found as HTMLElement & { editor: Editor };
    });
    surface.editor.commands.setContent('Start with the API', {
      contentType: 'markdown',
    });
    await choose(fixture, 'Status', 'Todo');
    await choose(fixture, 'Priority', 'High');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'VX',
      {
        title: 'Write the docs',
        description: 'Start with the API',
        statusId: ref('todo').id,
        priority: 'high',
      },
      expect.any(String),
    );
    expect(fixture.componentInstance.created).toEqual([ISSUE]);
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it("starts in the project's default status", async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    expect(chipValue('Status')).toBe('Backlog');
    fill('input[formcontrolname="title"]', 'Default');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'VX',
      expect.objectContaining({ statusId: ref('backlog').id }),
      expect.any(String),
    );
  });

  it('refuses an empty title without asking the server', async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    submit();
    await fixture.whenStable();
    expect(api.create).not.toHaveBeenCalled();
    const title = dialog().querySelector('input[formcontrolname="title"]');
    expect(document.activeElement).toBe(title);
  });

  it('keeps the draft and the key after a failure, so a retry creates one issue', async () => {
    const { api, fixture } = setup();
    api.create.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    await fixture.whenStable();
    fill('input[formcontrolname="title"]', 'Once');
    submit();
    await fixture.whenStable();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      'Cannot reach the server',
    );
    expect(fixture.componentInstance.open()).toBe(true);
    submit();
    await fixture.whenStable();
    const [first, second] = api.create.mock.calls as unknown as [
      unknown,
      unknown,
      string,
    ][];
    expect(second[2]).toBe(first[2]);
    expect(fixture.componentInstance.created).toEqual([ISSUE]);
  });

  it('keeps the draft when the page is left, and says so when it comes back', async () => {
    const first = setup();
    await first.fixture.whenStable();
    fill('input[formcontrolname="title"]', 'Half written');
    await choose(first.fixture, 'Status', 'Todo');
    await choose(first.fixture, 'Priority', 'High');
    expect(dialog().textContent).not.toContain('Draft restored.');
    // Another page: a new dialog, nothing in memory.
    first.fixture.destroy();
    TestBed.resetTestingModule();
    const { api, fixture } = setup();
    await fixture.whenStable();
    expect(
      dialog().querySelector<HTMLInputElement>('input[formcontrolname="title"]')
        ?.value,
    ).toBe('Half written');
    expect(dialog().textContent).toContain('Draft restored.');
    expect(chipValue('Status')).toBe('Todo');
    expect(chipValue('Priority')).toBe('High');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'VX',
      expect.objectContaining({
        title: 'Half written',
        statusId: ref('todo').id,
        priority: 'high',
      }),
      expect.any(String),
    );
    // Created: nothing is kept any more.
    expect(sessionStorage.length).toBe(0);
  });

  it('discards the draft and starts over', async () => {
    const first = setup();
    await first.fixture.whenStable();
    fill('input[formcontrolname="title"]', 'Not this one');
    first.fixture.destroy();
    TestBed.resetTestingModule();
    const { fixture } = setup();
    await fixture.whenStable();
    const discard = [...dialog().querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Discard draft',
    );
    discard?.click();
    await fixture.whenStable();
    const title = dialog().querySelector<HTMLInputElement>(
      'input[formcontrolname="title"]',
    );
    expect(title?.value).toBe('');
    expect(document.activeElement).toBe(title);
    expect(dialog().textContent).not.toContain('Draft restored.');
    expect(sessionStorage.length).toBe(0);
  });

  it('with "Create more", stays open and empty for the next issue', async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    const more = dialog().querySelector<HTMLInputElement>('input[tuiSwitch]');
    expect(more?.disabled).toBe(false);
    more?.click();
    await choose(fixture, 'Priority', 'High');
    fill('input[formcontrolname="title"]', 'First of many');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.open()).toBe(true);
    expect(fixture.componentInstance.created).toEqual([ISSUE]);
    const title = dialog().querySelector<HTMLInputElement>(
      'input[formcontrolname="title"]',
    );
    expect(title?.value).toBe('');
    expect(document.activeElement).toBe(title);
    // The properties stay for the next one.
    expect(chipValue('Priority')).toBe('High');
    expect(dialog().querySelector('[aria-live="polite"]')?.textContent).toBe(
      'VX-7 created',
    );
    expect(sessionStorage.length).toBe(0);
  });

  it('is named by its heading, under the project as a breadcrumb', async () => {
    const { fixture } = setup();
    await fixture.whenStable();
    const name = document.getElementById(
      dialog().closest('[role="dialog"]')?.getAttribute('aria-labelledby') ??
        '',
    );
    expect(name?.textContent?.trim()).toBe('New issue');
    expect(dialog().querySelector('.crumbs')?.textContent).toContain('VX');
  });

  it('assigns the issue to a person of the project, with A and a digit too', async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    await vi.waitFor(() => expect(people).toHaveBeenCalledWith('VX'));
    expect(chipValue('Assignee')).toBe('Unassigned');
    chip('Priority').dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true }),
    );
    await fixture.whenStable();
    const menu = await vi.waitFor(() => {
      const found = document.querySelector<HTMLInputElement>(
        'input[role="combobox"]',
      );
      if (!found) throw new Error('no menu yet');
      return found;
    });
    expect(menu.placeholder).toBe('Assign to…');
    menu.dispatchEvent(
      new KeyboardEvent('keydown', { key: '2', bubbles: true }),
    );
    await fixture.whenStable();
    expect(chipValue('Assignee')).toBe('bob@example.test');
    fill('input[formcontrolname="title"]', 'For Bob');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'VX',
      expect.objectContaining({ assigneeId: BOB }),
      expect.any(String),
    );
  });

  it('sends no assignee when the issue stays unassigned', async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    fill('input[formcontrolname="title"]', 'Nobody yet');
    submit();
    await fixture.whenStable();
    expect((api.create.mock.calls[0] as unknown[])[1]).not.toHaveProperty(
      'assigneeId',
    );
  });

  it('keeps the assignee in the draft', async () => {
    const first = setup();
    await first.fixture.whenStable();
    await vi.waitFor(() => expect(people).toHaveBeenCalled());
    await choose(first.fixture, 'Assignee', 'ana@example.test');
    fill('input[formcontrolname="title"]', 'Ana later');
    first.fixture.destroy();
    TestBed.resetTestingModule();
    const { fixture } = setup();
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(chipValue('Assignee')).toBe('ana@example.test'),
    );
  });

  it('opens status and priority with S and P, but not while typing the title', async () => {
    const { fixture } = setup();
    await fixture.whenStable();
    const press = (target: Element, code: string) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          code,
          key: code.at(-1)?.toLowerCase(),
          bubbles: true,
        }),
      );
    press(dialog().querySelector('input[data-title]') as Element, 'KeyS');
    await fixture.whenStable();
    expect(document.querySelector('[role="listbox"]')).toBeNull();

    press(chip('Priority'), 'KeyS');
    await fixture.whenStable();
    expect(
      document.querySelector('[role="listbox"]')?.getAttribute('aria-label'),
    ).toBe('Status');
  });

  it('takes a priority by its digit in the menu', async () => {
    const { api, fixture } = setup();
    await fixture.whenStable();
    chip('Priority').click();
    await fixture.whenStable();
    const field = await vi.waitFor(() => {
      const found = document.querySelector<HTMLInputElement>(
        'input[role="combobox"]',
      );
      if (!found) throw new Error('no menu yet');
      return found;
    });
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: '1', bubbles: true }),
    );
    await fixture.whenStable();
    expect(chipValue('Priority')).toBe('Urgent');
    fill('input[formcontrolname="title"]', 'Now');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'VX',
      expect.objectContaining({ priority: 'urgent' }),
      expect.any(String),
    );
  });
});

@Component({
  imports: [NewIssueDialog, TuiRoot],
  template: `<tui-root
    ><vec-new-issue-dialog
      [projectKey]="start()"
      [projects]="projects"
      [(open)]="open"
  /></tui-root>`,
})
class ChoiceHost {
  readonly start = signal<string | null>(null);
  readonly open = signal(true);
  readonly projects = ['VX', 'CORE'].map((key) => ({
    id: key,
    key,
    name: `Project ${key}`,
    description: '',
    version: 1,
    updatedAt: ISSUE.updatedAt,
  }));
}

describe('NewIssueDialog on a page of many projects', () => {
  const field = (name: string) =>
    dialog().querySelector<HTMLInputElement>(
      `input[formcontrolname="${name}"]`,
    ) as HTMLInputElement;

  async function open(start: string | null = null) {
    const api = {
      create: vi.fn(async (): Promise<Issue> => ISSUE),
      statuses: vi.fn(async (key: string) =>
        STATUSES.map((s) => ({ ...s, id: `${key}-${s.id}` })),
      ),
    };
    TestBed.configureTestingModule({
      providers: [
        provideTaiga(),
        { provide: IssuesApi, useValue: api },
        { provide: ProjectsApi, useValue: { people } },
      ],
    });
    const fixture = TestBed.createComponent(ChoiceHost);
    fixture.componentInstance.start.set(start);
    await fixture.whenStable();
    return { api, fixture };
  }

  it('asks which project, and creates nothing until one is chosen', async () => {
    const { api, fixture } = await open();
    // The dialog's own focus comes first, with a delay.
    await vi.waitFor(() => expect(document.activeElement).toBe(field('title')));
    fill('input[formcontrolname="title"]', 'Where to');
    submit();
    await fixture.whenStable();
    expect(api.create).not.toHaveBeenCalled();
    // The project's menu opens, with its field focused.
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('placeholder')).toBe(
        'Choose a project…',
      ),
    );

    await pick(fixture, 'CORE · Project CORE');
    expect(api.statuses).toHaveBeenCalledWith('CORE');
    await vi.waitFor(() => expect(chipValue('Status')).toBe('Backlog'));
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'CORE',
      expect.objectContaining({
        title: 'Where to',
        statusId: `CORE-${ref('backlog').id}`,
      }),
      expect.any(String),
    );
  });

  it('lets an assignee go who is not in the project chosen next', async () => {
    const { api, fixture } = await open('VX');
    await vi.waitFor(() => expect(people).toHaveBeenCalledWith('VX'));
    await choose(fixture, 'Assignee', 'bob@example.test');
    await choose(fixture, 'Project', 'CORE · Project CORE');
    await vi.waitFor(() => expect(people).toHaveBeenCalledWith('CORE'));
    await vi.waitFor(() => expect(chipValue('Assignee')).toBe('Unassigned'));
    // Ana is in both: she stays.
    await choose(fixture, 'Assignee', 'ana@example.test');
    await choose(fixture, 'Project', 'VX · Project VX');
    await vi.waitFor(() => expect(people).toHaveBeenLastCalledWith('VX'));
    expect(chipValue('Assignee')).toBe('ana@example.test');
    fill('input[formcontrolname="title"]', 'Stays with Ana');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'VX',
      expect.objectContaining({ assigneeId: ANA }),
      expect.any(String),
    );
  });

  it('starts with the project of the page; another one brings its own statuses', async () => {
    const { api, fixture } = await open('VX');
    await vi.waitFor(() => expect(chipValue('Status')).toBe('Backlog'));
    expect(chipValue('Project')).toBe('VX · Project VX');
    await choose(fixture, 'Status', 'Todo');
    await choose(fixture, 'Project', 'CORE · Project CORE');
    fill('input[formcontrolname="title"]', 'Moved');
    submit();
    await fixture.whenStable();
    expect(api.create).toHaveBeenCalledWith(
      'CORE',
      expect.objectContaining({ statusId: `CORE-${ref('backlog').id}` }),
      expect.any(String),
    );
  });
});
