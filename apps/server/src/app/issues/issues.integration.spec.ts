// SPDX-License-Identifier: AGPL-3.0-only
import type { INestApplication } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import {
  CSRF_COOKIE,
  type Issue,
  type IssueRelation,
  SESSION_COOKIE,
} from '@vectora-os/contracts';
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
  code?: string;
  currentVersion?: number;
  history?: {
    fromStatus: string | null;
    toStatus: string;
    changedBy: string | null;
  }[];
  issue?: Issue;
  issues?: Issue[];
  nextBefore?: number | null;
  project?: { id: string; key: string };
  relation?: IssueRelation;
  relations?: IssueRelation[];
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
let memberId: string;
let outsiderId: string;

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

  await addUser('admin@example.test', true);
  await addUser('owner@example.test');
  memberId = await addUser('member@example.test');
  await addUser('viewer@example.test');
  outsiderId = await addUser('outsider@example.test');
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

describe('changes and history (VX-122)', () => {
  let issue: Issue;
  const patch = (who: Browser, body: object, key?: string) =>
    call(who, 'PATCH', `/issues/${issue.key}`, body, key ?? randomUUID());

  beforeAll(async () => {
    const created = await call(member, 'POST', '/projects/VX/issues', {
      title: 'Change me',
    });
    issue = created.body.issue as Issue;
  });

  it('a member changes fields at the version seen; a new status enters the history', async () => {
    const key = randomUUID();
    const body = {
      title: 'Changed',
      status: 'in_progress',
      priority: 'urgent',
      expectedVersion: 1,
    };
    const changed = await patch(member, body, key);
    expect(changed.status).toBe(200);
    expect(changed.body.issue).toMatchObject({
      key: issue.key,
      title: 'Changed',
      status: 'in_progress',
      priority: 'urgent',
      version: 2,
    });
    // A repeat is the stored answer: no second change, no second history entry.
    const again = await call(member, 'PATCH', `/issues/${issue.id}`, body, key);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body).toEqual(changed.body);

    const history = await call(
      viewer,
      'GET',
      `/issues/${issue.key.toLowerCase()}/history`,
    );
    expect(history.status).toBe(200);
    expect(history.body.history).toEqual([
      expect.objectContaining({ fromStatus: null, toStatus: 'backlog' }),
      expect.objectContaining({
        fromStatus: 'backlog',
        toStatus: 'in_progress',
        changedBy: memberId,
      }),
    ]);
  });

  it('a change without a new status leaves the history alone', async () => {
    const changed = await patch(owner, {
      description: 'More detail',
      status: 'in_progress',
      expectedVersion: 2,
    });
    expect(changed.status).toBe(200);
    const history = await call(owner, 'GET', `/issues/${issue.key}/history`);
    expect(history.body.history).toHaveLength(2);
  });

  it('refuses a stale version and names the current one', async () => {
    const stale = await patch(owner, { title: 'Late', expectedVersion: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
    expect(stale.body.currentVersion).toBe(3);
  });

  it('of two parallel changes at one version exactly one wins', async () => {
    const other = (
      await call(member, 'POST', '/projects/VX/issues', { title: 'Race' })
    ).body.issue as Issue;
    const replies = await Promise.all(
      ['todo', 'done'].map((status) =>
        call(member, 'PATCH', `/issues/${other.key}`, {
          status,
          expectedVersion: 1,
        }),
      ),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    const history = await call(member, 'GET', `/issues/${other.key}/history`);
    expect(history.body.history).toHaveLength(2);
  });

  it('assigns only people of the project; null unassigns', async () => {
    const assigned = await patch(owner, {
      assigneeId: memberId,
      expectedVersion: 3,
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.issue?.assigneeId).toBe(memberId);

    for (const someone of [outsiderId, randomUUID()]) {
      const refused = await patch(owner, {
        assigneeId: someone,
        expectedVersion: 4,
      });
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('ASSIGNEE_NOT_MEMBER');
    }

    const unassigned = await patch(owner, {
      assigneeId: null,
      expectedVersion: 4,
    });
    expect(unassigned.body.issue?.assigneeId).toBeNull();
  });

  it('a viewer cannot change; without a role the issue does not exist', async () => {
    expect(
      (await patch(viewer, { title: 'No', expectedVersion: 5 })).status,
    ).toBe(403);
    for (const who of [outsider, admin]) {
      const foreign = await patch(who, { title: 'No', expectedVersion: 5 });
      const missing = await call(who, 'PATCH', '/issues/VX-999', {
        title: 'No',
        expectedVersion: 1,
      });
      expect(foreign.status).toBe(404);
      expect(foreign.body).toEqual(missing.body);
      expect(
        (await call(who, 'GET', `/issues/${issue.key}/history`)).status,
      ).toBe(404);
    }
    const { rows } = await pool.query(
      'select version from issue where id = $1',
      [issue.id],
    );
    expect(rows[0].version).toBe(5);
  });

  it('validates the change and needs an Idempotency-Key', async () => {
    for (const body of [
      { expectedVersion: 5 },
      { title: 'No version' },
      { status: 'triage', expectedVersion: 5 },
      { assigneeId: 'someone', expectedVersion: 5 },
    ]) {
      expect((await patch(owner, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(
      (
        await call(
          owner,
          'PATCH',
          `/issues/${issue.key}`,
          { title: 'x', expectedVersion: 5 },
          null,
        )
      ).status,
    ).toBe(400);
  });
});

describe('relations (VX-125)', () => {
  const issues: Record<string, Issue> = {};
  const relate = (
    who: Browser,
    from: string,
    type: string,
    target: string,
    key: string = randomUUID(),
  ) => call(who, 'POST', `/issues/${from}/relations`, { type, target }, key);
  const relationsOf = async (ref: string) =>
    (await call(viewer, 'GET', `/issues/${ref}/relations`)).body.relations ??
    [];

  beforeAll(async () => {
    for (const name of ['a', 'b', 'c', 'd']) {
      const created = await call(member, 'POST', '/projects/VX/issues', {
        title: `Relation ${name}`,
      });
      issues[name] = created.body.issue as Issue;
    }
    // A second project the member sees, and one the member does not.
    for (const [key, ownerEmail] of [
      ['OT', 'member@example.test'],
      ['HID', 'outsider@example.test'],
    ]) {
      await call(admin, 'POST', '/projects', { key, name: key, ownerEmail });
    }
    issues['other'] = (
      await call(member, 'POST', '/projects/OT/issues', {
        title: 'Other project',
      })
    ).body.issue as Issue;
    issues['hidden'] = (
      await call(outsider, 'POST', '/projects/HID/issues', { title: 'Hidden' })
    ).body.issue as Issue;
  });

  it('adds a relation by key, shows it from both issues; a repeat returns the same relation', async () => {
    const { a, b } = issues;
    const key = randomUUID();
    const added = await relate(
      member,
      a.key,
      'blocks',
      b.key.toLowerCase(),
      key,
    );
    expect(added.status).toBe(201);
    expect(added.body.relation).toMatchObject({
      type: 'blocks',
      issue: { id: b.id, key: b.key, title: b.title, status: 'backlog' },
      version: 1,
      createdBy: memberId,
    });
    const again = await relate(
      member,
      a.key,
      'blocks',
      b.key.toLowerCase(),
      key,
    );
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body).toEqual(added.body);

    expect(
      (await relationsOf(a.key)).map((r) => [r.type, r.issue.key]),
    ).toEqual([['blocks', b.key]]);
    expect((await relationsOf(b.id)).map((r) => [r.type, r.issue.key])).toEqual(
      [['blocked_by', a.key]],
    );
  });

  it('stores the other side once: blocked_by, duplicated_by and relates from either issue', async () => {
    const { b, c, d } = issues;
    expect((await relate(member, c.key, 'blocked_by', b.key)).status).toBe(201);
    expect((await relate(member, d.key, 'duplicated_by', c.key)).status).toBe(
      201,
    );
    expect((await relate(member, d.key, 'relates', b.key)).status).toBe(201);
    // The same relation asked from the other issue, or the other way round, already exists.
    for (const [from, type, to] of [
      [b.key, 'blocks', c.key],
      [c.key, 'duplicates', d.key],
      [b.key, 'relates', d.key],
    ]) {
      const twice = await relate(member, from, type, to);
      expect(twice.status, `${from} ${type} ${to}`).toBe(409);
      expect(twice.body.code).toBe('RELATION_EXISTS');
    }
    expect(
      (await relationsOf(b.key)).map((r) => [r.type, r.issue.key]),
    ).toEqual([
      ['blocks', c.key],
      ['blocked_by', issues['a'].key],
      ['relates', d.key],
    ]);
    expect((await relationsOf(c.key)).map((r) => r.type)).toEqual([
      'blocked_by',
      'duplicates',
    ]);
  });

  it('refuses a blocks cycle, direct or through other issues', async () => {
    const { a, c } = issues;
    // a blocks b, b blocks c: c must not block a.
    const cycle = await relate(member, c.key, 'blocks', a.key);
    expect(cycle.status).toBe(422);
    expect(cycle.body.code).toBe('RELATION_CYCLE');
    const direct = await relate(member, issues['b'].key, 'blocks', a.key);
    // The reverse of an existing blocks is the shortest cycle.
    expect(direct.status).toBe(422);
    expect(direct.body.code).toBe('RELATION_CYCLE');
    // Other types between the same issues are fine.
    expect((await relate(member, c.key, 'relates', a.key)).status).toBe(201);
  });

  it('two parallel blocks that would close a cycle: exactly one is added', async () => {
    const x = (
      await call(member, 'POST', '/projects/VX/issues', { title: 'X' })
    ).body.issue as Issue;
    const y = (
      await call(member, 'POST', '/projects/VX/issues', { title: 'Y' })
    ).body.issue as Issue;
    const z = (
      await call(member, 'POST', '/projects/VX/issues', { title: 'Z' })
    ).body.issue as Issue;
    expect((await relate(member, x.key, 'blocks', y.key)).status).toBe(201);
    const replies = await Promise.all([
      relate(member, y.key, 'blocks', z.key),
      relate(member, z.key, 'blocks', x.key),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 422]);
  });

  it('relates issues of one project only; an issue the caller cannot see is not found', async () => {
    const { a } = issues;
    const other = await relate(member, a.key, 'relates', issues['other'].key);
    expect(other.status).toBe(422);
    expect(other.body.code).toBe('RELATION_OTHER_PROJECT');
    for (const target of [
      issues['hidden'].key,
      issues['hidden'].id,
      'VX-9999',
    ]) {
      const hidden = await relate(member, a.key, 'relates', target);
      expect(hidden.status, target).toBe(404);
      expect(hidden.body.message).toBe('Issue not found');
    }
    const self = await relate(member, a.key, 'relates', a.id);
    expect(self.status).toBe(422);
    expect(self.body.code).toBe('RELATION_SELF');
  });

  it('roles: a viewer reads but cannot relate or remove; without a role nothing exists', async () => {
    const { a, d } = issues;
    expect((await relate(viewer, a.key, 'relates', d.key)).status).toBe(403);
    const [first] = await relationsOf(a.key);
    expect(
      (
        await call(
          viewer,
          'DELETE',
          `/issues/${a.key}/relations/${first?.id}?expectedVersion=1`,
        )
      ).status,
    ).toBe(403);
    expect(
      (await call(outsider, 'GET', `/issues/${a.key}/relations`)).status,
    ).toBe(404);
    expect((await relate(outsider, a.key, 'relates', d.key)).status).toBe(404);
  });

  it('removes a relation at its version, from either issue; repeats and strangers are handled', async () => {
    const { a, b } = issues;
    const relation = (await relationsOf(b.key)).find(
      (r) => r.issue.id === a.id,
    );
    if (!relation) throw new Error('no relation a → b');
    const path = `/issues/${b.key}/relations/${relation.id}`;
    const stale = await call(member, 'DELETE', `${path}?expectedVersion=2`);
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      currentVersion: 1,
    });
    expect((await call(member, 'DELETE', path)).status).toBe(400);

    const key = randomUUID();
    const removed = await call(
      member,
      'DELETE',
      `${path}?expectedVersion=1`,
      undefined,
      key,
    );
    expect(removed.status).toBe(204);
    const again = await call(
      member,
      'DELETE',
      `${path}?expectedVersion=1`,
      undefined,
      key,
    );
    expect(again.status).toBe(204);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect((await relationsOf(a.key)).some((r) => r.issue.id === b.id)).toBe(
      false,
    );

    // Through an issue it does not belong to, or with a made-up id, there is nothing to remove.
    const [cRelation] = await relationsOf(issues['c'].key);
    for (const wrong of [
      `/issues/${issues['d'].key}/relations/${randomUUID()}?expectedVersion=1`,
      `/issues/${a.key}/relations/${cRelation?.id}?expectedVersion=1`,
      `/issues/${a.key}/relations/not-a-uuid?expectedVersion=1`,
    ]) {
      const lost = await call(member, 'DELETE', wrong);
      expect(lost.status, wrong).toBe(404);
    }
  });

  it('validates input and needs an Idempotency-Key', async () => {
    const { a, d } = issues;
    for (const body of [
      { type: 'parent', target: d.key },
      { type: 'blocks' },
      {},
    ]) {
      expect(
        (await call(member, 'POST', `/issues/${a.key}/relations`, body)).status,
        JSON.stringify(body),
      ).toBe(400);
    }
    expect(
      (await relate(member, a.key, 'relates', d.key, null as unknown as string))
        .status,
    ).toBe(400);
  });

  it('deleting an issue removes its relations', async () => {
    const { d } = issues;
    await pool.query('delete from issue where id = $1', [d.id]);
    expect(
      (await relationsOf(issues['b'].key)).some((r) => r.issue.id === d.id),
    ).toBe(false);
  });
});
