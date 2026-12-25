// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import {
  type ActivatedRouteSnapshot,
  Router,
  type RouterStateSnapshot,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';
import type { Department, Project, ProjectRole } from '@vectora-os/contracts';
import { PageCommands } from '../command-palette/page-commands';
import { ProjectsApi } from '../projects/projects.api';
import { DepartmentPage } from './department.page';
import { DepartmentsApi } from './departments.api';
import { departmentOwner } from './departments.routes';
import { Workspace } from './workspace';

const ENG: Department = {
  id: '1b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  key: 'ENG',
  name: 'Engineering',
  description: 'Builds it',
  version: 1,
  updatedAt: '2026-12-04T09:00:00.000Z',
  role: 'owner',
};
const project = (key: string, inside: boolean): Project => ({
  id: key,
  key,
  name: `Project ${key}`,
  description: '',
  version: 1,
  updatedAt: ENG.updatedAt,
  role: 'owner',
  department: inside ? { id: ENG.id, key: ENG.key, name: ENG.name } : null,
});

function setup(role: ProjectRole) {
  const departments = {
    get: vi.fn(async (): Promise<Department> => ({ ...ENG, role })),
    members: vi.fn(async () => [
      { userId: 'u', email: 'ana@example.test', role, version: 1 },
    ]),
    update: vi.fn(async (): Promise<Department> => ({
      ...ENG,
      role,
      name: 'Platform',
      version: 2,
    })),
    progress: vi.fn(
      async () =>
        new Map([
          [
            'VX',
            { backlog: 1, unstarted: 0, started: 0, done: 1, canceled: 0 },
          ],
        ]),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter([]),
      { provide: DepartmentsApi, useValue: departments },
      {
        provide: Workspace,
        useValue: { refresh: vi.fn(async () => undefined) },
      },
      {
        provide: ProjectsApi,
        useValue: {
          list: vi.fn(async () => [
            project('VX', true),
            project('SOLO', false),
          ]),
        },
      },
    ],
  });
  const navigate = vi
    .spyOn(TestBed.inject(Router), 'navigate')
    .mockResolvedValue(true);
  return { departments, navigate };
}

async function render(ref = 'ENG') {
  const fixture = TestBed.createComponent(DepartmentPage);
  fixture.componentRef.setInput('departmentRef', ref);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    root,
    text: () => root.textContent?.replace(/\s+/g, ' ') ?? '',
  };
}

const press = (code: string) =>
  document.dispatchEvent(new KeyboardEvent('keydown', { code }));

describe('DepartmentPage', () => {
  it('shows its own projects with progress, and its members', async () => {
    setup('viewer');
    const { root, text } = await render();
    expect(root.querySelector('h1')?.textContent).toBe('Engineering');
    expect(TestBed.inject(Title).getTitle()).toBe(
      'ENG Engineering · Vectora OS',
    );
    expect(
      [...root.querySelectorAll('[data-project]')].map((r) =>
        r.getAttribute('data-project'),
      ),
    ).toEqual(['VX']);
    expect(text()).toContain('1 of 2 done');
    expect(text()).toContain('ana@example.test');
    expect(text()).toContain('Viewer');
  });

  it('lets only an owner create projects: button, key and palette', async () => {
    for (const role of ['viewer', 'member', 'maintainer', 'owner'] as const) {
      TestBed.resetTestingModule();
      const { navigate } = setup(role);
      const { text } = await render();
      const allowed = role === 'owner';
      expect(text().includes('New project'), role).toBe(allowed);
      expect(
        TestBed.inject(PageCommands)
          .commands()
          .map((c) => c.label),
      ).toEqual(allowed ? ['New project in ENG'] : []);
      press('KeyC');
      expect(navigate.mock.calls, role).toEqual(
        allowed ? [[['/departments', 'ENG', 'projects', 'new']]] : [],
      );
    }
  });

  it('lets only an owner change the name and description in place', async () => {
    for (const role of ['viewer', 'member', 'maintainer'] as const) {
      TestBed.resetTestingModule();
      setup(role);
      const { root, fixture } = await render();
      expect(root.querySelector('[data-edit]'), role).toBeNull();
      press('KeyE');
      await fixture.whenStable();
      expect(root.querySelector('input[data-name]'), role).toBeNull();
    }
    TestBed.resetTestingModule();
    const { departments } = setup('owner');
    const { root, fixture } = await render();
    press('KeyE');
    await fixture.whenStable();
    const field = root.querySelector<HTMLInputElement>('input[data-name]');
    expect(document.activeElement).toBe(field);
    if (field) {
      field.value = 'Platform';
      field.dispatchEvent(new Event('input'));
    }
    field?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    expect(departments.update).toHaveBeenCalledWith(
      ENG.id,
      { name: 'Platform', expectedVersion: 1 },
      expect.any(String),
    );
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Platform');
    expect(TestBed.inject(Title).getTitle()).toBe('ENG Platform · Vectora OS');
  });

  it('on a version conflict offers a reload instead of overwriting', async () => {
    const { departments } = setup('owner');
    const { root, fixture, text } = await render();
    root.querySelector<HTMLButtonElement>('[data-edit="description"]')?.click();
    await fixture.whenStable();
    const field = root.querySelector<HTMLTextAreaElement>(
      'textarea[data-description]',
    );
    if (field) {
      field.value = 'Mine';
      field.dispatchEvent(new Event('input'));
    }
    departments.update.mockRejectedValueOnce(
      new HttpErrorResponse({
        status: 409,
        error: { statusCode: 409, code: 'VERSION_CONFLICT' },
      }),
    );
    field?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }),
    );
    await fixture.whenStable();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'Someone changed this department',
    );
    departments.get.mockResolvedValueOnce({
      ...ENG,
      description: 'Theirs',
      version: 2,
    });
    [...root.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Reload')
      ?.click();
    await fixture.whenStable();
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector('textarea[data-description]')).toBeNull();
    expect(text()).toContain('Theirs');
  });

  it('shows its key in the address after another spelling', async () => {
    const { navigate } = setup('viewer');
    await render('eng');
    expect(navigate).toHaveBeenCalledWith(['/departments', 'ENG'], {
      replaceUrl: true,
    });
  });

  it('reads a department without a role like one that does not exist', async () => {
    const { departments } = setup('viewer');
    departments.get.mockRejectedValue(new HttpErrorResponse({ status: 404 }));
    const { root } = await render('NOPE');
    expect(root.querySelector('h1')?.textContent).toBe('Department not found');
  });
});

describe('departmentOwner', () => {
  const run = () =>
    TestBed.runInInjectionContext(() =>
      departmentOwner(
        {
          paramMap: convertToParamMap({ departmentRef: 'ENG' }),
        } as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
      ),
    );

  it('lets an owner in and sends others to the department', async () => {
    setup('owner');
    expect(await run()).toBe(true);
    TestBed.resetTestingModule();
    setup('maintainer');
    expect(String(await run())).toBe('/departments/ENG');
  });
});
