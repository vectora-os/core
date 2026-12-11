// SPDX-License-Identifier: AGPL-3.0-only
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { type Document, IDEMPOTENCY_KEY_HEADER } from '@vectora-os/contracts';
import { DocumentsApi } from './documents.api';

const DOCUMENT: Document = {
  id: '5e1c7a2b-3d4f-4a6b-8c9d-0e1f2a3b4c5d',
  key: 'VX-DOC-7',
  projectId: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  projectKey: 'VX',
  number: 7,
  title: 'Plan',
  body: '# Plan',
  version: 2,
  createdBy: null,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-12-04T09:00:00.000Z',
  deletedAt: null,
};
const SUMMARY: Partial<Document> = { ...DOCUMENT };
delete SUMMARY.body;

describe('DocumentsApi', () => {
  let api: DocumentsApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(DocumentsApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists documents, sending only the filters that are set', async () => {
    const people = [{ userId: 'u', email: 'dev@example.test' }];
    const all = api.listAll({ project: [], deleted: false });
    const plain = http.expectOne((r) => r.url === '/api/documents');
    expect(plain.request.params.keys()).toEqual([]);
    plain.flush({ documents: [SUMMARY], nextBefore: null, people });
    expect(await all).toEqual({
      documents: [SUMMARY],
      nextBefore: null,
      people,
    });

    const some = api.listAll({ project: ['VX', 'CORE'], deleted: true }, 'id');
    const filtered = http.expectOne((r) => r.url === '/api/documents');
    expect(filtered.request.params.toString()).toBe(
      'project=VX,CORE&deleted=true&before=id',
    );
    filtered.flush({ documents: [{ ...SUMMARY, title: 1 }], people });
    await expect(some).rejects.toThrow('Unexpected documents response');
  });

  it('sends every change with its key, escaping what is in the path', async () => {
    const text = { title: 'T', body: 'B' };
    for (const [call, method, url] of [
      [api.create('../a', text, 'k'), 'POST', '/api/projects/..%2Fa/documents'],
      [
        api.update('../a', { ...text, expectedVersion: 1 }, 'k'),
        'PATCH',
        '/api/documents/..%2Fa',
      ],
      [
        api.restore('VX-DOC-7', { version: 1, expectedVersion: 2 }, 'k'),
        'POST',
        '/api/documents/VX-DOC-7/restore',
      ],
      [
        api.undelete('VX-DOC-7', { expectedVersion: 2 }, 'k'),
        'POST',
        '/api/documents/VX-DOC-7/undelete',
      ],
    ] as const) {
      const request = http.expectOne(url);
      expect(request.request.method).toBe(method);
      expect(request.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('k');
      request.flush({ document: DOCUMENT });
      expect(await call).toEqual(DOCUMENT);
    }
    const deletion = api.delete('VX-DOC-7', 2, 'k');
    const request = http.expectOne('/api/documents/VX-DOC-7?expectedVersion=2');
    expect(request.request.method).toBe('DELETE');
    expect(request.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('k');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await deletion;
  });

  it('reads, adds and removes links to issues', async () => {
    const link = {
      id: 'l',
      document: { id: 'd', key: 'VX-DOC-7', title: 'Plan' },
      issue: {
        id: 'i',
        key: 'VX-3',
        title: 'Login',
        status: { id: 's', name: 'Todo', type: 'unstarted', color: 'neutral' },
      },
      version: 1,
      createdBy: null,
      createdAt: DOCUMENT.createdAt,
    };
    for (const [call, url] of [
      [api.issuesOf('VX-DOC-7'), '/api/documents/VX-DOC-7/issues'],
      [api.documentsOf('VX-3'), '/api/issues/VX-3/documents'],
    ] as const) {
      http.expectOne(url).flush({ links: [link] });
      expect(await call).toEqual([link]);
    }
    const added = api.link('VX-DOC-7', { issue: 'VX-3' }, 'k');
    const post = http.expectOne('/api/documents/VX-DOC-7/issues');
    expect(post.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('k');
    post.flush({ link });
    expect(await added).toEqual(link);

    const removed = api.unlink('VX-DOC-7', 'l', 1, 'k');
    const del = http.expectOne(
      '/api/documents/VX-DOC-7/issues/l?expectedVersion=1',
    );
    expect(del.request.method).toBe('DELETE');
    del.flush(null);
    await removed;
  });

  it('reads versions', async () => {
    const version = {
      version: 1,
      title: 'Plan',
      restoredFrom: null,
      createdBy: null,
      createdAt: DOCUMENT.createdAt,
    };
    const page = api.versions('VX-DOC-7', 5);
    http
      .expectOne('/api/documents/VX-DOC-7/versions?before=5')
      .flush({ versions: [version], nextBefore: 1 });
    expect(await page).toEqual({ versions: [version], nextBefore: 1 });

    const one = api.version('VX-DOC-7', 1);
    http
      .expectOne('/api/documents/VX-DOC-7/versions/1')
      .flush({ version: { ...version, body: 'old' } });
    expect(await one).toEqual({ ...version, body: 'old' });
  });
});
