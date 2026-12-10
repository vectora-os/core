// SPDX-License-Identifier: AGPL-3.0-only
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  IDEMPOTENCY_KEY_HEADER,
  type ProjectMember,
  type Project,
} from '@vectora-os/contracts';
import {
  IdempotentAttempt,
  ProjectsApi,
  newIdempotencyKey,
  projectMember,
  project,
} from './projects.api';

const PROJECT: Project = {
  id: '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  key: 'VX',
  name: 'Vectora',
  description: 'The workspace itself',
  version: 1,
  updatedAt: '2026-12-04T09:00:00.000Z',
  department: {
    id: '1b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
    key: 'ENG',
    name: 'Engineering',
  },
  role: 'owner',
};

const MEMBER: ProjectMember = {
  userId: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'admin@example.test',
  role: 'owner',
  version: 1,
};

describe('response shapes', () => {
  it('copies every field of the contract types and nothing else', () => {
    // A field added to the contract fails these lines until it is copied here too.
    const projectFields: Record<keyof Project, true> = {
      id: true,
      key: true,
      name: true,
      description: true,
      version: true,
      updatedAt: true,
      department: true,
      role: true,
    };
    const memberFields: Record<keyof ProjectMember, true> = {
      userId: true,
      email: true,
      role: true,
      version: true,
    };
    expect(Object.keys(project({ ...PROJECT, extra: 1 })).sort()).toEqual(
      Object.keys(projectFields).sort(),
    );
    expect(Object.keys(projectMember({ ...MEMBER, extra: 1 })).sort()).toEqual(
      Object.keys(memberFields).sort(),
    );
  });

  it('refuses a project or member of another shape', () => {
    expect(() => project(null)).toThrow();
    expect(() => project({ ...PROJECT, version: '1' })).toThrow();
    expect(() => projectMember({ ...MEMBER, role: 'admin' })).toThrow();
  });
});

describe('idempotency keys', () => {
  it('are random UUID v4 strings', () => {
    const a = newIdempotencyKey();
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(newIdempotencyKey()).not.toBe(a);
  });

  it('repeat for a retry of the same change and change with the body or after success', () => {
    const attempt = new IdempotentAttempt();
    const first = attempt.keyFor({ name: 'A' });
    expect(attempt.keyFor({ name: 'A' })).toBe(first);
    const second = attempt.keyFor({ name: 'B' });
    expect(second).not.toBe(first);
    attempt.done();
    expect(attempt.keyFor({ name: 'B' })).not.toBe(second);
  });
});

describe('ProjectsApi', () => {
  let api: ProjectsApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(ProjectsApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists projects and members', async () => {
    const projects = api.list();
    http.expectOne('/api/projects').flush({ projects: [PROJECT] });
    expect(await projects).toEqual([PROJECT]);

    const members = api.members(PROJECT.id);
    http
      .expectOne(`/api/projects/${PROJECT.id}/members`)
      .flush({ members: [MEMBER] });
    expect(await members).toEqual([MEMBER]);
  });

  it('escapes the project id in the path', async () => {
    const project = api.get('../auth/me');
    http.expectOne('/api/projects/..%2Fauth%2Fme').flush({ project: PROJECT });
    await project;
  });

  it('sends the idempotency key with a create and an update', async () => {
    const created = api.create(
      { key: 'VX', name: 'Vectora', description: '' },
      'key-1',
    );
    const post = http.expectOne('/api/projects');
    expect(post.request.method).toBe('POST');
    expect(post.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-1');
    post.flush({ project: PROJECT }, { status: 201, statusText: 'Created' });
    expect(await created).toEqual(PROJECT);

    const updated = api.update(
      PROJECT.id,
      { name: 'New', expectedVersion: 1 },
      'key-2',
    );
    const patch = http.expectOne(`/api/projects/${PROJECT.id}`);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ name: 'New', expectedVersion: 1 });
    expect(patch.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-2');
    patch.flush({ project: { ...PROJECT, name: 'New', version: 2 } });
    expect((await updated).version).toBe(2);
  });
});
