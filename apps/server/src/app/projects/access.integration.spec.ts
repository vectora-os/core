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
import { hashPassword } from '../identity/password.js';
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
}
interface Department {
  id: string;
  key: string;
  name: string;
  version: number;
}
interface Body {
  [key: string]: unknown;
  project: Project;
  projects: Project[];
  department: Department;
  departments: Department[];
  member: Member;
  members: Member[];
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

/** People: an instance admin, two department owners, a project owner, an outsider. */
const PEOPLE = ['admin', 'head', 'other', 'lead', 'outsider'] as const;
const mail = (name: string) => `${name}@example.test`;
let admin: Browser;
let deptOwner: Browser;
let otherOwner: Browser;
let lead: Browser;
let outsider: Browser;
const ids: Record<string, string> = {};

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  dataDir = await mkdtemp(join(tmpdir(), 'vectora-access-'));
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
      // Several connections: these tests are about requests that overlap.
      DatabaseModule.forRoot({ url, poolSize: 5 }),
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

/** Waits until `count` sessions of the server wait for a lock: the requests really overlap. */
async function waiting(count: number): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const { rows } = await pool.query(
      "select count(*)::int n from pg_stat_activity where wait_event_type = 'Lock'",
    );
    if (rows[0].n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`never saw ${count} waiting sessions`);
}

/** Runs `requests` one after another while a row is locked, so they queue, then releases it. */
async function whileLocked(
  lock: string,
  ...requests: (() => Promise<Reply>)[]
): Promise<Reply[]> {
  const holder = await pool.connect();
  try {
    await holder.query('begin');
    await holder.query(lock);
    const replies: Promise<Reply>[] = [];
    for (const request of requests) {
      replies.push(request());
      await waiting(replies.length);
    }
    await holder.query('commit');
    return await Promise.all(replies);
  } finally {
    holder.release();
  }
}

