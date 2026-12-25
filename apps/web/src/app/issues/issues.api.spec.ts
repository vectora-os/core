// SPDX-License-Identifier: AGPL-3.0-only
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { IDEMPOTENCY_KEY_HEADER, type Issue } from '@vectora-os/contracts';
import {
  IssuesApi,
  historyEntry,
  issue,
  projectStatus,
  relation,
} from './issues.api';
import { STATUSES, hist, ref } from './statuses.testing';

const ISSUE: Issue = {
  id: '5e1c7a2b-3d4f-4a6b-8c9d-0e1f2a3b4c5d',
  key: 'VX-12',
  projectId: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  projectKey: 'VX',
  number: 12,
  title: 'Fix the login timing',
  description: '',
  status: ref('todo'),
  priority: 'high',
  assigneeId: null,
  createdBy: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  version: 1,
  createdAt: '2026-12-04T09:00:00.000Z',
  updatedAt: '2026-12-04T09:00:00.000Z',
};

describe('issue shape', () => {
  it('copies every field of the contract type and nothing else', () => {
    // A field added to the contract fails this line until it is copied here too.
    const fields: Record<keyof Issue, true> = {
      id: true,
      key: true,
      projectId: true,
      projectKey: true,
      number: true,
      title: true,
      description: true,
      status: true,
      priority: true,
      assigneeId: true,
      createdBy: true,
      version: true,
      createdAt: true,
      updatedAt: true,
    };
    expect(Object.keys(issue({ ...ISSUE, extra: 1 })).sort()).toEqual(
      Object.keys(fields).sort(),
    );
  });

  it('refuses an issue of another shape', () => {
    expect(() => issue(null)).toThrow();
    expect(() => issue({ ...ISSUE, status: 'todo' })).toThrow();
    expect(() =>
      issue({ ...ISSUE, status: { ...ref('todo'), type: 'in_progress' } }),
    ).toThrow();
    expect(() =>
      issue({ ...ISSUE, status: { ...ref('todo'), color: '#f00' } }),
    ).toThrow();
    // Only the status's own fields are kept.
    expect(
      issue({ ...ISSUE, status: { ...ref('todo'), extra: 1 } }).status,
    ).toEqual(ref('todo'));
    expect(() => issue({ ...ISSUE, priority: 'p0' })).toThrow();
    expect(() => issue({ ...ISSUE, number: 0 })).toThrow();
    expect(() => issue({ ...ISSUE, assigneeId: 7 })).toThrow();
  });
});

describe('history entry shape', () => {
  it('accepts the first entry without a previous status and refuses other shapes', () => {
    const entry = {
      fromStatus: null,
      toStatus: hist('backlog'),
      changedBy: null,
      changedAt: '2026-12-04T09:00:00.000Z',
    };
    expect(historyEntry({ ...entry, extra: 1 })).toEqual(entry);
    // A deleted status keeps its name and type; its id is gone.
    const gone = { ...entry, fromStatus: { ...hist('todo'), id: null } };
    expect(historyEntry(gone)).toEqual(gone);
    expect(() => historyEntry({ ...entry, toStatus: 'backlog' })).toThrow();
    expect(() =>
      historyEntry({ ...entry, toStatus: { ...hist('todo'), type: 'todo' } }),
    ).toThrow();
    expect(() => historyEntry({ ...entry, changedAt: 1 })).toThrow();
  });
});

describe('project status shape', () => {
  it('keeps a status of the set and refuses other shapes', () => {
    const [first] = STATUSES;
    expect(projectStatus({ ...first, extra: 1 })).toEqual(first);
    expect(() => projectStatus({ ...first, isDefault: 'yes' })).toThrow();
    expect(() => projectStatus({ ...first, position: 1.5 })).toThrow();
  });
});

