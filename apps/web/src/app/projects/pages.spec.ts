// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';
import type {
  CurrentUser,
  ProjectPerson,
  Project,
} from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { IssuesApi } from '../issues/issues.api';
import { STATUSES } from '../issues/statuses.testing';
import { ProjectListPage } from './project-list.page';
import { ProjectPage } from './project.page';
import { DepartmentsApi } from '../departments/departments.api';
import { ProjectsApi } from './projects.api';

const ADMIN: CurrentUser = {
  id: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'admin@example.test',
  instanceAdmin: true,
};
const PLAIN: CurrentUser = {
  id: '1a2b3c4d-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'dev@example.test',
  instanceAdmin: false,
};

const PROJECT: Project = {
  id: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  key: 'VX',
  name: 'Vectora',
  description: 'The workspace itself',
  version: 3,
  updatedAt: '2026-12-04T09:00:00.000Z',
  department: null,
  role: 'owner',
};

const member = (
  user: CurrentUser,
  role: ProjectPerson['role'],
): ProjectPerson => ({
  userId: user.id,
  email: user.email,
  role,
  inherited: false,
});

const httpError = (status: number, body: object = {}) =>
  new HttpErrorResponse({ status, error: { statusCode: status, ...body } });

function setup(user: CurrentUser = ADMIN) {
  const api = {
    list: vi.fn(async (): Promise<Project[]> => [PROJECT]),
    get: vi.fn(async (): Promise<Project> => PROJECT),
    people: vi.fn(async (): Promise<ProjectPerson[]> => [
      member(user, 'owner'),
    ]),
    create: vi.fn(async (): Promise<Project> => PROJECT),
    update: vi.fn(async (): Promise<Project> => ({
      ...PROJECT,
      name: 'Renamed',
      version: 4,
    })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter([]),
      { provide: ProjectsApi, useValue: api },
      {
        provide: IssuesApi,
        useValue: { statuses: vi.fn(async () => STATUSES) },
      },
      {
        provide: DepartmentsApi,
        useValue: { list: vi.fn(async () => []) },
      },
      { provide: AuthService, useValue: { user: signal(user) } },
    ],
  });
  const router = TestBed.inject(Router);
  const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  return { api, router, navigate };
}

