// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  type Type,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { By, Title } from '@angular/platform-browser';
import {
  Router,
  provideRouter,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTaiga } from '@taiga-ui/core';
import type {
  AllDocumentsResponse,
  CurrentUser,
  Document,
  DocumentVersionListResponse,
  Project,
  ProjectPerson,
} from '@vectora-os/contracts';
import { AuthService } from '../auth/auth.service';
import { DepartmentsApi } from '../departments/departments.api';
import { Workspace } from '../departments/workspace';
import { ProjectsApi } from '../projects/projects.api';
import {
  DocumentConflictDialog,
  DocumentDeleteDialog,
} from './document-dialogs';
import { DocumentForm } from './document-form';
import { DocumentNewPage } from './document-new.page';
import { DocumentPage } from './document.page';
import { DocumentsApi } from './documents.api';
import { DocumentsPage } from './documents.page';

const ME: CurrentUser = {
  id: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'dev@example.test',
  instanceAdmin: false,
};
const PROJECT: Project = {
  id: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  key: 'VX',
  name: 'Vectora',
  description: '',
  version: 1,
  updatedAt: '2026-12-04T09:00:00.000Z',
  department: null,
  role: 'member',
};
const doc = (number: number, extra: Partial<Document> = {}): Document => ({
  id: `5e1c7a2b-3d4f-4a6b-8c9d-${String(number).padStart(12, '0')}`,
  key: `VX-DOC-${number}`,
  projectId: PROJECT.id,
  projectKey: 'VX',
  number,
  title: `Plan ${number}`,
  body: '# Hello',
  version: 2,
  createdBy: ME.id,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedBy: ME.id,
  updatedAt: '2026-12-04T09:00:00.000Z',
  deletedAt: null,
  ...extra,
});
const version = (n: number, restoredFrom: number | null = null) => ({
  version: n,
  title: 'Plan 7',
  restoredFrom,
  createdBy: ME.id,
  createdAt: '2026-12-04T09:00:00.000Z',
});

const text = (root: Element | null | undefined) =>
  root?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

@Component({ template: '' })
class Blank {}

/** The dialogs without Taiga's portal, which needs `tui-root`. */
@Component({ selector: 'vec-document-delete-dialog', template: '' })
class StubDelete {
  readonly open = model(false);
  readonly documentKey = input.required<string>();
  readonly busy = input(false);
  readonly confirmed = output();
}
@Component({ selector: 'vec-document-conflict-dialog', template: '' })
class StubConflict {
  readonly open = model(false);
  readonly documentKey = input.required<string>();
  readonly mine = output();
  readonly theirs = output();
}

async function setup(role: Project['role'] = 'member', projects = [PROJECT]) {
  const api = {
    listAll: vi.fn(async (): Promise<AllDocumentsResponse> => ({
      documents: [doc(7), doc(3, { updatedBy: null })],
      nextBefore: null,
      people: [{ userId: ME.id, email: ME.email }],
    })),
    get: vi.fn(async (): Promise<Document> => doc(7)),
    create: vi.fn(async (): Promise<Document> => doc(8)),
    update: vi.fn(async (): Promise<Document> =>
      doc(7, { title: 'Better', version: 3 }),
    ),
    delete: vi.fn(async () => undefined),
    undelete: vi.fn(async (): Promise<Document> => doc(7)),
    restore: vi.fn(async (): Promise<Document> => doc(7, { version: 3 })),
    versions: vi.fn(async (): Promise<DocumentVersionListResponse> => ({
      versions: [version(2), version(1)],
      nextBefore: null,
    })),
    version: vi.fn(async () => ({ ...version(1), body: 'old text' })),
    issuesOf: vi.fn(async () => []),
  };
  const projectsApi = {
    list: vi.fn(async () => projects.map((p) => ({ ...p, role }))),
    people: vi.fn(async (): Promise<ProjectPerson[]> => [
      {
        userId: ME.id,
        email: ME.email,
        role: role ?? 'viewer',
        inherited: false,
      },
    ]),
  };
  TestBed.overrideComponent(DocumentPage, {
    remove: { imports: [DocumentDeleteDialog, DocumentConflictDialog] },
    add: { imports: [StubDelete, StubConflict] },
  });
  TestBed.configureTestingModule({
    deferBlockBehavior: DeferBlockBehavior.Playthrough,
    providers: [
      provideTaiga(),
      provideRouter(
        [
          { path: 'documents', component: DocumentsPage },
          { path: 'documents/new', component: DocumentNewPage },
          { path: 'documents/:documentRef', component: DocumentPage },
          { path: '**', component: Blank },
        ],
        withComponentInputBinding({ queryParams: false }),
      ),
      { provide: DocumentsApi, useValue: api },
      { provide: ProjectsApi, useValue: projectsApi },
      { provide: DepartmentsApi, useValue: { list: async () => [] } },
      { provide: AuthService, useValue: { user: signal(ME) } },
    ],
  });
  // The page defers its editor, so its metadata comes later.
  await TestBed.compileComponents();
  return api;
}

