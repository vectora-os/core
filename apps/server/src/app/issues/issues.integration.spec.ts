// SPDX-License-Identifier: AGPL-3.0-only
import type { INestApplication } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { CSRF_COOKIE, type Issue, SESSION_COOKIE } from '@vectora-os/contracts';
import type { Database, MigrationLogger } from '@vectora-os/db';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { configureApp } from '../configure-app.js';
import { DATABASE, DatabaseModule } from '../database/database.module.js';
import {
  migrationConfigFromEnv,
  prepareDatabase,
} from '../database/migrations.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { identityConfigFromEnv } from '../identity/identity.config.js';
import { IdentityModule } from '../identity/identity.module.js';
import { hashPassword } from '../identity/password.js';
import { ObjectKeysModule } from '../object-keys/object-keys.module.js';
import { ObjectKeysService } from '../object-keys/object-keys.service.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { POSTGRES_IMAGE } from '../queue/queue.testing.js';
import { IssuesModule } from './issues.module.js';

const silent: MigrationLogger = { log: () => undefined, warn: () => undefined };
const PASSWORD = 'correct horse battery staple';

let container: StartedPostgreSqlContainer;
let dataDir: string;
let app: INestApplication;
let pool: pg.Pool;
let base: string;

interface Body {
  [key: string]: unknown;
  issue?: Issue;
  issues?: Issue[];
  nextBefore?: number | null;
  project?: { id: string; key: string };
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
    body: text ? (JSON.parse(text) as Body) : {},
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

let admin: Browser;
let owner: Browser;
let member: Browser;
let viewer: Browser;
let outsider: Browser;
let projectId: string;

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  dataDir = await mkdtemp(join(tmpdir(), 'vectora-issues-'));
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
      DatabaseModule.forRoot({ url }),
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

  await addUser('admin@example.test', true);
  await addUser('owner@example.test');
  await addUser('member@example.test');
  await addUser('viewer@example.test');
  await addUser('outsider@example.test');
  admin = await signIn('admin@example.test');
  owner = await signIn('owner@example.test');
  member = await signIn('member@example.test');
  viewer = await signIn('viewer@example.test');
  outsider = await signIn('outsider@example.test');

  const created = await call(admin, 'POST', '/projects', {
    key: 'VX',
    name: 'Vectora',
    ownerEmail: 'owner@example.test',
  });
  projectId = created.body.project?.id ?? '';
  for (const [email, role] of [
    ['member@example.test', 'member'],
    ['viewer@example.test', 'viewer'],
  ]) {
    await call(owner, 'POST', `/projects/${projectId}/members`, {
      email,
      role,
    });
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await pool?.end();
  await container?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
}, 60_000);