function type(root: HTMLElement, selector: string, value: string) {
  const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    selector,
  );
  if (!field) throw new Error(`no field ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

const text = (root: HTMLElement) =>
  root.textContent?.replace(/\s+/g, ' ').trim();

describe('ProjectListPage', () => {
  it('lists projects with their key, name and a link', async () => {
    setup();
    const fixture = TestBed.createComponent(ProjectListPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent).toBe('Projects');
    const link = root.querySelector<HTMLAnchorElement>('.item a');
    expect(link?.textContent).toBe('Vectora');
    expect(link?.getAttribute('href')).toBe(`/${PROJECT.key}`);
    // A screen reader reads the heading as one string: key and name must not run together.
    expect(root.querySelector('.item h2')?.textContent?.trim()).toBe(
      'VX Vectora',
    );
    expect(text(root)).toContain('The workspace itself');
  });

  it('offers "New project" to an instance admin only', async () => {
    setup(PLAIN);
    const fixture = TestBed.createComponent(ProjectListPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(text(root)).not.toContain('New project');
  });

  it('copies the keys of the selected projects', async () => {
    const { api } = setup();
    api.list.mockResolvedValue([
      PROJECT,
      { ...PROJECT, id: 'f1a2b3c4-0000-4000-8000-000000000002', key: 'CORE' },
    ]);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const fixture = TestBed.createComponent(ProjectListPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    for (const box of root.querySelectorAll<HTMLInputElement>('.select')) {
      box.click();
    }
    await fixture.whenStable();
    expect(root.querySelector('[role="region"]')?.textContent).toContain(
      '2 selected',
    );
    [...root.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Copy keys'))
      ?.click();
    await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith('VX, CORE');
    expect(text(root)).toContain('Copied 2 keys');
  });

  it('shows when each project changed', async () => {
    setup();
    const fixture = TestBed.createComponent(ProjectListPage);
    await fixture.whenStable();
    const time = (fixture.nativeElement as HTMLElement).querySelector(
      '.item time',
    );
    expect(time?.getAttribute('datetime')).toBe(PROJECT.updatedAt);
    expect(time?.textContent).toMatch(/^\s*Updated \S/);
  });

  it('announces the load while it runs', async () => {
    const { api } = setup();
    api.list.mockReturnValue(new Promise(() => undefined));
    const fixture = TestBed.createComponent(ProjectListPage);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="status"]')?.textContent).toContain(
      'Loading projects',
    );
  });

  it('offers an admin with no projects the first step', async () => {
    const { api } = setup();
    api.list.mockResolvedValue([]);
    const fixture = TestBed.createComponent(ProjectListPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h2')?.textContent).toBe('No projects yet');
    expect(text(root)).toContain('Create the first one');
    expect(text(root)).toContain('New project');
  });

  it('tells a user without projects whom to ask', async () => {
    const { api } = setup(PLAIN);
    api.list.mockResolvedValue([]);
    const fixture = TestBed.createComponent(ProjectListPage);
    await fixture.whenStable();
    expect(text(fixture.nativeElement)).toContain('Ask an instance admin');
  });

  it('shows a failed load with a retry', async () => {
    const { api } = setup();
    api.list.mockRejectedValueOnce(httpError(0));
    const fixture = TestBed.createComponent(ProjectListPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'Cannot reach the server',
    );
    root.querySelector<HTMLButtonElement>('button')?.click();
    await fixture.whenStable();
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.item')).not.toBeNull();
  });

  it('says where a project created for someone else went', async () => {
    const { router } = setup();
    Object.defineProperty(router, 'currentNavigation', {
      value: () => ({
        extras: {
          state: { createdKey: 'ACME', ownerEmail: 'lead@example.test' },
        },
      }),
    });
    const fixture = TestBed.createComponent(ProjectListPage);
    await fixture.whenStable();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[role="status"]')
        ?.textContent,
    ).toContain('Project ACME created; its owner is lead@example.test');
  });
});

describe('ProjectPage', () => {
  async function render(user = ADMIN, ref = PROJECT.key) {
    const ctx = setup(user);
    const fixture = TestBed.createComponent(ProjectPage);
    fixture.componentRef.setInput('projectId', ref);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const click = async (name: string) => {
      const button = [...root.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === name,
      );
      if (!button) throw new Error(`no button ${name}`);
      button.click();
      await fixture.whenStable();
    };
    return { ...ctx, fixture, root, click };
  }

  it('puts the key in the address when opened by an old UUID link', async () => {
    setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
    const fixture = TestBed.createComponent(ProjectPage);
    fixture.componentRef.setInput('projectId', PROJECT.id);
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/projects', 'VX'], {
      replaceUrl: true,
    });
  });

  it('shows the project, its members and sets the title', async () => {
    const { root } = await render();
    expect(text(root.querySelector('h1') as HTMLElement)).toBe('Vectora');
    // The key stands over the name, where the "Project" label was.
    expect(text(root.querySelector('.eyebrow') as HTMLElement)).toBe(
      'Project key VX',
    );
    expect(text(root)).toContain('The workspace itself');
    expect(root.querySelector('.member')?.textContent).toContain(
      'admin@example.test',
    );
    expect(root.querySelector('.member')?.textContent).toContain('Owner');
    expect(TestBed.inject(Title).getTitle()).toBe('VX Vectora · Vectora OS');
  });

  it('shows what the key means for issues and when the project changed', async () => {
    const { root } = await render();
    const facts = Object.fromEntries(
      [...root.querySelectorAll('.fact')].map((f) => [
        f.querySelector('dt')?.textContent?.trim(),
        text(f.querySelector('dd') as HTMLElement),
      ]),
    );
    expect(facts['Key']).toBe('VX');
    expect(facts['Issue keys']).toBe('VX-1, VX-2, …');
    expect(root.querySelector('.fact time')?.getAttribute('datetime')).toBe(
      PROJECT.updatedAt,
    );
  });

  it('lets only an owner edit, in place', async () => {
    const { api } = setup(PLAIN);
    api.people.mockResolvedValue([
      member(ADMIN, 'owner'),
      member(PLAIN, 'maintainer'),
    ]);
    const fixture = TestBed.createComponent(ProjectPage);
    fixture.componentRef.setInput('projectId', PROJECT.id);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-edit]')).toBeNull();
    expect(root.querySelector('h1 button')).toBeNull();
    expect(text(root)).not.toContain('Edit');
    expect(text(root)).toContain('Maintainer');
    // E does nothing for someone who cannot edit.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }),
    );
    await fixture.whenStable();
    expect(root.querySelector('input[data-name]')).toBeNull();
  });

  it('shows the issue statuses to everyone and lets maintainers and owners change them', async () => {
    for (const [role, canChange] of [
      ['viewer', false],
      ['member', false],
      ['maintainer', true],
      ['owner', true],
    ] as const) {
      TestBed.resetTestingModule();
      const { api } = setup(PLAIN);
      api.people.mockResolvedValue([
        member(ADMIN, 'owner'),
        member(PLAIN, role),
      ]);
      const fixture = TestBed.createComponent(ProjectPage);
      fixture.componentRef.setInput('projectId', PROJECT.key);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelectorAll('.status-row')).toHaveLength(6);
      expect(
        root.querySelector('[data-status="Todo"] [data-action="name"]') !==
          null,
        role,
      ).toBe(canChange);
    }
  });

  it('says "not found" for a project the user cannot see', async () => {
    const { api } = setup();
    api.get.mockRejectedValue(httpError(404));
    api.people.mockRejectedValue(httpError(404));
    const fixture = TestBed.createComponent(ProjectPage);
    fixture.componentRef.setInput('projectId', 'nope');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent).toBe('Project not found');
    expect(TestBed.inject(Title).getTitle()).toBe(
      'Project not found · Vectora OS',
    );
  });

  it('renames in place: a click, then Enter, saves only the name at the version on screen', async () => {
    const { root, fixture, api } = await render();
    const name = root.querySelector<HTMLButtonElement>('h1 [data-edit="name"]');
    expect(name?.getAttribute('aria-keyshortcuts')).toBe('e f2');
    name?.click();
    await fixture.whenStable();
    const field = root.querySelector<HTMLInputElement>('input[data-name]');
    expect(field?.value).toBe('Vectora');
    expect(document.activeElement).toBe(field);
    type(root, 'input[data-name]', '  Renamed ');
    field?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(api.update).toHaveBeenCalledWith(
      PROJECT.id,
      { name: 'Renamed', expectedVersion: 3 },
      expect.any(String),
    );
    expect(text(root.querySelector('h1') as HTMLElement)).toBe('Renamed');
    expect(document.activeElement).toBe(
      root.querySelector('h1 [data-edit="name"]'),
    );
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toBe(
      'Changes saved.',
    );
    expect(TestBed.inject(Title).getTitle()).toBe('VX Renamed · Vectora OS');
  });

  it('F2 edits the name; Escape puts it back, an emptied name is refused', async () => {
    const { root, fixture, api } = await render();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'F2', bubbles: true }),
    );
    await fixture.whenStable();
    const field = () =>
      root.querySelector<HTMLInputElement>('input[data-name]');
    type(root, 'input[data-name]', '   ');
    field()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(field()?.getAttribute('aria-invalid')).toBe('true');
    expect(text(root)).toContain('Required');
    field()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await fixture.whenStable();
    expect(field()).toBeNull();
    expect(text(root.querySelector('h1') as HTMLElement)).toBe('Vectora');
    expect(api.update).not.toHaveBeenCalled();
  });

  it('changes the description in place; leaving it saves, the same text sends nothing', async () => {
    const { root, fixture, api } = await render();
    const view = root.querySelector<HTMLButtonElement>(
      '[data-edit="description"]',
    );
    expect(text(view as HTMLElement)).toBe('The workspace itself');
    view?.click();
    await fixture.whenStable();
    const field = () =>
      root.querySelector<HTMLTextAreaElement>('textarea[data-description]');
    expect(field()?.value).toBe('The workspace itself');
    field()?.dispatchEvent(new FocusEvent('blur'));
    await fixture.whenStable();
    expect(api.update).not.toHaveBeenCalled();
    expect(field()).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-edit="description"]')?.click();
    await fixture.whenStable();
    api.update.mockResolvedValueOnce({
      ...PROJECT,
      description: 'Line one\nLine two',
      version: 4,
    });
    type(root, 'textarea[data-description]', 'Line one\nLine two');
    field()?.dispatchEvent(new FocusEvent('blur'));
    await fixture.whenStable();
    expect(api.update).toHaveBeenCalledWith(
      PROJECT.id,
      { description: 'Line one\nLine two', expectedVersion: 3 },
      expect.any(String),
    );
    expect(field()).toBeNull();
  });

  it('offers "Add a description" to an owner when there is none', async () => {
    const { api } = setup();
    api.get.mockResolvedValue({ ...PROJECT, description: '' });
    const fixture = TestBed.createComponent(ProjectPage);
    fixture.componentRef.setInput('projectId', PROJECT.key);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const add = root.querySelector<HTMLButtonElement>(
      '[data-edit="description"]',
    );
    expect(text(add as HTMLElement)).toBe('Add a description…');
    add?.click();
    await fixture.whenStable();
    expect(document.activeElement).toBe(
      root.querySelector('textarea[data-description]'),
    );
  });

  it('keeps what was typed when saving fails, and says why', async () => {
    const { root, fixture, api } = await render();
    root.querySelector<HTMLButtonElement>('[data-edit="name"]')?.click();
    await fixture.whenStable();
    api.update.mockRejectedValueOnce(httpError(0));
    type(root, 'input[data-name]', 'Mine');
    root
      .querySelector('input[data-name]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'Cannot reach the server',
    );
    expect(
      root.querySelector<HTMLInputElement>('input[data-name]')?.value,
    ).toBe('Mine');
  });

  it('on a version conflict offers a reload instead of overwriting', async () => {
    const { root, fixture, click, api } = await render();
    root.querySelector<HTMLButtonElement>('[data-edit="name"]')?.click();
    await fixture.whenStable();
    type(root, 'input[data-name]', 'Mine');
    api.update.mockRejectedValueOnce(
      httpError(409, { code: 'VERSION_CONFLICT', currentVersion: 4 }),
    );
    root
      .querySelector('input[data-name]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'Someone changed this project',
    );
    api.get.mockResolvedValueOnce({ ...PROJECT, name: 'Theirs', version: 4 });
    await click('Reload');
    expect(root.querySelector('input[data-name]')).toBeNull();
    expect(text(root.querySelector('h1') as HTMLElement)).toBe('Theirs');
    expect(root.querySelector('[role="alert"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-edit="name"]')?.click();
    await fixture.whenStable();
    type(root, 'input[data-name]', 'Mine');
    root
      .querySelector('input[data-name]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(api.update).toHaveBeenLastCalledWith(
      PROJECT.id,
      { name: 'Mine', expectedVersion: 4 },
      expect.any(String),
    );
  });
});
