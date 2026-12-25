// SPDX-License-Identifier: AGPL-3.0-only
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  IDEMPOTENCY_KEY_HEADER,
  type Department,
  type Project,
} from '@vectora-os/contracts';
import { DepartmentsApi, department } from './departments.api';
import { IssueProgress } from './issue-progress';
import { groupProjects } from './workspace';

const ENG: Department = {
  id: '1b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20',
  key: 'ENG',
  name: 'Engineering',
  description: '',
  version: 1,
  updatedAt: '2026-12-04T09:00:00.000Z',
  role: 'owner',
};
const OPS: Department = { ...ENG, id: 'ops', key: 'OPS', name: 'Operations' };

const project = (key: string, inside: Department | null): Project => ({
  id: key,
  key,
  name: key,
  description: '',
  version: 1,
  updatedAt: ENG.updatedAt,
  role: 'owner',
  department: inside && { id: inside.id, key: inside.key, name: inside.name },
});

describe('groupProjects', () => {
  const groups = (projects: Project[], departments: Department[]) =>
    groupProjects(projects, departments).map((g) => [
      g.department?.key ?? null,
      g.projects.map((p) => p.key),
    ]);

  it('puts projects under their department and the rest at the end', () => {
    expect(
      groups(
        [project('A', null), project('B', ENG), project('C', ENG)],
        [ENG, OPS],
      ),
    ).toEqual([
      ['ENG', ['B', 'C']],
      ['OPS', []],
      [null, ['A']],
    ]);
  });

  it('shows no empty "no department" group, and loses no project', () => {
    expect(groups([project('B', ENG)], [ENG])).toEqual([['ENG', ['B']]]);
    // A department this user has no longer a role in.
    expect(groups([project('B', OPS)], [ENG])).toEqual([
      ['ENG', []],
      [null, ['B']],
    ]);
  });
});

describe('DepartmentsApi', () => {
  let api: DepartmentsApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(DepartmentsApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('copies every field of the contract type and refuses other shapes', () => {
    const fields: Record<keyof Department, true> = {
      id: true,
      key: true,
      name: true,
      description: true,
      version: true,
      updatedAt: true,
      role: true,
    };
    expect(Object.keys(department({ ...ENG, extra: 1 })).sort()).toEqual(
      Object.keys(fields).sort(),
    );
    expect(department({ ...ENG, role: null }).role).toBeNull();
    for (const wrong of [null, { ...ENG, role: 'admin' }, { ...ENG, key: 1 }]) {
      expect(() => department(wrong)).toThrow();
    }
  });

  it('escapes the reference and sends the idempotency key', async () => {
    const read = api.get('../auth/me');
    http
      .expectOne('/api/departments/..%2Fauth%2Fme')
      .flush({ department: ENG });
    await read;
    const created = api.create(
      { key: 'ENG', name: 'Engineering', description: '' },
      'key-1',
    );
    const post = http.expectOne('/api/departments');
    expect(post.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-1');
    post.flush({ department: ENG });
    expect(await created).toEqual(ENG);
    const updated = api.update(
      ENG.id,
      { name: 'Platform', expectedVersion: 1 },
      'key-2',
    );
    const patch = http.expectOne(`/api/departments/${ENG.id}`);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({
      name: 'Platform',
      expectedVersion: 1,
    });
    expect(patch.request.headers.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-2');
    patch.flush({ department: { ...ENG, name: 'Platform', version: 2 } });
    expect((await updated).name).toBe('Platform');
  });

  it('reads the progress of projects by id', async () => {
    const counts = {
      backlog: 1,
      unstarted: 2,
      started: 3,
      done: 4,
      canceled: 5,
    };
    const progress = api.progress();
    http
      .expectOne('/api/issue-progress')
      .flush({ projects: [{ projectId: 'a', counts }] });
    expect([...(await progress)]).toEqual([['a', counts]]);

    const broken = api.progress();
    http
      .expectOne('/api/issue-progress')
      .flush({ projects: [{ projectId: 'a', counts: { done: 1 } }] });
    await expect(broken).rejects.toThrow();
  });
});

describe('IssueProgress', () => {
  async function words(counts?: object): Promise<string> {
    const fixture = TestBed.createComponent(IssueProgress);
    fixture.componentRef.setInput('counts', counts);
    await fixture.whenStable();
    return (fixture.nativeElement as HTMLElement).textContent
      ?.replace(/\s+/g, ' ')
      .trim() as string;
  }

  it('says in words what the bar shows; canceled issues do not count', async () => {
    expect(
      await words({
        backlog: 2,
        unstarted: 0,
        started: 1,
        done: 3,
        canceled: 9,
      }),
    ).toBe('3 of 6 done Started: 1 Backlog: 2');
  });

  it('says so when there is nothing to do', async () => {
    expect(await words()).toBe('No issues yet');
    expect(
      await words({
        backlog: 0,
        unstarted: 0,
        started: 0,
        done: 0,
        canceled: 2,
      }),
    ).toBe('No issues yet');
  });
});
