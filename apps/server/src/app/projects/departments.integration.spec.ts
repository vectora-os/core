// SPDX-License-Identifier: AGPL-3.0-only
import type { INestApplication } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { CSRF_COOKIE, SESSION_COOKIE } from '@vectora-os/contracts';
import type { MigrationLogger } from '@vectora-os/db';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { configureApp } from '../configure-app.js';
import { DatabaseModule } from '../database/database.module.js';
import {
  migrationConfigFromEnv,
  prepareDatabase,
} from '../database/migrations.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { identityConfigFromEnv } from '../identity/identity.config.js';
import { IdentityModule } from '../identity/identity.module.js';
import { hashPassword } from '@vectora-os/identity';
import { IssuesModule } from '../issues/issues.module.js';
import { ObjectKeysModule } from '../object-keys/object-keys.module.js';
import { POSTGRES_IMAGE } from '../queue/queue.testing.js';
import { ProjectsModule } from './projects.module.js';

const silent: MigrationLogger = { log: () => undefined, warn: () => undefined };
const PASSWORD = 'correct horse battery staple';

let container: StartedPostgreSqlContainer;
let dataDir: string;
let app: INestApplication;
let pool: pg.Pool;
let base: string;

interface Member {
  userId: string;
  email: string;
  role: string;
  version: number;
}
interface Project {
  id: string;
  key: string;
  version: number;
  department: { id: string; key: string; name: string } | null;
  role: string | null;
}
interface Department {
  id: string;
  key: string;
  name: string;
  version: number;
  role: string | null;
}
interface Body {
  [key: string]: unknown;
  project: Project;
  projects: Project[];
  department: Department;
  departments: Department[];
  member: Member;
  members: Member[];
  people: { email: string; role: string; inherited: boolean }[];
  issue: { id: string; key: string; version: number };
  code?: string;
  currentVersion?: number;
}

interface Reply {
  status: number;
  headers: Headers;
  body: Body;
}

interface Browser {
  cookie: string;
  csrf: string;
}

async function call(
  who: Browser,
  method: string,
  path: string,
  body?: unknown,
  idempotencyKey: string | null = method === 'GET' ? null : randomUUID(),
): Promise<Reply> {
  const headers: Record<string, string> = {
    cookie: who.cookie,
    origin: 'http://localhost:8080',
  };
  if (method !== 'GET') headers['x-xsrf-token'] = who.csrf;
  if (idempotencyKey !== null) headers['idempotency-key'] = idempotencyKey;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    body: (text ? JSON.parse(text) : {}) as Body,
  };
}

async function addUser(email: string, admin = false): Promise<string> {
  const { rows } = await pool.query(
    'insert into app_user (email, password_hash, is_instance_admin) values ($1, $2, $3) returning id',
    [email, await hashPassword(PASSWORD), admin],
  );
  return rows[0].id as string;
}

async function signIn(email: string): Promise<Browser> {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`sign-in ${email}: ${res.status}`);
  const cookies = new Map(
    res.headers
      .getSetCookie()
      .map((line) => line.split(';')[0]?.split('=') as [string, string]),
  );
  return {
    cookie: `${SESSION_COOKIE}=${cookies.get(SESSION_COOKIE)}; ${CSRF_COOKIE}=${cookies.get(CSRF_COOKIE)}`,
    csrf: cookies.get(CSRF_COOKIE) ?? '',
  };
}