describe('a role taken away meanwhile', () => {
  const departmentRow = "select 1 from department where key = 'ENG' for update";
  const projectRow = "select 1 from project where key = 'CORE' for update";
  const rolesIn = async (table: string, user: string) =>
    (
      await pool.query(`select role from ${table} where user_id = $1`, [
        ids[user],
      ])
    ).rows.map((r) => r.role);

  beforeAll(async () => {
    await ok(
      call(admin, 'POST', '/departments', {
        key: 'ENG',
        name: 'x',
        ownerEmail: mail('head'),
      }),
      201,
    );
    await ok(
      call(deptOwner, 'POST', '/projects', {
        key: 'CORE',
        name: 'x',
        departmentKey: 'ENG',
      }),
      201,
    );
  });

  it('cannot be taken back by a removed department owner', async () => {
    await ok(
      call(deptOwner, 'POST', '/departments/ENG/members', {
        email: mail('other'),
        role: 'owner',
      }),
      201,
    );
    const [removed, again] = await whileLocked(
      departmentRow,
      () =>
        call(
          deptOwner,
          'DELETE',
          `/departments/ENG/members/${ids['other']}?expectedVersion=1`,
        ),
      () =>
        call(otherOwner, 'POST', '/departments/ENG/members', {
          email: mail('other'),
          role: 'owner',
        }),
    );
    expect(removed?.status).toBe(204);
    expect(again?.status).toBe(404);
    expect(await rolesIn('department_member', 'other')).toEqual([]);
  });

  it('cannot be taken back by a demoted department owner', async () => {
    await ok(
      call(deptOwner, 'POST', '/departments/ENG/members', {
        email: mail('other'),
        role: 'owner',
      }),
      201,
    );
    const member = `/departments/ENG/members/${ids['other']}`;
    const [demoted, again] = await whileLocked(
      departmentRow,
      () =>
        call(deptOwner, 'PATCH', member, {
          role: 'viewer',
          expectedVersion: 1,
        }),
      () =>
        call(otherOwner, 'PATCH', member, {
          role: 'owner',
          expectedVersion: 2,
        }),
    );
    expect(demoted?.status).toBe(200);
    expect(again?.status).toBe(403);
    expect(await rolesIn('department_member', 'other')).toEqual(['viewer']);
    await ok(call(deptOwner, 'DELETE', `${member}?expectedVersion=2`), 204);
  });

  it('cannot be taken back by a removed project owner', async () => {
    await ok(
      call(deptOwner, 'POST', '/projects/CORE/members', {
        email: mail('lead'),
        role: 'owner',
      }),
      201,
    );
    const [removed, again] = await whileLocked(
      projectRow,
      () =>
        call(
          deptOwner,
          'DELETE',
          `/projects/CORE/members/${ids['lead']}?expectedVersion=1`,
        ),
      () =>
        call(lead, 'POST', '/projects/CORE/members', {
          email: mail('lead'),
          role: 'owner',
        }),
    );
    expect(removed?.status).toBe(204);
    expect(again?.status).toBe(404);
    expect(await rolesIn('project_member', 'lead')).toEqual([]);
  });

  it('is not turned into a lasting one in a project', async () => {
    await ok(
      call(deptOwner, 'POST', '/departments/ENG/members', {
        email: mail('other'),
        role: 'owner',
      }),
      201,
    );
    // The department's row is locked, the project's is not: only a shared order stops this one.
    const [removed, granted] = await whileLocked(
      departmentRow,
      () =>
        call(
          deptOwner,
          'DELETE',
          `/departments/ENG/members/${ids['other']}?expectedVersion=1`,
        ),
      () =>
        call(otherOwner, 'POST', '/projects/CORE/members', {
          email: mail('other'),
          role: 'owner',
        }),
    );
    expect(removed?.status).toBe(204);
    expect(granted?.status).toBe(404);
    expect(await rolesIn('project_member', 'other')).toEqual([]);
  });

  it('no longer lets a request in flight change issues or move the project', async () => {
    for (const request of [
      () =>
        call(otherOwner, 'POST', '/projects/CORE/issues', { title: 'Late' }),
      () =>
        call(otherOwner, 'PATCH', '/projects/CORE', {
          departmentKey: null,
          expectedVersion: 1,
        }),
      () =>
        call(otherOwner, 'POST', '/projects/CORE/issue-statuses', {
          name: 'Late',
          type: 'started',
          color: 'neutral',
        }),
    ]) {
      await ok(
        call(deptOwner, 'POST', '/departments/ENG/members', {
          email: mail('other'),
          role: 'owner',
        }),
        201,
      );
      const [removed, late] = await whileLocked(
        departmentRow,
        () =>
          call(
            deptOwner,
            'DELETE',
            `/departments/ENG/members/${ids['other']}?expectedVersion=1`,
          ),
        request,
      );
      expect(removed?.status).toBe(204);
      expect(late?.status).toBe(404);
    }
  });

  it('two owners removing each other leave one, and neither request fails', async () => {
    await ok(
      call(deptOwner, 'POST', '/departments/ENG/members', {
        email: mail('other'),
        role: 'owner',
      }),
      201,
    );
    await ok(
      call(deptOwner, 'POST', '/projects/CORE/members', {
        email: mail('other'),
        role: 'owner',
      }),
      201,
    );
    const replies = await Promise.all([
      call(
        deptOwner,
        'DELETE',
        `/departments/ENG/members/${ids['other']}?expectedVersion=1`,
      ),
      call(
        otherOwner,
        'DELETE',
        `/departments/ENG/members/${ids['head']}?expectedVersion=1`,
      ),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([204, 404]);
  });
});

describe('what exists', () => {
  it('is not told apart from what does not by someone without a role', async () => {
    await ok(
      call(admin, 'POST', '/projects', { key: 'HIDDEN', name: 'x' }),
      201,
    );
    await ok(
      call(admin, 'POST', '/departments', { key: 'SECRET', name: 'x' }),
      201,
    );
    const { issue } = await ok(
      call(admin, 'POST', '/projects/HIDDEN/issues', { title: 'x' }),
      201,
    );
    const member = `members/${ids['lead']}`;
    const uuid = randomUUID();
    const project = (p: string) =>
      [
        ['GET', `/projects/${p}`],
        ['PATCH', `/projects/${p}`, { name: 'x', expectedVersion: 1 }],
        ['GET', `/projects/${p}/members`],
        [
          'POST',
          `/projects/${p}/members`,
          { email: mail('lead'), role: 'owner' },
        ],
        [
          'PATCH',
          `/projects/${p}/${member}`,
          { role: 'owner', expectedVersion: 1 },
        ],
        ['DELETE', `/projects/${p}/${member}?expectedVersion=1`],
        ['GET', `/projects/${p}/issues`],
        ['POST', `/projects/${p}/issues`, { title: 'x' }],
        ['GET', `/projects/${p}/issue-statuses`],
        [
          'POST',
          `/projects/${p}/issue-statuses`,
          { name: 'x', type: 'started', color: 'neutral' },
        ],
        ...[uuid, 'not-a-uuid'].flatMap((id) => [
          [
            'PATCH',
            `/projects/${p}/issue-statuses/${id}`,
            { name: 'x', expectedVersion: 1 },
          ],
          ['DELETE', `/projects/${p}/issue-statuses/${id}?expectedVersion=1`],
        ]),
      ] as [string, string, object?][];
    const department = (d: string) =>
      [
        ['GET', `/departments/${d}`],
        ['PATCH', `/departments/${d}`, { name: 'x', expectedVersion: 1 }],
        ['GET', `/departments/${d}/members`],
        [
          'POST',
          `/departments/${d}/members`,
          { email: mail('lead'), role: 'owner' },
        ],
        [
          'PATCH',
          `/departments/${d}/${member}`,
          { role: 'owner', expectedVersion: 1 },
        ],
        ['DELETE', `/departments/${d}/${member}?expectedVersion=1`],
      ] as [string, string, object?][];
    const issues = (i: string) =>
      [
        ['GET', `/issues/${i}`],
        ['PATCH', `/issues/${i}`, { title: 'x', expectedVersion: 1 }],
        ['GET', `/issues/${i}/history`],
        ['GET', `/issues/${i}/relations`],
        ['POST', `/issues/${i}/relations`, { type: 'relates', target: 'A-1' }],
        ...[uuid, 'not-a-uuid'].map((id) => [
          'DELETE',
          `/issues/${i}/relations/${id}?expectedVersion=1`,
        ]),
      ] as [string, string, object?][];
    for (const [existing, missing] of [
      [project('HIDDEN'), project('NOSUCH')],
      [department('SECRET'), department('NOSUCH')],
      [issues(issue.key), issues('HIDDEN-999')],
    ] as const) {
      for (const [i, [method, path, body]] of existing.entries()) {
        const [, absent] = missing[i] ?? [];
        // With an Idempotency-Key, without one, and with a malformed one.
        for (const key of [randomUUID(), null, 'not valid']) {
          const answers = await Promise.all(
            [path, absent ?? ''].map((p) =>
              call(outsider, method, p, body, method === 'GET' ? null : key),
            ),
          );
          const [there, nowhere] = answers.map((r) => ({
            status: r.status,
            body: r.body,
          }));
          expect(there, `${method} ${path} (key: ${key})`).toEqual(nowhere);
          expect([400, 404]).toContain(there?.status);
        }
      }
    }
  });
});