describe('IssuesApi', () => {
  let api: IssuesApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(IssuesApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists a page of issues, filtered by status and continued below a number', async () => {
    const ids = [ref('todo').id, ref('done').id];
    const page = api.list('VX', { statuses: ids, before: 40 });
    const request = http.expectOne((r) => r.url === '/api/projects/VX/issues');
    expect(request.request.params.get('status')).toBe(ids.join(','));
    expect(request.request.params.get('before')).toBe('40');
    request.flush({ issues: [ISSUE], nextBefore: 12 });
    expect(await page).toEqual({ issues: [ISSUE], nextBefore: 12 });
  });

  it('sends the other filters of a project, and counts with them', async () => {
    const filters = {
      statuses: [],
      priority: ['urgent', 'high'],
      assignee: ['me', 'none'],
      creator: [],
    };
    const read = api.list('VX', filters);
    http
      .expectOne(
        '/api/projects/VX/issues?priority=urgent,high&assignee=me,none',
      )
      .flush({ issues: [], nextBefore: null });
    await read;
    const counts = api.counts('V/X', filters);
    const answer = {
      status: [{ id: 's', count: 2 }],
      priority: [{ id: 'urgent', count: 2 }],
      assignee: [{ id: null, count: 2 }],
      creator: [],
    };
    http
      .expectOne(
        '/api/projects/V%2FX/issue-counts?priority=urgent,high&assignee=me,none',
      )
      .flush(answer);
    expect(await counts).toEqual(answer);
    const wrong = api.counts('VX');
    http
      .expectOne('/api/projects/VX/issue-counts')
      .flush({ ...answer, status: [{ id: 's', count: 'x' }] });
    await expect(wrong).rejects.toThrow('Unexpected issue counts');
  });

  it('lists the issues of all projects, sending only the filters that are set', async () => {
    const page = api.listAll(
      {
        project: ['VX', 'CORE'],
        department: [],
        statusType: ['started'],
        priority: [],
        assignee: ['me'],
        creator: [],
      },
      { before: ISSUE.id, text: 'log in' },
    );
    const request = http.expectOne((r) => r.url === '/api/issues');
    expect(request.request.params.toString()).toBe(
      `project=VX,CORE&statusType=started&assignee=me&text=log%20in&before=${ISSUE.id}`,
    );
    const people = [{ userId: 'u', email: 'dev@example.test' }];
    request.flush({
      issues: [ISSUE],
      nextBefore: null,
      nextOffset: null,
      people,
    });
    expect(await page).toEqual({
      issues: [ISSUE],
      nextBefore: null,
      nextOffset: null,
      people,
    });
  });

  it('asks for another order by offset', async () => {
    const page = api.listAll({}, { sort: 'priority', offset: 50 });
    const request = http.expectOne((r) => r.url === '/api/issues');
    expect(request.request.params.toString()).toBe('sort=priority&offset=50');
    request.flush({
      issues: [],
      nextBefore: null,
      nextOffset: 100,
      people: [],
    });
    expect((await page).nextOffset).toBe(100);
  });

  it('sends no filter when none is set', async () => {
    const page = api.list('VX');
    const request = http.expectOne('/api/projects/VX/issues');
    expect(request.request.params.keys()).toEqual([]);
    request.flush({ issues: [], nextBefore: null });
    expect(await page).toEqual({ issues: [], nextBefore: null });
  });

  it('refuses a list of another shape', async () => {
    const page = api.list('VX');
    http.expectOne('/api/projects/VX/issues').flush({ issues: [] });
    await expect(page).rejects.toThrow('Unexpected issues response');
  });

  it('creates an issue with the idempotency key, escaping the project in the path', async () => {
    const created = api.create(
      '../auth',
      { title: 'T', description: '', priority: 'none' },
      'key-1',
    );
    const post = http.expectOne('/api/projects/..%2Fauth/issues');
    expect(post.request.method).toBe('POST');
    expect(post.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-1');
    post.flush({ issue: ISSUE }, { status: 201, statusText: 'Created' });
    expect(await created).toEqual(ISSUE);
  });

  it('reads an issue and its history, escaping the reference', async () => {
    const got = api.get('../projects');
    http.expectOne('/api/issues/..%2Fprojects').flush({ issue: ISSUE });
    expect(await got).toEqual(ISSUE);

    const history = api.history('VX-12');
    http.expectOne('/api/issues/VX-12/history').flush({
      history: [
        {
          fromStatus: null,
          toStatus: hist('todo'),
          changedBy: null,
          changedAt: '2026-12-04T09:00:00.000Z',
        },
      ],
    });
    expect((await history)[0]?.toStatus).toEqual(hist('todo'));
  });

  it('sends a change with its version and idempotency key', async () => {
    const updated = api.update(
      'VX-12',
      { statusId: ref('done').id, expectedVersion: 1 },
      'key-2',
    );
    const patch = http.expectOne('/api/issues/VX-12');
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({
      statusId: ref('done').id,
      expectedVersion: 1,
    });
    expect(patch.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-2');
    patch.flush({ issue: { ...ISSUE, status: ref('done'), version: 2 } });
    expect((await updated).version).toBe(2);
  });

  it("reads the project's statuses, escaping the project", async () => {
    const statuses = api.statuses('../auth');
    http
      .expectOne('/api/projects/..%2Fauth/issue-statuses')
      .flush({ statuses: STATUSES });
    expect(await statuses).toEqual(STATUSES);
    const broken = api.statuses('VX');
    http.expectOne('/api/projects/VX/issue-statuses').flush({});
    await expect(broken).rejects.toThrow('Unexpected statuses response');
  });

  it('lists, adds and removes relations with the version and the idempotency key', async () => {
    const stored = {
      id: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
      type: 'blocked_by',
      issue: { id: ISSUE.id, key: 'VX-3', title: 'T', status: ref('todo') },
      version: 1,
      createdBy: null,
      createdAt: '2026-12-04T09:00:00.000Z',
    };
    expect(relation({ ...stored, extra: 1 })).toEqual(stored);
    expect(() => relation({ ...stored, type: 'parent' })).toThrow();

    const list = api.relations('VX-12');
    http
      .expectOne('/api/issues/VX-12/relations')
      .flush({ relations: [stored] });
    expect(await list).toEqual([stored]);

    const added = api.addRelation(
      'VX-12',
      { type: 'blocked_by', target: 'VX-3' },
      'key-3',
    );
    const post = http.expectOne('/api/issues/VX-12/relations');
    expect(post.request.method).toBe('POST');
    expect(post.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-3');
    post.flush({ relation: stored }, { status: 201, statusText: 'Created' });
    expect(await added).toEqual(stored);

    const removed = api.removeRelation('VX-12', stored.id, 1, 'key-4');
    const del = http.expectOne(
      (r) => r.url === `/api/issues/VX-12/relations/${stored.id}`,
    );
    expect(del.request.method).toBe('DELETE');
    expect(del.request.params.get('expectedVersion')).toBe('1');
    expect(del.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-4');
    del.flush(null, { status: 204, statusText: 'No Content' });
    await removed;
  });
});
