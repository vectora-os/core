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
import { VecPicker } from '../picker/picker';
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
import { unsaved } from './documents.routes';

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
          {
            path: 'documents/new',
            component: DocumentNewPage,
            canDeactivate: [unsaved],
          },
          {
            path: 'documents/:documentRef',
            component: DocumentPage,
            canDeactivate: [unsaved],
          },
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
    /** A click on the title: the document is written in place. */
    async write(field: 'title' | 'text' = 'title') {
      root()
        .querySelector<HTMLElement>(
          field === 'title' ? '[data-edit="title"]' : '.body p, .body h1',
        )
        ?.click();
      await settle();
      await vi.waitFor(() =>
        expect(
          harness.fixture.debugElement.query(By.directive(DocumentForm)),
        ).not.toBeNull(),
      );
    },
  };
}

beforeEach(() => sessionStorage.clear());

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
    // The menu itself needs `tui-root`; the e2e tests choose from it.
    const menu = vi
      .spyOn(VecPicker.prototype, 'openMenu')
      .mockImplementation(() => undefined);
    form()?.submitted.emit({ title: 'T', body: 'B' });
    await settle();
    expect(api.create).not.toHaveBeenCalled();
    expect(menu).toHaveBeenCalledOnce();
    menu.mockRestore();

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

  it('is an empty page with the project as a chip; leaving keeps a draft', async () => {
    await setup('member', [PROJECT, OTHER]);
    const page = await open('/documents/new?project=CORE');
    const chip = () =>
      page
        .root()
        .querySelector('vec-picker button')
        ?.getAttribute('aria-label');
    await vi.waitFor(() => expect(chip()).toContain('CORE'));
    expect(page.root().querySelector('.panel')).toBeNull();
    const title = document.querySelector<HTMLInputElement>('input[data-title]');
    if (title) {
      title.value = 'Launch';
      title.dispatchEvent(new Event('input'));
    }
    await page.settle();
    await TestBed.inject(Router).navigateByUrl('/documents');
    await page.settle();
    expect(url()).toBe('/documents');

    await TestBed.inject(Router).navigateByUrl('/documents/new');
    await page.settle();
    await vi.waitFor(() =>
      expect(
        document.querySelector<HTMLInputElement>('input[data-title]')?.value,
      ).toBe('Launch'),
    );
    expect(text(page.root())).toContain('Draft restored.');
    expect(chip()).toContain('CORE');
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
    const { write, form, settle, root } = await open('/documents/vx-doc-7');
    // The key as it is, in the address.
    expect(url()).toBe('/documents/VX-DOC-7');
    await write();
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
    const { write, form, settle, dialog } = await open('/documents/VX-DOC-7');
    await write();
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
    const { write, form, settle, dialog, root } = await open(
      '/documents/VX-DOC-7',
    );
    await write();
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
    expect(text(root().querySelector('.body'))).toBe('old text');
    // An earlier version is read, not written: its title is no button.
    expect(root().querySelector('[data-edit]')).toBeNull();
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
    expect(root().querySelector('[data-edit]')).toBeNull();
    expect(button('Delete')).toBeUndefined();
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }),
    );
    expect(root().querySelector('vec-document-form')).toBeNull();
    expect(api.update).not.toHaveBeenCalled();
  });

  it('writes the text where it is read: a click on it opens the editor there', async () => {
    await setup();
    const { write, form, root } = await open('/documents/VX-DOC-7');
    expect(root().querySelector('h1 [data-edit="title"]')).not.toBeNull();
    await write('text');
    expect(form()?.dirty()).toBe(false);
    // The editor stands in the article, beside the versions.
    expect(root().querySelector('article vec-document-form')).not.toBeNull();
    expect(root().querySelector('.versions')).not.toBeNull();
  });

  it('saves a new version on leaving the page, and stays when that fails', async () => {
    const api = await setup();
    const { write, settle } = await open('/documents/VX-DOC-7');
    await write();
    const title = document.querySelector<HTMLInputElement>('input[data-title]');
    if (title) {
      title.value = 'Better';
      title.dispatchEvent(new Event('input'));
    }
    api.update.mockRejectedValueOnce(conflict());
    await TestBed.inject(Router).navigateByUrl('/documents');
    await settle();
    expect(url()).toBe('/documents/VX-DOC-7');
    expect(api.update).toHaveBeenCalledTimes(1);
    await TestBed.inject(Router).navigateByUrl('/documents');
    await settle();
    expect(api.update).toHaveBeenLastCalledWith(
      doc(7).id,
      { title: 'Better', body: '# Hello', expectedVersion: 2 },
      expect.any(String),
    );
    expect(url()).toBe('/documents');
  });

  it('keeps what is written as a draft in the tab', async () => {
    await setup();
    const page = await open('/documents/VX-DOC-7');
    await page.write();
    const title = document.querySelector<HTMLInputElement>('input[data-title]');
    if (title) {
      title.value = 'Draft title';
      title.dispatchEvent(new Event('input'));
    }
    await page.settle();
    expect(
      JSON.parse(
        sessionStorage.getItem(`vectora.draft.document.${doc(7).id}`) ?? 'null',
      ),
    ).toEqual({ title: 'Draft title', body: '# Hello', version: 2 });
  });

  it('brings a draft back, saves it at its version, and lets one go', async () => {
    const api = await setup();
    const name = `vectora.draft.document.${doc(7).id}`;
    sessionStorage.setItem(
      name,
      JSON.stringify({ title: 'Draft title', body: 'draft', version: 1 }),
    );
    const page = await open('/documents/VX-DOC-7');
    await vi.waitFor(() => expect(page.form()).toBeDefined());
    expect(
      document.querySelector<HTMLInputElement>('input[data-title]')?.value,
    ).toBe('Draft title');
    expect(text(page.root())).toContain('Draft restored.');
    // At the version it was written on: a later version by someone else is not overwritten.
    page.form()?.submitted.emit({ title: 'Draft title', body: 'draft' });
    await page.settle();
    expect(api.update).toHaveBeenCalledWith(
      doc(7).id,
      { title: 'Draft title', body: 'draft', expectedVersion: 1 },
      expect.any(String),
    );
    expect(sessionStorage.getItem(name)).toBeNull();

    sessionStorage.setItem(
      name,
      JSON.stringify({ title: 'Again', body: 'draft', version: 3 }),
    );
    api.get.mockResolvedValueOnce(doc(1));
    await page.harness.navigateByUrl('/documents/VX-DOC-1');
    await page.harness.navigateByUrl('/documents/VX-DOC-7');
    await page.settle();
    await vi.waitFor(() => expect(page.form()).toBeDefined());
    page.button('Discard draft').click();
    await page.settle();
    expect(page.form()).toBeUndefined();
    expect(sessionStorage.getItem(name)).toBeNull();
  });

  it('keeps what is being written while an earlier version is read', async () => {
    const api = await setup();
    const { write, settle, root, form } = await open('/documents/VX-DOC-7');
    await write();
    const title = () =>
      document.querySelector<HTMLInputElement>('input[data-title]');
    const field = title();
    if (field) {
      field.value = 'Half done';
      field.dispatchEvent(new Event('input'));
    }
    await settle();
    await TestBed.inject(Router).navigateByUrl('/documents/VX-DOC-7?version=1');
    await settle();
    expect(form()).toBeUndefined();
    expect(text(root().querySelector('.body'))).toBe('old text');
    await TestBed.inject(Router).navigateByUrl('/documents/VX-DOC-7');
    await settle();
    await vi.waitFor(() => expect(title()?.value).toBe('Half done'));
    expect(api.update).not.toHaveBeenCalled();
  });

  it('is saved even when the list of versions does not load again', async () => {
    const api = await setup();
    const { write, form, settle, root } = await open('/documents/VX-DOC-7');
    await write();
    api.versions.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    form()?.submitted.emit({ title: 'Better', body: 'new' });
    await settle();
    expect(text(root())).toContain('VX-DOC-7 saved as version 3');
    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('reads a document without access like one that does not exist', async () => {
    const api = await setup();
    api.get.mockRejectedValue(new HttpErrorResponse({ status: 404 }));
    const { root } = await open('/documents/NOPE');
    expect(text(root().querySelector('h1'))).toBe('Document not found');
  });
});