async function open(url: string) {
  await TestBed.inject(Workspace).refresh();
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const settle = async () => {
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  await settle();
  const root = () => harness.routeNativeElement as HTMLElement;
  return {
    harness,
    settle,
    root,
    button: (label: string) =>
      [...root().querySelectorAll<HTMLElement>('button, a')].find((b) =>
        text(b).startsWith(label),
      ) as HTMLElement,
    dialog: <T>(type: Type<T>): T =>
      harness.fixture.debugElement.query(By.directive(type)).componentInstance,
    form: () =>
      harness.fixture.debugElement.query(By.directive(DocumentForm))
        ?.componentInstance as DocumentForm | undefined,
  };
}

const url = () => TestBed.inject(Router).url;
const conflict = () =>
  new HttpErrorResponse({
    status: 409,
    error: { code: 'VERSION_CONFLICT', currentVersion: 5 },
  });

describe('DocumentsPage', () => {
  it('lists the documents of all projects, with authors', async () => {
    const api = await setup();
    const { root } = await open('/documents');
    expect(api.listAll).toHaveBeenCalledExactlyOnceWith({
      project: [],
      deleted: false,
    });
    const rows = [...root().querySelectorAll('[data-document]')];
    expect(text(rows[0])).toContain('VX-DOC-7');
    expect(text(rows[0])).toContain(ME.email);
    expect(text(rows[1])).toContain('Someone');
    expect(rows[0].querySelector('a')?.getAttribute('href')).toBe(
      '/documents/VX-DOC-7',
    );
  });

  it('filters by project in the address; a new document starts there', async () => {
    const api = await setup();
    const { button } = await open('/documents?project=VX,bad key');
    expect(api.listAll).toHaveBeenCalledWith({
      project: ['VX'],
      deleted: false,
    });
    expect(button('New document').getAttribute('href')).toBe(
      '/documents/new?project=VX',
    );
  });

  it('shows the deleted ones and brings one back at its version', async () => {
    const api = await setup();
    const { button, settle, root } = await open('/documents');
    button('Deleted').click();
    await settle();
    expect(url()).toBe('/documents?deleted=true');
    expect(api.listAll).toHaveBeenLastCalledWith({
      project: [],
      deleted: true,
    });
    // It cannot be opened, only brought back.
    expect(root().querySelector('[data-document] a')).toBeNull();
    button('Bring back').click();
    await settle();
    expect(api.undelete).toHaveBeenCalledWith(
      doc(7).id,
      { expectedVersion: 2 },
      expect.any(String),
    );
    expect(text(root())).toContain('VX-DOC-7 is back');
  });

  it('offers a viewer nothing to write or bring back', async () => {
    await setup('viewer');
    const { button } = await open('/documents');
    expect(button('New document')).toBeUndefined();
    expect(button('Deleted')).toBeUndefined();
  });
});

describe('DocumentNewPage', () => {
  const OTHER = { ...PROJECT, id: 'core', key: 'CORE', name: 'Core' };

  it('asks for the project unless it is clear, and opens what it created', async () => {
    const api = await setup('member', [PROJECT, OTHER]);
    const { form, settle } = await open('/documents/new');
    form()?.submitted.emit({ title: 'T', body: 'B' });
    await settle();
    expect(api.create).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const again = await setup('member', [PROJECT, OTHER]);
    again.get.mockResolvedValue(doc(8));
    const second = await open('/documents/new?project=CORE');
    second.form()?.submitted.emit({ title: 'T', body: 'B' });
    await second.settle();
    expect(again.create).toHaveBeenCalledWith(
      'CORE',
      { title: 'T', body: 'B' },
      expect.any(String),
    );
    expect(url()).toBe('/documents/VX-DOC-8');
  });

  it('retries with the same key, so nothing is created twice', async () => {
    const api = await setup();
    api.create.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    const { form, settle, root } = await open('/documents/new');
    form()?.submitted.emit({ title: 'T', body: 'B' });
    await settle();
    expect(text(root().querySelector('[role="alert"]'))).toContain(
      'Cannot reach the server',
    );
    form()?.submitted.emit({ title: 'T', body: 'B' });
    await settle();
    const calls = api.create.mock.calls as unknown as [
      string,
      object,
      string,
    ][];
    expect(calls[1][2]).toBe(calls[0][2]);
  });
});

describe('DocumentPage', () => {
  it('shows the document as Markdown, and its versions', async () => {
    await setup();
    const { root } = await open('/documents/VX-DOC-7');
    expect(root().querySelector('vec-markdown h1')?.textContent).toBe('Hello');
    expect(
      [...root().querySelectorAll('.version')].map((v) => text(v)),
    ).toEqual([
      expect.stringContaining('Version 2 · current'),
      expect.stringContaining('Version 1'),
    ]);
    expect(TestBed.inject(Title).getTitle()).toBe(
      'VX-DOC-7 Plan 7 · Vectora OS',
    );
  });

  it('saves at the version on screen and shows the new one', async () => {
    const api = await setup();
    const { button, form, settle, root } = await open('/documents/vx-doc-7');
    // The key as it is, in the address.
    expect(url()).toBe('/documents/VX-DOC-7');
    button('Edit').click();
    await settle();
    await vi.waitFor(() => expect(form()).toBeDefined());
    form()?.submitted.emit({ title: 'Better', body: 'new' });
    await settle();
    expect(api.update).toHaveBeenCalledWith(
      doc(7).id,
      { title: 'Better', body: 'new', expectedVersion: 2 },
      expect.any(String),
    );
    expect(form()).toBeUndefined();
    expect(text(root().querySelector('h1'))).toContain('Better');
    expect(text(root())).toContain('VX-DOC-7 saved as version 3');
  });

  it('a save after someone else keeps what was written and offers both ways', async () => {
    const api = await setup();
    const { button, form, settle, dialog } = await open('/documents/VX-DOC-7');
    button('Edit').click();
    await settle();
    await vi.waitFor(() => expect(form()).toBeDefined());
    api.update.mockRejectedValueOnce(conflict());
    form()?.submitted.emit({ title: 'Mine', body: 'mine' });
    await settle();
    expect(dialog(StubConflict).open()).toBe(true);
    expect(form()).toBeDefined();

    api.get.mockResolvedValue(doc(7, { version: 5, body: 'theirs' }));
    dialog(StubConflict).mine.emit();
    await settle();
    expect(api.update).toHaveBeenLastCalledWith(
      doc(7).id,
      { title: 'Mine', body: 'mine', expectedVersion: 5 },
      expect.any(String),
    );
  });

  it('can drop what was written for what is there', async () => {
    const api = await setup();
    const { button, form, settle, dialog, root } = await open(
      '/documents/VX-DOC-7',
    );
    button('Edit').click();
    await settle();
    await vi.waitFor(() => expect(form()).toBeDefined());
    api.update.mockRejectedValueOnce(conflict());
    form()?.submitted.emit({ title: 'Mine', body: 'mine' });
    await settle();
    api.get.mockResolvedValue(doc(7, { version: 5, title: 'Theirs' }));
    dialog(StubConflict).theirs.emit();
    await settle();
    expect(form()).toBeUndefined();
    expect(text(root().querySelector('h1'))).toContain('Theirs');
    expect(api.update).toHaveBeenCalledOnce();
  });

  it('shows an earlier version, which cannot be edited, and brings it back', async () => {
    const api = await setup();
    const { button, settle, root } = await open(
      '/documents/VX-DOC-7?version=1',
    );
    expect(text(root())).toContain('This is version 1. The current one is 2.');
    expect(text(root().querySelector('article'))).toBe('old text');
    expect(button('Edit')).toBeUndefined();
    button('Bring this version back').click();
    await settle();
    expect(api.restore).toHaveBeenCalledWith(
      doc(7).id,
      { version: 1, expectedVersion: 2 },
      expect.any(String),
    );
    expect(url()).toBe('/documents/VX-DOC-7');
    expect(text(root())).not.toContain('This is version');
  });

  it('deletes at the version on screen and offers it back in the list', async () => {
    const api = await setup();
    const { dialog, settle, root, button } = await open('/documents/VX-DOC-7');
    dialog(StubDelete).confirmed.emit();
    await settle();
    expect(api.delete).toHaveBeenCalledWith(doc(7).id, 2, expect.any(String));
    expect(url()).toBe('/documents');
    expect(text(root())).toContain('VX-DOC-7 deleted');
    button('Bring back').click();
    await settle();
    expect(api.undelete).toHaveBeenCalledWith(
      doc(7).id,
      { expectedVersion: 2 },
      expect.any(String),
    );
    expect(text(root())).not.toContain('VX-DOC-7 deleted');
  });

  it('lets a viewer read only', async () => {
    const api = await setup('viewer');
    const { button, root } = await open('/documents/VX-DOC-7');
    expect(button('Edit')).toBeUndefined();
    expect(button('Delete')).toBeUndefined();
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }),
    );
    expect(root().querySelector('vec-document-form')).toBeNull();
    expect(api.update).not.toHaveBeenCalled();
  });

  it('reads a document without access like one that does not exist', async () => {
    const api = await setup();
    api.get.mockRejectedValue(new HttpErrorResponse({ status: 404 }));
    const { root } = await open('/documents/NOPE');
    expect(text(root().querySelector('h1'))).toBe('Document not found');
  });
});