describe('issues (VX-121)', () => {
  let first: Issue;

  it('a member creates an issue numbered VX-1; a repeat returns the same issue', async () => {
    const key = randomUUID();
    const body = { title: '  Fix the login form  ', description: '**Steps**' };
    const created = await call(
      member,
      'POST',
      '/projects/VX/issues',
      body,
      key,
    );
    expect(created.status).toBe(201);
    first = created.body.issue as Issue;
    expect(first).toMatchObject({
      key: 'VX-1',
      projectKey: 'VX',
      number: 1,
      title: 'Fix the login form',
      description: '**Steps**',
      status: 'backlog',
      priority: 'none',
      assigneeId: null,
      version: 1,
      projectId,
    });

    const again = await call(member, 'POST', '/projects/VX/issues', body, key);
    expect(again.status).toBe(201);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body).toEqual(created.body);
    // Through the UUID the same key is the same operation, not a second issue.
    const viaId = await call(
      member,
      'POST',
      `/projects/${projectId}/issues`,
      body,
      key,
    );
    expect(viaId.body.issue?.key).toBe('VX-1');
    const { rows } = await pool.query(
      'select count(*)::int n from issue where project_id = $1',
      [projectId],
    );
    expect(rows[0].n).toBe(1);
  });

  it('records the first status in the history', async () => {
    const { rows } = await pool.query(
      'select from_status, to_status, changed_by from issue_status_history where issue_id = $1',
      [first.id],
    );
    expect(rows).toEqual([
      { from_status: null, to_status: 'backlog', changed_by: first.createdBy },
    ]);
  });

  it('parallel creations get distinct numbers in order', async () => {
    const replies = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        call(owner, 'POST', '/projects/VX/issues', {
          title: `Parallel ${i}`,
          status: i % 2 ? 'todo' : 'in_progress',
          priority: 'high',
        }),
      ),
    );
    expect(replies.map((r) => r.status)).toEqual(Array(12).fill(201));
    const numbers = replies
      .map((r) => r.body.issue?.number ?? 0)
      .sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 12 }, (_, i) => i + 2));
  });

  it('finds an issue by key in any case and by UUID; nothing else', async () => {
    for (const ref of ['VX-1', 'vx-1', first.id]) {
      const reply = await call(viewer, 'GET', `/issues/${ref}`);
      expect(reply.status, ref).toBe(200);
      expect(reply.body.issue?.id).toBe(first.id);
    }
    for (const ref of ['VX-999', 'VX-0', 'VX', 'NOPE-1', randomUUID(), '*']) {
      expect((await call(viewer, 'GET', `/issues/${ref}`)).status, ref).toBe(
        404,
      );
    }
  });

  it('follows an old key to an issue that moved', async () => {
    const keys = app.get(ObjectKeysService);
    const db = app.get<Database>(DATABASE);
    await db.transaction((tx) => keys.addAlias(tx, 'OLD-7', 'issue', first.id));
    const reply = await call(owner, 'GET', '/issues/old-7');
    expect(reply.status).toBe(200);
    expect(reply.body.issue?.key).toBe('VX-1');
  });

  it('lists newest first, filters by status and pages with nextBefore', async () => {
    const all = await call(viewer, 'GET', '/projects/vx/issues');
    expect(all.status).toBe(200);
    expect(all.body.issues?.map((i) => i.number)).toEqual(
      Array.from({ length: 13 }, (_, i) => 13 - i),
    );
    expect(all.body.nextBefore).toBeNull();

    const todo = await call(viewer, 'GET', '/projects/VX/issues?status=todo');
    expect(new Set(todo.body.issues?.map((i) => i.status))).toEqual(
      new Set(['todo']),
    );
    const two = await call(
      viewer,
      'GET',
      '/projects/VX/issues?status=todo,backlog',
    );
    expect(new Set(two.body.issues?.map((i) => i.status))).toEqual(
      new Set(['todo', 'backlog']),
    );

    const page1 = await call(viewer, 'GET', '/projects/VX/issues?limit=5');
    expect(page1.body.issues?.map((i) => i.number)).toEqual([
      13, 12, 11, 10, 9,
    ]);
    expect(page1.body.nextBefore).toBe(9);
    const page2 = await call(
      viewer,
      'GET',
      '/projects/VX/issues?limit=5&before=9',
    );
    expect(page2.body.issues?.map((i) => i.number)).toEqual([8, 7, 6, 5, 4]);

    for (const query of ['status=triage', 'limit=0', 'limit=999', 'before=x']) {
      expect(
        (await call(viewer, 'GET', `/projects/VX/issues?${query}`)).status,
        query,
      ).toBe(400);
    }
  });

  it('roles: a viewer reads but does not create; without a role it is 404', async () => {
    expect(
      (await call(viewer, 'POST', '/projects/VX/issues', { title: 'No' }))
        .status,
    ).toBe(403);
    for (const who of [outsider, admin]) {
      const foreign = await call(who, 'GET', '/issues/VX-1');
      const missing = await call(who, 'GET', '/issues/VX-999');
      expect(foreign.status).toBe(404);
      expect(foreign.body).toEqual(missing.body);
      expect((await call(who, 'GET', '/projects/VX/issues')).status).toBe(404);
      expect(
        (await call(who, 'POST', '/projects/VX/issues', { title: 'No' }))
          .status,
      ).toBe(404);
    }
  });

  it('validates input and needs an Idempotency-Key', async () => {
    for (const body of [
      { title: '   ' },
      { title: 'x', status: 'triage' },
      { title: 'x', priority: 'p0' },
      {},
    ]) {
      expect(
        (await call(owner, 'POST', '/projects/VX/issues', body)).status,
        JSON.stringify(body),
      ).toBe(400);
    }
    expect(
      (
        await call(
          owner,
          'POST',
          '/projects/VX/issues',
          { title: 'No key' },
          null,
        )
      ).status,
    ).toBe(400);
    expect(
      (await call(owner, 'POST', '/projects/NOPE/issues', { title: 'x' }))
        .status,
    ).toBe(404);
  });
});