/** People: an instance admin, two department owners, a viewer, a project owner, an outsider. */
const PEOPLE = [
  'admin',
  'head',
  'other',
  'viewer',
  'lead',
  'outsider',
] as const;
const mail = (name: string) => `${name}@example.test`;
let admin: Browser;
let deptOwner: Browser;
let otherOwner: Browser;
let viewer: Browser;
let lead: Browser;
let outsider: Browser;
const ids: Record<string, string> = {};

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  dataDir = await mkdtemp(join(tmpdir(), 'vectora-departments-'));
  const url = container.getConnectionUri();
  await prepareDatabase(
    'all',
    migrationConfigFromEnv({
      DATABASE_URL: url,
      VECTORA_DATA_DIR: dataDir,
      VECTORA_MIGRATE_BACKUP: 'off',
    }),
    silent,
  );
  pool = new pg.Pool({ connectionString: url });
  const moduleRef = await Test.createTestingModule({
    imports: [
      // One connection: a query beside the open transaction would hang (see DatabaseConfig).
      DatabaseModule.forRoot({ url, poolSize: 1 }),
      IdentityModule.forRoot({
        config: identityConfigFromEnv({}),
        disabled: null,
      }),
      IdempotencyModule.forRoot(true),
      ObjectKeysModule.forRoot(true),
      ProjectsModule.forRoot(true),
      IssuesModule.forRoot(true),
    ],
  }).compile();
  app = moduleRef.createNestApplication(new NodeAdapter(), { logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}/api`;

  for (const name of PEOPLE)
    ids[name] = await addUser(mail(name), name === 'admin');
  admin = await signIn(mail('admin'));
  deptOwner = await signIn(mail('head'));
  otherOwner = await signIn(mail('other'));
  viewer = await signIn(mail('viewer'));
  lead = await signIn(mail('lead'));
  outsider = await signIn(mail('outsider'));
}, 180_000);

afterAll(async () => {
  await app?.close();
  await pool?.end();
  await container?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
}, 60_000);

async function ok(reply: Promise<Reply>, status = 200): Promise<Body> {
  const { status: actual, body } = await reply;
  expect({ status: actual, body }).toMatchObject({ status });
  return body;
}

const keysOf = (items: { key: string }[]) => items.map((i) => i.key);

describe('/api/departments', () => {
  it('only an instance admin creates departments; a repeat returns the same result', async () => {
    const key = randomUUID();
    const body = { key: 'ENG', name: 'Engineering', ownerEmail: mail('head') };
    for (const who of [deptOwner, outsider]) {
      expect((await call(who, 'POST', '/departments', body)).status).toBe(403);
    }
    const created = await call(admin, 'POST', '/departments', body, key);
    expect(created.status).toBe(201);
    expect(created.body.department).toMatchObject({ key: 'ENG', version: 1 });
    const again = await call(admin, 'POST', '/departments', body, key);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body).toEqual(created.body);
    expect((await call(admin, 'POST', '/departments', body, null)).status).toBe(
      400,
    );
    await ok(
      call(admin, 'POST', '/departments', {
        key: 'OPS',
        name: 'Operations',
        ownerEmail: mail('other'),
      }),
      201,
    );
    const { rows } = await pool.query(
      'select id::text from department order by key',
    );
    // UUIDv7 (VX-ADR-34).
    for (const row of rows) expect(row.id[14]).toBe('7');
  });

  it('keys share one namespace with projects, both ways', async () => {
    const clash = await call(admin, 'POST', '/projects', {
      key: 'ENG',
      name: 'x',
    });
    expect([clash.status, clash.body.code]).toEqual([409, 'PROJECT_KEY_TAKEN']);
    await ok(call(admin, 'POST', '/projects', { key: 'SOLO', name: 'x' }), 201);
    for (const key of ['SOLO', 'OPS']) {
      const reply = await call(admin, 'POST', '/departments', {
        key,
        name: 'x',
      });
      expect([reply.status, reply.body.code]).toEqual([
        409,
        'DEPARTMENT_KEY_TAKEN',
      ]);
    }
  });

  it('tells those who can create whether a key is free, and no one else', async () => {
    const available = async (who: Browser, key: string) =>
      (await ok(call(who, 'GET', `/keys/${key}`))).available;
    // ENG and OPS are departments, SOLO a project: one namespace.
    for (const key of ['ENG', 'OPS', 'SOLO']) {
      expect(await available(admin, key)).toBe(false);
    }
    expect(await available(admin, 'FREE')).toBe(true);
    // An owner of a department creates projects in it, so they may ask too.
    expect(await available(deptOwner, 'FREE')).toBe(true);
    for (const who of [outsider, viewer]) {
      const refused = await call(who, 'GET', '/keys/FREE');
      expect([refused.status, refused.body.code]).toEqual([403, 'NOT_ALLOWED']);
    }
    expect((await call(admin, 'GET', '/keys/free')).status).toBe(400);
  });

  it('limits key checks to a pace of typing', async () => {
    for (let i = 0; i < 60; i++) {
      expect((await call(otherOwner, 'GET', `/keys/K${i}`)).status).toBe(200);
    }
    const limited = await call(otherOwner, 'GET', '/keys/KMORE');
    expect([limited.status, limited.body.code]).toEqual([
      429,
      'TOO_MANY_ATTEMPTS',
    ]);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('of a project and a department created at once with one key only one succeeds', async () => {
    const replies = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        call(admin, 'POST', i % 2 ? '/projects' : '/departments', {
          key: 'RACE',
          name: 'x',
        }),
      ),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([
      201, 409, 409, 409, 409, 409,
    ]);
  });

  it('is visible with a role only: 404 and an empty list for the rest, the admin included', async () => {
    for (const ref of ['ENG', 'eng']) {
      const { department } = await ok(
        call(deptOwner, 'GET', `/departments/${ref}`),
      );
      expect(department.key).toBe('ENG');
    }
    expect(
      keysOf((await ok(call(deptOwner, 'GET', '/departments'))).departments),
    ).toEqual(['ENG']);
    for (const who of [admin, otherOwner, outsider]) {
      for (const [method, path, body] of [
        ['GET', '/departments/ENG', undefined],
        ['GET', '/departments/ENG/members', undefined],
        ['PATCH', '/departments/ENG', { name: 'x', expectedVersion: 1 }],
        [
          'POST',
          '/departments/ENG/members',
          { email: mail('outsider'), role: 'viewer' },
        ],
      ] as const) {
        expect((await call(who, method, path, body)).status).toBe(404);
      }
    }
    expect(
      (await ok(call(outsider, 'GET', '/departments'))).departments,
    ).toEqual([]);
    expect((await call(deptOwner, 'GET', '/departments/NOPE')).status).toBe(
      404,
    );
    const anonymous = { cookie: '', csrf: '' };
    expect((await call(anonymous, 'GET', '/departments')).status).toBe(401);
  });

  it('the owner renames it with the current version; a viewer may not', async () => {
    await ok(
      call(deptOwner, 'POST', '/departments/ENG/members', {
        email: mail('viewer'),
        role: 'viewer',
      }),
      201,
    );
    const change = { name: 'Engineers', expectedVersion: 1 };
    expect(
      (await call(viewer, 'PATCH', '/departments/ENG', change)).status,
    ).toBe(403);
    const { department } = await ok(
      call(deptOwner, 'PATCH', '/departments/ENG', change),
    );
    expect(department).toMatchObject({ name: 'Engineers', version: 2 });
    const stale = await call(deptOwner, 'PATCH', '/departments/ENG', change);
    expect([stale.status, stale.body.code, stale.body.currentVersion]).toEqual([
      409,
      'VERSION_CONFLICT',
      2,
    ]);
  });
});

describe('projects of a department', () => {
  it('the department owner creates projects in it, and only there', async () => {
    const { project } = await ok(
      call(deptOwner, 'POST', '/projects', {
        key: 'CORE',
        name: 'Core',
        ownerEmail: mail('lead'),
        departmentKey: 'ENG',
      }),
      201,
    );
    expect(project.department).toMatchObject({ key: 'ENG' });
    for (const [departmentKey, status] of [
      [undefined, 403],
      ['OPS', 404],
      ['NOPE', 404],
    ] as const) {
      const body = { key: 'NOWAY', name: 'x', departmentKey };
      expect((await call(deptOwner, 'POST', '/projects', body)).status).toBe(
        status,
      );
    }
  });

  it('neither lower department roles nor an admin without a role create projects in it', async () => {
    const body = { key: 'NOWAY', name: 'x', departmentKey: 'ENG' };
    expect((await call(viewer, 'POST', '/projects', body)).status).toBe(403);
    expect((await call(admin, 'POST', '/projects', body)).status).toBe(404);
    expect((await call(lead, 'POST', '/projects', body)).status).toBe(404);
  });

  it('inherit department roles in every part of the API', async () => {
    // The owner of ENG has no own role in CORE, but owns it through the department.
    const { members } = await ok(
      call(deptOwner, 'GET', '/projects/CORE/members'),
    );
    expect(members.map((m) => m.email)).toEqual([mail('lead')]);
    await ok(
      call(deptOwner, 'PATCH', '/projects/CORE', {
        description: 'by the department owner',
        expectedVersion: 1,
      }),
    );
    const { issue } = await ok(
      call(deptOwner, 'POST', '/projects/CORE/issues', { title: 'First' }),
      201,
    );

    // A department viewer reads and changes nothing.
    expect(
      keysOf((await ok(call(viewer, 'GET', '/projects'))).projects),
    ).toEqual(['CORE']);
    await ok(call(viewer, 'GET', `/issues/${issue.key}`));
    for (const [method, path, body] of [
      ['PATCH', '/projects/CORE', { name: 'x', expectedVersion: 2 }],
      ['POST', '/projects/CORE/issues', { title: 'x' }],
      [
        'POST',
        '/projects/CORE/members',
        { email: mail('viewer'), role: 'owner' },
      ],
    ] as const) {
      expect((await call(viewer, method, path, body)).status).toBe(403);
    }

    // Anyone else sees nothing, owners of other departments and admins included.
    for (const who of [admin, otherOwner, outsider]) {
      expect((await call(who, 'GET', '/projects/CORE')).status).toBe(404);
      expect((await call(who, 'GET', `/issues/${issue.key}`)).status).toBe(404);
      expect(
        keysOf((await ok(call(who, 'GET', '/projects'))).projects),
      ).not.toContain('CORE');
    }

    // A department member can be the assignee; an outsider cannot.
    const assign = (assigneeId?: string) =>
      call(deptOwner, 'PATCH', `/issues/${issue.key}`, {
        assigneeId,
        expectedVersion: issue.version,
      });
    expect((await assign(ids['outsider'])).status).toBe(422);
    expect((await assign(ids['viewer'])).status).toBe(200);
  });

  it('tell the caller their role, and who else has access', async () => {
    const roleOf = async (who: Browser) =>
      (await ok(call(who, 'GET', '/projects/CORE'))).project.role;
    expect(await roleOf(deptOwner)).toBe('owner');
    expect(await roleOf(lead)).toBe('owner');
    expect(await roleOf(viewer)).toBe('viewer');
    expect(
      (await ok(call(viewer, 'GET', '/departments/ENG'))).department.role,
    ).toBe('viewer');

    const { people } = await ok(call(viewer, 'GET', '/projects/CORE/people'));
    expect(people.map((p) => [p.email, p.role, p.inherited])).toEqual([
      [mail('head'), 'owner', true],
      [mail('lead'), 'owner', false],
      [mail('viewer'), 'viewer', true],
    ]);
    for (const who of [admin, otherOwner, outsider]) {
      expect((await call(who, 'GET', '/projects/CORE/people')).status).toBe(
        404,
      );
    }
  });

  it('tell a creator who made it for someone else that they have no role', async () => {
    const solo = await ok(
      call(admin, 'POST', '/projects', { key: 'MINE', name: 'x' }),
      201,
    );
    expect(solo.project.role).toBe('owner');
    const given = await ok(
      call(admin, 'POST', '/projects', {
        key: 'GIVEN',
        name: 'x',
        ownerEmail: mail('lead'),
      }),
      201,
    );
    expect(given.project.role).toBeNull();
    const dept = await ok(
      call(admin, 'POST', '/departments', { key: 'OWNED', name: 'x' }),
      201,
    );
    expect(dept.department.role).toBe('owner');
  });

  it('count their issues by status type, only for those who can read them', async () => {
    const progress = async (who: Browser) => {
      const reply = await call(who, 'GET', '/issue-progress');
      expect(reply.status).toBe(200);
      return reply.body.projects as unknown as {
        projectId: string;
        counts: Record<string, number>;
      }[];
    };
    const { project } = await ok(call(viewer, 'GET', '/projects/CORE'));
    const { statuses } = (await ok(
      call(viewer, 'GET', '/projects/CORE/issue-statuses'),
    )) as unknown as { statuses: { id: string; type: string }[] };
    const { issue } = await ok(
      call(deptOwner, 'POST', '/projects/CORE/issues', {
        title: 'Finished',
        statusId: statuses.find((s) => s.type === 'done')?.id,
      }),
      201,
    );
    expect(issue.key).toBe('CORE-2');
    for (const who of [viewer, deptOwner, lead]) {
      expect(
        (await progress(who)).find((p) => p.projectId === project.id)?.counts,
      ).toEqual({ backlog: 1, unstarted: 0, started: 0, done: 1, canceled: 0 });
    }
    for (const who of [admin, otherOwner, outsider]) {
      expect((await progress(who)).map((p) => p.projectId)).not.toContain(
        project.id,
      );
    }
    const anonymous = { cookie: '', csrf: '' };
    expect((await call(anonymous, 'GET', '/issue-progress')).status).toBe(401);
  });

  it('the higher of the own and the inherited role counts', async () => {
    const { member } = await ok(
      call(lead, 'POST', '/projects/CORE/members', {
        email: mail('viewer'),
        role: 'member',
      }),
      201,
    );
    await ok(
      call(viewer, 'POST', '/projects/CORE/issues', { title: 'As member' }),
      201,
    );
    await ok(
      call(
        lead,
        'DELETE',
        `/projects/CORE/members/${member.userId}?expectedVersion=1`,
      ),
      204,
    );
    expect(
      (await call(viewer, 'POST', '/projects/CORE/issues', { title: 'x' }))
        .status,
    ).toBe(403);

    // A low own role does not lower the inherited one.
    await ok(
      call(lead, 'POST', '/projects/CORE/members', {
        email: mail('head'),
        role: 'viewer',
      }),
      201,
    );
    await ok(
      call(deptOwner, 'POST', '/projects/CORE/issues', { title: 'Still' }),
      201,
    );
  });

  it('do not reveal the department to people without a role in it', async () => {
    const { project } = await ok(call(lead, 'GET', '/projects/CORE'));
    expect(project.department).toBeNull();
    const seen = await ok(call(viewer, 'GET', '/projects/CORE'));
    expect(seen.project.department).toMatchObject({
      key: 'ENG',
      name: 'Engineers',
    });
  });

  it('move only by an owner of the project who owns the target department; keys stay', async () => {
    const version = async (who: Browser) =>
      (await ok(call(who, 'GET', '/projects/CORE'))).project.version;
    const move = async (who: Browser, departmentKey: string | null) =>
      call(who, 'PATCH', '/projects/CORE', {
        departmentKey,
        expectedVersion: await version(who),
      });

    expect((await move(viewer, null)).status).toBe(403);
    expect((await move(viewer, 'ENG')).status).toBe(403);
    // The project owner has no role in OPS; the owner of OPS has none in the project.
    expect((await move(lead, 'OPS')).status).toBe(404);
    expect(
      (
        await call(otherOwner, 'PATCH', '/projects/CORE', {
          departmentKey: 'OPS',
          expectedVersion: 1,
        })
      ).status,
    ).toBe(404);
    const stale = await call(lead, 'PATCH', '/projects/CORE', {
      departmentKey: null,
      expectedVersion: 1,
    });
    expect(stale.body.code).toBe('VERSION_CONFLICT');

    const before = await ok(call(viewer, 'GET', '/issues/CORE-1'));
    // Out of the department: access through it ends at once.
    const { project } = await ok(move(lead, null));
    expect(project).toMatchObject({ key: 'CORE', department: null });
    expect((await call(viewer, 'GET', '/projects/CORE')).status).toBe(404);
    expect((await call(viewer, 'GET', '/issues/CORE-1')).status).toBe(404);

    // Into OPS, once the project owner owns OPS too: its people get in, the keys are the same.
    await ok(
      call(otherOwner, 'POST', '/departments/OPS/members', {
        email: mail('lead'),
        role: 'maintainer',
      }),
      201,
    );
    expect((await move(lead, 'OPS')).status).toBe(403);
    await ok(
      call(otherOwner, 'PATCH', `/departments/OPS/members/${ids['lead']}`, {
        role: 'owner',
        expectedVersion: 1,
      }),
    );
    const moved = await ok(move(lead, 'OPS'));
    expect(moved.project).toMatchObject({
      id: project.id,
      key: 'CORE',
      department: { key: 'OPS' },
    });
    const after = await ok(call(otherOwner, 'GET', '/issues/CORE-1'));
    expect(after.issue).toEqual(before.issue);
  });
});

describe('department members', () => {
  it('are managed by its owners, with versions', async () => {
    for (const role of ['owner', 'viewer']) {
      const body = { email: mail('outsider'), role };
      expect(
        (await call(viewer, 'POST', '/departments/ENG/members', body)).status,
      ).toBe(403);
      expect(
        (await call(otherOwner, 'POST', '/departments/ENG/members', body))
          .status,
      ).toBe(404);
    }
    const add = (email: string) =>
      call(deptOwner, 'POST', '/departments/ENG/members', {
        email,
        role: 'member',
      });
    expect((await add('nobody@example.test')).body.code).toBe('USER_NOT_FOUND');
    expect((await add(mail('viewer'))).body.code).toBe('ALREADY_MEMBER');

    const path = `/departments/ENG/members/${ids['viewer']}`;
    const { member } = await ok(
      call(deptOwner, 'PATCH', path, { role: 'member', expectedVersion: 1 }),
    );
    expect(member).toMatchObject({ role: 'member', version: 2 });
    for (const stale of [
      call(deptOwner, 'PATCH', path, { role: 'viewer', expectedVersion: 1 }),
      call(deptOwner, 'DELETE', `${path}?expectedVersion=1`),
    ]) {
      const reply = await stale;
      expect([reply.status, reply.body.code]).toEqual([
        409,
        'VERSION_CONFLICT',
      ]);
    }
    const { members } = await ok(
      call(viewer, 'GET', '/departments/ENG/members'),
    );
    expect(members.map((m) => [m.email, m.role])).toEqual([
      [mail('head'), 'owner'],
      [mail('viewer'), 'member'],
    ]);
    expect(
      (
        await call(
          deptOwner,
          'DELETE',
          '/departments/ENG/members/me?expectedVersion=1',
        )
      ).status,
    ).toBe(404);
  });

  it('always include an owner, also when two owners demote each other at once', async () => {
    const mine = `/departments/ENG/members/${ids['head']}`;
    for (const reply of [
      await call(deptOwner, 'PATCH', mine, {
        role: 'member',
        expectedVersion: 1,
      }),
      await call(deptOwner, 'DELETE', `${mine}?expectedVersion=1`),
    ]) {
      expect([reply.status, reply.body.code]).toEqual([409, 'LAST_OWNER']);
    }
    const theirs = `/departments/ENG/members/${ids['viewer']}`;
    await ok(
      call(deptOwner, 'PATCH', theirs, { role: 'owner', expectedVersion: 2 }),
    );
    const replies = await Promise.all([
      call(deptOwner, 'PATCH', theirs, { role: 'viewer', expectedVersion: 3 }),
      call(viewer, 'PATCH', mine, { role: 'viewer', expectedVersion: 1 }),
    ]);
    expect(replies.filter((r) => r.status === 200)).toHaveLength(1);
    const { rows } = await pool.query(
      `select count(*)::int n from department_member m join department d on d.id = m.department_id
       where d.key = 'ENG' and m.role = 'owner'`,
    );
    expect(rows[0].n).toBe(1);
  });

  it('get an owner from an instance admin, who has no other say', async () => {
    const path = '/departments/OPS/members';
    const theirs = `${path}/${ids['other']}`;
    for (const reply of [
      await call(admin, 'GET', path),
      await call(admin, 'POST', path, {
        email: mail('outsider'),
        role: 'maintainer',
      }),
      await call(admin, 'PATCH', theirs, {
        role: 'viewer',
        expectedVersion: 1,
      }),
      await call(admin, 'DELETE', `${theirs}?expectedVersion=1`),
      await call(admin, 'PATCH', '/departments/OPS', {
        name: 'Mine',
        expectedVersion: 1,
      }),
      await call(admin, 'POST', '/departments/NOPE/members', {
        email: mail('outsider'),
        role: 'owner',
      }),
    ]) {
      expect(reply.status).toBe(404);
    }

    // The only owner's account is gone: nobody in the department can manage it.
    const orphan = await ok(
      call(admin, 'POST', '/departments', {
        key: 'ORPHAN',
        name: 'x',
        ownerEmail: mail('outsider'),
      }),
      201,
    );
    await pool.query('delete from department_member where department_id = $1', [
      orphan.department.id,
    ]);
    const { member } = await ok(
      call(admin, 'POST', '/departments/ORPHAN/members', {
        email: mail('lead'),
        role: 'owner',
      }),
      201,
    );
    expect(member).toMatchObject({ email: mail('lead'), role: 'owner' });
    expect((await call(admin, 'GET', '/departments/ORPHAN')).status).toBe(404);
    await ok(call(lead, 'GET', '/departments/ORPHAN'));

    // Also by raising someone who is already in it.
    await ok(
      call(lead, 'POST', '/departments/ORPHAN/members', {
        email: mail('viewer'),
        role: 'member',
      }),
      201,
    );
    const raised = await ok(
      call(admin, 'PATCH', `/departments/ORPHAN/members/${ids['viewer']}`, {
        role: 'owner',
        expectedVersion: 1,
      }),
    );
    expect(raised.member.role).toBe('owner');
  });

  it('lose the projects with the membership', async () => {
    expect((await call(otherOwner, 'GET', '/projects/CORE')).status).toBe(200);
    await ok(
      call(
        lead,
        'DELETE',
        `/departments/OPS/members/${ids['other']}?expectedVersion=1`,
      ),
      204,
    );
    for (const path of [
      '/projects/CORE',
      '/issues/CORE-1',
      '/departments/OPS',
    ]) {
      expect((await call(otherOwner, 'GET', path)).status).toBe(404);
    }
  });
});
