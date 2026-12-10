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
  return { root, text: () => root.textContent?.replace(/\s+/g, ' ') ?? '' };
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
