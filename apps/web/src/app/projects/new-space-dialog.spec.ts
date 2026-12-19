// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import type { CurrentUser, Project } from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { DepartmentsApi } from '../departments/departments.api';
import { Workspace } from '../departments/workspace';
import { KEY_CHECK_DELAY_MS, NewSpaceDialog } from './new-space-dialog';
import { ProjectsApi } from './projects.api';

const ADMIN: CurrentUser = {
  id: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'admin@example.test',
  instanceAdmin: true,
};

const PROJECT = { key: 'MB' } as Project;

@Component({
  imports: [NewSpaceDialog, TuiRoot],
  template: `<tui-root
    ><vec-new-space-dialog
      [departmentKey]="department()"
      [kind]="kind()"
      [(open)]="open"
      (cancelled)="cancels = cancels + 1"
  /></tui-root>`,
})
class Host {
  readonly kind = input<'project' | 'department'>('project');
  readonly department = signal<string | null>(null);
  readonly open = signal(true);
  cancels = 0;
}

/** Keys taken on this instance, as the server would say. */
let taken: Set<string>;

async function render(kind: 'project' | 'department' = 'project') {
  taken = new Set(['MB', 'MB2', 'ENG']);
  const projects = {
    keyAvailable: vi.fn(async (key: string) => !taken.has(key)),
    create: vi.fn(async (): Promise<Project> => PROJECT),
  };
  const departments = {
    create: vi.fn(async () => ({ key: 'OPS' })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter([]),
      { provide: ProjectsApi, useValue: projects },
      { provide: DepartmentsApi, useValue: departments },
      {
        provide: Workspace,
        useValue: { refresh: vi.fn(async () => undefined) },
      },
      { provide: AuthService, useValue: { user: signal(ADMIN) } },
    ],
  });
  const navigate = vi
    .spyOn(TestBed.inject(Router), 'navigate')
    .mockResolvedValue(true);
  const fixture = TestBed.createComponent(Host);
  fixture.componentRef.setInput('kind', kind);
  await fixture.whenStable();
  return { fixture, projects, departments, navigate };
}

const dialog = () => document.querySelector('tui-dialog') as HTMLElement;
const field = (name: string) =>
  dialog().querySelector<HTMLInputElement>(
    `[formcontrolname="${name}"]`,
  ) as HTMLInputElement;
const type = (name: string, value: string) => {
  field(name).value = value;
  field(name).dispatchEvent(new Event('input'));
};
const keyState = () =>
  dialog().querySelector('.key-state')?.textContent?.trim() ?? '';
const submit = async (fixture: { whenStable: () => Promise<unknown> }) => {
  dialog().querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await fixture.whenStable();
};

