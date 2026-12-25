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
  type IssueHistoryEntry,
  type IssueRelation,
  type IssueStatus,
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
import { hashPassword } from '@vectora-os/identity';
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
  history?: IssueHistoryEntry[];
  issue?: Issue;
  issues?: Issue[];
  nextBefore?: number | string | null;
  people?: { userId: string; email: string }[];
  project?: { id: string; key: string };
  relation?: IssueRelation;
  relations?: IssueRelation[];
  status?: IssueStatus;
  statuses?: IssueStatus[];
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
let ownerId: string;
let memberId: string;
let outsiderId: string;
/** VX's statuses by name, from the default set every new project gets. */
let st: Record<string, IssueStatus>;
/** How an issue in VX's status `name` carries it. */
const ref = (name: string) => {
  const { id, type, color } = st[name] as IssueStatus;
  return { id, name, type, color };
};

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
  ownerId = await addUser('owner@example.test');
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
  const statuses = await call(viewer, 'GET', '/projects/VX/issue-statuses');
  st = Object.fromEntries(
    (statuses.body.statuses ?? []).map((s) => [s.name, s]),
  );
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
      status: ref('Backlog'),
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
      'select from_status_id, from_status_name, to_status_id, to_status_name, to_status_type, changed_by from issue_status_history where issue_id = $1',
      [first.id],
    );
    expect(rows).toEqual([
      {
        from_status_id: null,
        from_status_name: null,
        to_status_id: st['Backlog']?.id,
        to_status_name: 'Backlog',
        to_status_type: 'backlog',
        changed_by: first.createdBy,
      },
    ]);
  });

  it('parallel creations get distinct numbers in order', async () => {
    const replies = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        call(owner, 'POST', '/projects/VX/issues', {
          title: `Parallel ${i}`,
          statusId: st[i % 2 ? 'Todo' : 'In progress']?.id,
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

  it('lists newest first, filters by status and by type and pages with nextBefore', async () => {
    const all = await call(viewer, 'GET', '/projects/vx/issues');
    expect(all.status).toBe(200);
    expect(all.body.issues?.map((i) => i.number)).toEqual(
      Array.from({ length: 13 }, (_, i) => 13 - i),
    );
    expect(all.body.nextBefore).toBeNull();

    const names = (r: Reply) =>
      new Set(r.body.issues?.map((i) => i.status.name));
    const todo = await call(
      viewer,
      'GET',
      `/projects/VX/issues?status=${st['Todo']?.id}`,
    );
    expect(names(todo)).toEqual(new Set(['Todo']));
    expect(todo.body.issues).toHaveLength(6);
    const two = await call(
      viewer,
      'GET',
      `/projects/VX/issues?status=${st['Todo']?.id},${st['Backlog']?.id}`,
    );
    expect(names(two)).toEqual(new Set(['Todo', 'Backlog']));
    const started = await call(
      viewer,
      'GET',
      '/projects/VX/issues?statusType=started',
    );
    expect(names(started)).toEqual(new Set(['In progress']));
    const notStarted = await call(
      viewer,
      'GET',
      '/projects/VX/issues?statusType=backlog,unstarted',
    );
    expect(names(notStarted)).toEqual(new Set(['Todo', 'Backlog']));
    // Both: an issue must match a listed status and a listed type.
    const both = await call(
      viewer,
      'GET',
      `/projects/VX/issues?status=${st['Todo']?.id}&statusType=started`,
    );
    expect(both.body.issues).toEqual([]);
    // A status of no issue here (or of another project) simply matches nothing.
    const unknown = await call(
      viewer,
      'GET',
      `/projects/VX/issues?status=${randomUUID()}`,
    );
    expect(unknown.status).toBe(200);
    expect(unknown.body.issues).toEqual([]);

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

    for (const query of [
      'status=todo',
      'statusType=in_progress',
      'limit=0',
      'limit=999',
      'before=x',
    ]) {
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
      { title: 'x', statusId: 'triage' },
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

  it('refuses a status that is not one of the project’s', async () => {
    await call(admin, 'POST', '/projects', {
      key: 'ELSE',
      name: 'Elsewhere',
      ownerEmail: 'owner@example.test',
    });
    const foreign = (await call(owner, 'GET', '/projects/ELSE/issue-statuses'))
      .body.statuses?.[0]?.id;
    for (const statusId of [foreign, randomUUID()]) {
      const refused = await call(owner, 'POST', '/projects/VX/issues', {
        title: 'x',
        statusId,
      });
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('STATUS_NOT_IN_PROJECT');
    }
  });

  it('creates an issue assigned to a person of the project, and no one else', async () => {
    const assigned = await call(owner, 'POST', '/projects/ELSE/issues', {
      title: 'Assigned at once',
      assigneeId: ownerId,
    });
    expect(assigned.status).toBe(201);
    expect(assigned.body.issue?.assigneeId).toBe(ownerId);

    // member@ is in VX, not in ELSE; outsider@ and a random id are in neither.
    for (const someone of [memberId, outsiderId, randomUUID()]) {
      const refused = await call(owner, 'POST', '/projects/ELSE/issues', {
        title: 'x',
        assigneeId: someone,
      });
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('ASSIGNEE_NOT_MEMBER');
    }
    const { rows } = await pool.query(
      `select count(*)::int n from issue i join project p on p.id = i.project_id
        where p.key = 'ELSE'`,
    );
    expect(rows[0].n).toBe(1);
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
      statusId: st['In progress']?.id,
      priority: 'urgent',
      expectedVersion: 1,
    };
    const changed = await patch(member, body, key);
    expect(changed.status).toBe(200);
    expect(changed.body.issue).toMatchObject({
      key: issue.key,
      title: 'Changed',
      status: ref('In progress'),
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
      expect.objectContaining({
        fromStatus: null,
        toStatus: { id: st['Backlog']?.id, name: 'Backlog', type: 'backlog' },
      }),
      expect.objectContaining({
        fromStatus: { id: st['Backlog']?.id, name: 'Backlog', type: 'backlog' },
        toStatus: {
          id: st['In progress']?.id,
          name: 'In progress',
          type: 'started',
        },
        changedBy: memberId,
      }),
    ]);
  });

  it('a change without a new status leaves the history alone', async () => {
    const changed = await patch(owner, {
      description: 'More detail',
      statusId: st['In progress']?.id,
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
      ['Todo', 'Done'].map((name) =>
        call(member, 'PATCH', `/issues/${other.key}`, {
          statusId: st[name]?.id,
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
      { statusId: 'triage', expectedVersion: 5 },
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
      issue: { id: b.id, key: b.key, title: b.title, status: ref('Backlog') },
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

describe('filters and counts of a project (VX-164)', () => {
  const PATH = '/projects/FLT';
  let status: Record<string, string>;

  beforeAll(async () => {
    await call(admin, 'POST', '/projects', {
      key: 'FLT',
      name: 'Filters',
      ownerEmail: 'owner@example.test',
    });
    await call(owner, 'POST', `${PATH}/members`, {
      email: 'member@example.test',
      role: 'member',
    });
    const { body } = await call(owner, 'GET', `${PATH}/issue-statuses`);
    status = Object.fromEntries(
      (body.statuses ?? []).map((s) => [s.name, s.id]),
    );
    for (const [who, name, priority, assigneeId] of [
      [owner, 'Todo', 'urgent', ownerId],
      [owner, 'Todo', 'none', null],
      [member, 'Todo', 'urgent', memberId],
      [member, 'Done', 'low', memberId],
    ] as const) {
      const created = await call(who, 'POST', `${PATH}/issues`, {
        title: `${name} ${priority}`,
        statusId: status[name],
        priority,
        assigneeId,
      });
      expect(created.status).toBe(201);
    }
  });

  const numbers = async (query: string, who = owner) =>
    (await call(who, 'GET', `${PATH}/issues?${query}`)).body.issues?.map(
      (i) => i.number,
    );

  it('an issue matches any value of a filter and all the filters', async () => {
    expect(await numbers('priority=urgent')).toEqual([3, 1]);
    expect(await numbers('priority=urgent,low')).toEqual([4, 3, 1]);
    expect(await numbers('assignee=me')).toEqual([1]);
    expect(await numbers('assignee=me', member)).toEqual([4, 3]);
    expect(await numbers('assignee=none')).toEqual([2]);
    expect(await numbers(`assignee=none,${memberId.toUpperCase()}`)).toEqual([
      4, 3, 2,
    ]);
    expect(await numbers('creator=me')).toEqual([2, 1]);
    expect(
      await numbers(
        `priority=urgent&creator=${memberId}&status=${status['Todo']}`,
      ),
    ).toEqual([3]);
    expect(await numbers(`assignee=${randomUUID()}`)).toEqual([]);
    expect(
      (await call(owner, 'GET', `${PATH}/issues?assignee=you`)).status,
    ).toBe(400);
  });

  it('counts each value with the other filters, not with its own', async () => {
    type Counts = Record<string, { id: string | null; count: number }[]>;
    const counts = async (query = '', who = owner) => {
      const reply = await call(who, 'GET', `${PATH}/issue-counts?${query}`);
      expect(reply.status).toBe(200);
      return Object.fromEntries(
        Object.entries(reply.body as unknown as Counts).map(
          ([name, values]) => [
            name,
            Object.fromEntries(values.map((v) => [String(v.id), v.count])),
          ],
        ),
      );
    };
    expect(await counts()).toEqual({
      status: { [status['Todo'] ?? '']: 3, [status['Done'] ?? '']: 1 },
      priority: { urgent: 2, none: 1, low: 1 },
      assignee: { [ownerId]: 1, [memberId]: 2, null: 1 },
      creator: { [ownerId]: 2, [memberId]: 2 },
    });
    expect(await counts(`priority=urgent&status=${status['Done']}`)).toEqual({
      status: { [status['Todo'] ?? '']: 2 },
      priority: { low: 1 },
      assignee: {},
      creator: {},
    });
  });

  it('says nothing about a project without a role in it', async () => {
    for (const who of [outsider, admin, viewer]) {
      expect((await call(who, 'GET', `${PATH}/issue-counts`)).status).toBe(404);
    }
    expect(
      (await call(owner, 'GET', `${PATH}/issue-counts?priority=p0`)).status,
    ).toBe(400);
  });
});

describe('issues of all projects (VX-129)', () => {
  /** Two projects of Ana's, one of them through a department, and one that is not hers. */
  let ana: Browser;
  let anaId: string;
  let strangerId: string;
  const keys = (r: Reply) => r.body.issues?.map((i) => i.key);
  const all = (query = '', who = ana) => call(who, 'GET', `/issues${query}`);

  beforeAll(async () => {
    anaId = await addUser('ana@example.test');
    strangerId = await addUser('stranger@example.test');
    ana = await signIn('ana@example.test');
    const stranger = await signIn('stranger@example.test');
    for (const body of [
      { key: 'ALLD', name: 'x', ownerEmail: 'ana@example.test' },
      { key: 'FOREIGN', name: 'x', ownerEmail: 'stranger@example.test' },
    ]) {
      await call(admin, 'POST', '/departments', body);
    }
    for (const [who, body] of [
      [admin, { key: 'ALLA', name: 'x', ownerEmail: 'ana@example.test' }],
      [ana, { key: 'ALLB', name: 'x', departmentKey: 'ALLD' }],
      [admin, { key: 'ALLX', name: 'x', ownerEmail: 'stranger@example.test' }],
      // Ana's own project in a department she has no role in.
      [stranger, { key: 'ALLF', name: 'x', departmentKey: 'FOREIGN' }],
    ] as const) {
      expect((await call(who, 'POST', '/projects', body)).status).toBe(201);
    }
    await call(stranger, 'POST', '/projects/ALLF/members', {
      email: 'ana@example.test',
      role: 'viewer',
    });
    // ALLB through the department only.
    await pool.query(
      `delete from project_member where user_id = $1
         and project_id = (select id from project where key = 'ALLB')`,
      [anaId],
    );
    for (const [who, key, priority] of [
      [ana, 'ALLA', 'high'],
      [ana, 'ALLB', 'low'],
      [stranger, 'ALLX', 'high'],
      [ana, 'ALLA', 'none'],
      [stranger, 'ALLF', 'urgent'],
    ] as const) {
      const made = await call(who, 'POST', `/projects/${key}/issues`, {
        title: 'x',
        priority,
      });
      expect(made.status).toBe(201);
    }
    const statuses = await call(ana, 'GET', '/projects/ALLA/issue-statuses');
    const changed = await call(ana, 'PATCH', '/issues/ALLA-1', {
      assigneeId: anaId,
      statusId: statuses.body.statuses?.find((s) => s.type === 'started')?.id,
      expectedVersion: 1,
    });
    expect(changed.status).toBe(200);
  });

  it('lists the issues of every project with a role, own or inherited, newest first', async () => {
    const reply = await all();
    expect(reply.status).toBe(200);
    expect(keys(reply)).toEqual(['ALLF-1', 'ALLA-2', 'ALLB-1', 'ALLA-1']);
    expect(reply.body.nextBefore).toBeNull();
    // People of those projects only, so nobody of VX.
    expect(reply.body.people).toEqual([
      { userId: anaId, email: 'ana@example.test' },
      { userId: strangerId, email: 'stranger@example.test' },
    ]);
  });

  it('shows nothing of other projects, whatever the filters name', async () => {
    const nothing = { issues: [], nextBefore: null, nextOffset: null };
    expect((await all('', admin)).body).toEqual({ ...nothing, people: [] });
    const { rows } = await pool.query(
      "select id from project where key = 'ALLX'",
    );
    for (const query of [
      'project=ALLX',
      `project=${rows[0].id}`,
      'project=NOSUCH',
      'department=NOSUCH',
      // A department she has no role in, though a project of hers is in it.
      'department=FOREIGN',
      'project=ALLX&creator=' + strangerId,
    ]) {
      expect((await all(`?${query}`)).body, query).toMatchObject(nothing);
    }
    expect((await fetch(`${base}/issues`)).status).toBe(401);
  });

  it('filters by project, department, status type, priority, assignee and creator', async () => {
    for (const [query, expected] of [
      ['project=alla', ['ALLA-2', 'ALLA-1']],
      ['project=ALLA,ALLF', ['ALLF-1', 'ALLA-2', 'ALLA-1']],
      ['department=ALLD', ['ALLB-1']],
      ['department=ALLD&project=ALLA', []],
      ['statusType=started', ['ALLA-1']],
      ['statusType=started,backlog&project=ALLA', ['ALLA-2', 'ALLA-1']],
      ['priority=high,low', ['ALLB-1', 'ALLA-1']],
      ['assignee=me', ['ALLA-1']],
      [`assignee=${anaId}`, ['ALLA-1']],
      ['assignee=none&project=ALLA', ['ALLA-2']],
      ['assignee=me,none&project=ALLA', ['ALLA-2', 'ALLA-1']],
      ['creator=me', ['ALLA-2', 'ALLB-1', 'ALLA-1']],
      [`creator=${strangerId}`, ['ALLF-1']],
      ['creator=me&priority=none', ['ALLA-2']],
    ] as const) {
      const reply = await all(`?${query}`);
      expect(reply.status, query).toBe(200);
      expect(keys(reply), query).toEqual(expected);
    }
    for (const query of ['statusType=todo', 'priority=p0', 'assignee=you']) {
      expect((await all(`?${query}`)).status, query).toBe(400);
    }
  });

  it('pages with nextBefore', async () => {
    const first = await all('?limit=3');
    expect(keys(first)).toEqual(['ALLF-1', 'ALLA-2', 'ALLB-1']);
    const second = await all(`?limit=3&before=${first.body.nextBefore}`);
    expect(keys(second)).toEqual(['ALLA-1']);
    expect(second.body.nextBefore).toBeNull();
  });

  it('sorts by key, update, priority, status or title, either way, in pages by offset', async () => {
    for (const [sort, expected] of [
      ['created', ['ALLA-1', 'ALLB-1', 'ALLA-2', 'ALLF-1']],
      ['-updated', ['ALLA-1', 'ALLF-1', 'ALLA-2', 'ALLB-1']],
      ['priority', ['ALLF-1', 'ALLA-1', 'ALLB-1', 'ALLA-2']],
      ['-priority', ['ALLA-2', 'ALLB-1', 'ALLA-1', 'ALLF-1']],
      // Backlog before started; equal ones newest first.
      ['status', ['ALLF-1', 'ALLA-2', 'ALLB-1', 'ALLA-1']],
      ['-status', ['ALLA-1', 'ALLF-1', 'ALLA-2', 'ALLB-1']],
    ] as const) {
      const reply = await all(`?sort=${sort}`);
      expect(reply.status, sort).toBe(200);
      expect(keys(reply), sort).toEqual(expected);
      expect(reply.body.nextBefore, sort).toBeNull();
    }
    const first = await all('?sort=priority&limit=3');
    expect(first.body.nextOffset).toBe(3);
    const second = await all('?sort=priority&limit=3&offset=3');
    expect(keys(second)).toEqual(['ALLA-2']);
    expect(second.body.nextOffset).toBeNull();
    expect((await all()).body.nextOffset).toBeNull();
    for (const query of ['sort=assignee', 'sort=priority&offset=-1']) {
      expect((await all(`?${query}`)).status, query).toBe(400);
    }
  });

  it('finds an issue by its key or number, in her projects only', async () => {
    for (const [query, expected] of [
      ['text=alla-1', ['ALLA-1']],
      ['text=ALLB-1', ['ALLB-1']],
      ['text=1', ['ALLF-1', 'ALLB-1', 'ALLA-1']],
      ['text=allx-1', []],
      ['text=nosuch-1', []],
    ] as const) {
      expect(keys(await all(`?${query}`)), query).toEqual(expected);
    }
  });

  it('finds issues by words of their text, in her projects only', async () => {
    const made = await call(ana, 'POST', '/projects/ALLA/issues', {
      title: 'Zeppelin lands',
      description: 'On the meadow',
    });
    expect(made.status).toBe(201);
    for (const [query, expected] of [
      ['text=zepp', ['ALLA-3']],
      ['text=meadow%20ZEPPELIN', ['ALLA-3']],
      ['text=zeppelin%20x', []],
      ['text=zepp&project=ALLB', []],
      // Every other issue is called "x", the one in ALLX too.
      ['text=x', ['ALLF-1', 'ALLA-2', 'ALLB-1', 'ALLA-1']],
      ['text=nosuch%20%7C%20x', []],
    ] as const) {
      const reply = await all(`?${query}`);
      expect(reply.status, query).toBe(200);
      expect(keys(reply), query).toEqual(expected);
    }
    expect((await all('?text=%20')).status).toBe(400);
  });
});

describe('project statuses (VX-130)', () => {
  let maintainer: Browser;
  /** ST's statuses by name, refreshed by `load()`. */
  let set: Record<string, IssueStatus>;
  const path = '/projects/ST/issue-statuses';
  const load = async () => {
    const reply = await call(viewer, 'GET', path);
    expect(reply.status).toBe(200);
    const statuses = reply.body.statuses ?? [];
    set = Object.fromEntries(statuses.map((s) => [s.name, s]));
    return statuses;
  };
  const change = (who: Browser, name: string, body: object) =>
    call(who, 'PATCH', `${path}/${set[name]?.id}`, {
      expectedVersion: set[name]?.version,
      ...body,
    });
  const remove = (who: Browser, name: string, moveTo?: string) =>
    call(
      who,
      'DELETE',
      `${path}/${set[name]?.id}?expectedVersion=${set[name]?.version}${moveTo ? `&moveTo=${moveTo}` : ''}`,
    );

  beforeAll(async () => {
    await addUser('maintainer@example.test');
    maintainer = await signIn('maintainer@example.test');
    await call(admin, 'POST', '/projects', {
      key: 'ST',
      name: 'Statuses',
      ownerEmail: 'owner@example.test',
    });
    for (const [email, role] of [
      ['maintainer@example.test', 'maintainer'],
      ['member@example.test', 'member'],
      ['viewer@example.test', 'viewer'],
    ]) {
      await call(owner, 'POST', '/projects/ST/members', { email, role });
    }
  });

  it('a new project gets the default set, in order, Backlog the default', async () => {
    const statuses = await load();
    expect(
      statuses.map(({ name, type, color, position, isDefault, version }) => ({
        name,
        type,
        color,
        position,
        isDefault,
        version,
      })),
    ).toEqual([
      {
        name: 'Backlog',
        type: 'backlog',
        color: 'neutral',
        position: 0,
        isDefault: true,
        version: 1,
      },
      {
        name: 'Todo',
        type: 'unstarted',
        color: 'neutral',
        position: 1,
        isDefault: false,
        version: 1,
      },
      {
        name: 'In progress',
        type: 'started',
        color: 'warning',
        position: 2,
        isDefault: false,
        version: 1,
      },
      {
        name: 'In review',
        type: 'started',
        color: 'info',
        position: 3,
        isDefault: false,
        version: 1,
      },
      {
        name: 'Done',
        type: 'done',
        color: 'success',
        position: 4,
        isDefault: false,
        version: 1,
      },
      {
        name: 'Canceled',
        type: 'canceled',
        color: 'neutral',
        position: 5,
        isDefault: false,
        version: 1,
      },
    ]);
    // Different projects, different statuses.
    expect(set['Backlog']?.id).not.toBe(st['Backlog']?.id);
  });

  it('roles: viewers read, maintainers change; members and viewers get 403, no role 404', async () => {
    for (const who of [member, viewer]) {
      expect(
        (await call(who, 'POST', path, { name: 'No', type: 'started' })).status,
      ).toBe(403);
      expect((await change(who, 'Todo', { name: 'No' })).status).toBe(403);
      expect((await remove(who, 'Canceled')).status).toBe(403);
    }
    for (const who of [outsider, admin]) {
      expect((await call(who, 'GET', path)).status).toBe(404);
      expect(
        (await call(who, 'POST', path, { name: 'No', type: 'started' })).status,
      ).toBe(404);
      expect((await change(who, 'Todo', { name: 'No' })).status).toBe(404);
      expect((await remove(who, 'Canceled')).status).toBe(404);
    }
    expect(
      (await call(viewer, 'GET', '/projects/NOPE/issue-statuses')).status,
    ).toBe(404);
    expect(await load()).toHaveLength(6);
  });

  it('a maintainer adds a status at a place; a repeat returns the same status; names are unique', async () => {
    const key = randomUUID();
    const body = {
      name: ' QA ',
      type: 'started',
      color: 'accent',
      position: 3,
    };
    const created = await call(maintainer, 'POST', path, body, key);
    expect(created.status).toBe(201);
    expect(created.body.status).toMatchObject({
      name: 'QA',
      type: 'started',
      color: 'accent',
      position: 3,
      isDefault: false,
      version: 1,
    });
    const again = await call(maintainer, 'POST', path, body, key);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body).toEqual(created.body);
    expect((await load()).map((s) => s.name)).toEqual([
      'Backlog',
      'Todo',
      'In progress',
      'QA',
      'In review',
      'Done',
      'Canceled',
    ]);

    const taken = await call(owner, 'POST', path, { name: 'qa', type: 'done' });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('STATUS_NAME_TAKEN');
    for (const bad of [
      { name: 'x', type: 'in_progress' },
      { name: ' ', type: 'started' },
      { name: 'x', type: 'started', color: 'pink' },
    ]) {
      expect(
        (await call(owner, 'POST', path, bad)).status,
        JSON.stringify(bad),
      ).toBe(400);
    }
    expect(
      (
        await call(
          owner,
          'POST',
          path,
          { name: 'No key', type: 'started' },
          null,
        )
      ).status,
    ).toBe(400);
  });

  it('renames, recolours and moves a status at the version seen; issues show the new name, history the old', async () => {
    const issue = (
      await call(member, 'POST', '/projects/ST/issues', {
        title: 'In QA',
        statusId: set['QA']?.id,
      })
    ).body.issue as Issue;
    expect(issue.status).toEqual({
      id: set['QA']?.id,
      name: 'QA',
      type: 'started',
      color: 'accent',
    });

    const renamed = await change(maintainer, 'QA', {
      name: 'Testing',
      color: 'info',
      position: 0,
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.status).toMatchObject({
      name: 'Testing',
      color: 'info',
      position: 0,
      version: 2,
    });
    const statuses = await load();
    expect(statuses.map((s) => s.name)).toEqual([
      'Testing',
      'Backlog',
      'Todo',
      'In progress',
      'In review',
      'Done',
      'Canceled',
    ]);
    expect(statuses.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(
      (await call(viewer, 'GET', `/issues/${issue.key}`)).body.issue?.status
        .name,
    ).toBe('Testing');
    const history = await call(viewer, 'GET', `/issues/${issue.key}/history`);
    expect(history.body.history?.[0]?.toStatus.name).toBe('QA');

    // Moving to the end clamps to the last place.
    expect(
      (await change(maintainer, 'Testing', { position: 99 })).body.status
        ?.position,
    ).toBe(6);
    await load();

    const stale = await call(
      maintainer,
      'PATCH',
      `${path}/${set['Testing']?.id}`,
      {
        name: 'Late',
        expectedVersion: 1,
      },
    );
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
    expect(stale.body.currentVersion).toBe(3);
  });

  it('keeps one default of type backlog or unstarted, and a done status', async () => {
    const tooEarly = await change(maintainer, 'In progress', {
      isDefault: true,
    });
    expect(tooEarly.status).toBe(422);
    expect(tooEarly.body.code).toBe('DEFAULT_STATUS_TYPE');
    const typed = await change(maintainer, 'Backlog', { type: 'started' });
    expect(typed.status).toBe(422);
    expect(typed.body.code).toBe('DEFAULT_STATUS_TYPE');
    const lastDone = await change(maintainer, 'Done', { type: 'started' });
    expect(lastDone.status).toBe(422);
    expect(lastDone.body.code).toBe('LAST_DONE_STATUS');

    const made = await change(maintainer, 'Todo', { isDefault: true });
    expect(made.status).toBe(200);
    const statuses = await load();
    expect(statuses.filter((s) => s.isDefault).map((s) => s.name)).toEqual([
      'Todo',
    ]);
    // A new issue without a status starts in the new default.
    const created = await call(member, 'POST', '/projects/ST/issues', {
      title: 'Where?',
    });
    expect(created.body.issue?.status.name).toBe('Todo');
  });

  it('deletes a status, moving its issues with a history entry; the default and the last done stay', async () => {
    expect((await remove(maintainer, 'Todo')).body.code).toBe('DEFAULT_STATUS');
    expect((await remove(maintainer, 'Done')).body.code).toBe(
      'LAST_DONE_STATUS',
    );

    const issue = (
      await call(
        member,
        'GET',
        `/projects/ST/issues?status=${set['Testing']?.id}`,
      )
    ).body.issues?.[0] as Issue;
    const inUse = await remove(maintainer, 'Testing');
    expect(inUse.status).toBe(422);
    expect(inUse.body).toMatchObject({ code: 'STATUS_IN_USE', issues: 1 });
    const elsewhere = await remove(maintainer, 'Testing', st['Done']?.id);
    expect(elsewhere.body.code).toBe('MOVE_TO_INVALID');
    expect(
      (await remove(maintainer, 'Testing', set['Testing']?.id)).body.code,
    ).toBe('MOVE_TO_INVALID');

    const key = randomUUID();
    const url = `${path}/${set['Testing']?.id}?expectedVersion=${set['Testing']?.version}&moveTo=${set['In review']?.id}`;
    const deleted = await call(maintainer, 'DELETE', url, undefined, key);
    expect(deleted.status).toBe(204);
    const again = await call(maintainer, 'DELETE', url, undefined, key);
    expect(again.status).toBe(204);
    expect(again.headers.get('idempotent-replayed')).toBe('true');

    const statuses = await load();
    expect(statuses.map((s) => s.name)).not.toContain('Testing');
    expect(statuses.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5]);
    const moved = (await call(viewer, 'GET', `/issues/${issue.key}`)).body
      .issue as Issue;
    expect(moved.status.name).toBe('In review');
    expect(moved.version).toBe(issue.version + 1);
    const history = (await call(viewer, 'GET', `/issues/${issue.key}/history`))
      .body.history;
    expect(history?.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      [null, { id: null, name: 'QA', type: 'started' }],
      [
        { id: null, name: 'Testing', type: 'started' },
        { id: set['In review']?.id, name: 'In review', type: 'started' },
      ],
    ]);

    // An unused status needs no target; another `done` status can go once one remains.
    const unused = await call(maintainer, 'POST', path, {
      name: 'Shipped',
      type: 'done',
    });
    expect(unused.status).toBe(201);
    await load();
    expect((await remove(maintainer, 'Shipped')).status).toBe(204);
    expect((await remove(maintainer, 'Canceled')).status).toBe(204);
  });

  it('an issue cannot move to a status of another project', async () => {
    const issue = (
      await call(member, 'POST', '/projects/ST/issues', { title: 'Stay' })
    ).body.issue as Issue;
    const refused = await call(member, 'PATCH', `/issues/${issue.key}`, {
      statusId: st['Done']?.id,
      expectedVersion: 1,
    });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('STATUS_NOT_IN_PROJECT');
  });
});