describe('NewSpaceDialog', () => {
  beforeEach(() =>
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }),
  );
  afterEach(() => vi.useRealTimers());

  async function settle(fixture: { whenStable: () => Promise<unknown> }) {
    await vi.advanceTimersByTimeAsync(KEY_CHECK_DELAY_MS + 10);
    await fixture.whenStable();
  }

  it('suggests the key from the name, and the next free one when it is taken', async () => {
    const { fixture, projects } = await render();
    expect(
      dialog().closest('[role="dialog"]')?.getAttribute('aria-labelledby'),
    ).toBeTruthy();
    type('name', 'Messenger beta');
    expect(field('key').value).toBe('MB');
    await fixture.whenStable();
    expect(keyState()).toBe('Checking the key…');
    await settle(fixture);
    // MB and MB2 are taken: MB3 it is.
    expect(projects.keyAvailable.mock.calls.map(([k]) => k)).toEqual([
      'MB',
      'MB2',
      'MB3',
    ]);
    expect(field('key').value).toBe('MB3');
    expect(keyState()).toBe('MB3 is free: issues will be MB3-1, MB3-2, …');
  });

  it('keeps a key that was typed, and says when it is taken', async () => {
    const { fixture } = await render();
    type('name', 'Vectora');
    type('key', 'mb');
    expect(field('key').value).toBe('MB');
    type('name', 'Vectora core');
    expect(field('key').value).toBe('MB');
    await settle(fixture);
    expect(keyState()).toBe('MB is taken by another project or department.');
    expect(
      dialog().querySelector('#space-key-state')?.getAttribute('aria-live'),
    ).toBe('polite');
  });

  it('checks the key with the contract rule before calling the server', async () => {
    const { fixture, projects } = await render();
    type('name', 'Vectora');
    type('key', '1x');
    await settle(fixture);
    expect(keyState()).toBe('');
    await submit(fixture);
    expect(projects.create).not.toHaveBeenCalled();
    expect(dialog().querySelector('#space-key-error')?.textContent).toContain(
      'starting with a letter',
    );
  });

  it('creates a project in a department and opens it', async () => {
    const { fixture, projects, navigate } = await render();
    fixture.componentInstance.department.set('eng');
    await fixture.whenStable();
    expect(dialog().querySelector('.heading')?.textContent).toBe(
      'New project in ENG',
    );
    type('name', '  Billing ');
    type('description', 'Invoices');
    await settle(fixture);
    await submit(fixture);
    expect(projects.create).toHaveBeenCalledWith(
      {
        key: 'BIL',
        name: 'Billing',
        description: 'Invoices',
        departmentKey: 'ENG',
      },
      expect.any(String),
    );
    expect(navigate).toHaveBeenCalledWith(['/projects', 'MB']);
  });

  it('returns to the list when the owner is someone else', async () => {
    const { fixture, navigate } = await render();
    type('name', 'Acme');
    type('ownerEmail', 'lead@example.test');
    await settle(fixture);
    await submit(fixture);
    expect(navigate).toHaveBeenCalledWith(['/projects'], {
      state: { createdKey: 'MB', ownerEmail: 'lead@example.test' },
    });
  });

  it('retries a failed create with the same idempotency key', async () => {
    const { fixture, projects } = await render();
    type('name', 'Vectora');
    await settle(fixture);
    projects.create.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    await submit(fixture);
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      'Cannot reach the server',
    );
    await submit(fixture);
    const [[, first], [, second]] = projects.create.mock.calls as unknown as [
      unknown,
      string,
    ][];
    expect(second).toBe(first);
  });

  it('says at the key when it was taken meanwhile', async () => {
    const { fixture, projects } = await render();
    // The window's own focus on the name comes first, with a delay: it must not take focus back.
    await vi.waitFor(() => expect(document.activeElement).toBe(field('name')));
    type('name', 'Vectora');
    await settle(fixture);
    projects.create.mockRejectedValueOnce(
      new HttpErrorResponse({
        status: 409,
        error: { statusCode: 409, code: 'PROJECT_KEY_TAKEN' },
      }),
    );
    await submit(fixture);
    expect(keyState()).toBe('VEC is taken by another project or department.');
    expect(document.activeElement).toBe(field('key'));
  });

  it('is a cancel when closed without creating, and not when it created', async () => {
    const first = await render();
    first.fixture.componentInstance.open.set(false);
    await first.fixture.whenStable();
    expect(first.fixture.componentInstance.cancels).toBe(1);
    first.fixture.destroy();
    TestBed.resetTestingModule();

    const { fixture } = await render();
    type('name', 'Vectora');
    await settle(fixture);
    await submit(fixture);
    expect(fixture.componentInstance.open()).toBe(false);
    expect(fixture.componentInstance.cancels).toBe(0);
  });

  it('creates a department the same way', async () => {
    const { fixture, departments, navigate } = await render('department');
    expect(dialog().querySelector('.heading')?.textContent).toBe(
      'New department',
    );
    type('name', 'Operations');
    await settle(fixture);
    expect(keyState()).toBe('OPE is free.');
    await submit(fixture);
    expect(departments.create).toHaveBeenCalledWith(
      { key: 'OPE', name: 'Operations', description: '' },
      expect.any(String),
    );
    expect(navigate).toHaveBeenCalledWith(['/departments', 'OPS']);
  });
});
