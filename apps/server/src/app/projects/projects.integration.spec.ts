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
import { DATABASE } from '../database/database.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { identityConfigFromEnv } from '../identity/identity.config.js';
import { IdentityModule } from '../identity/identity.module.js';
import { hashPassword } from '../identity/password.js';
import { McpModule } from '../mcp/mcp.module.js';
import {
  PROJECTS_READER,
  type ProjectsReader,
} from '../mcp/projects.reader.js';
import { ObjectKeysModule } from '../object-keys/object-keys.module.js';
import { ObjectKeysService } from '../object-keys/object-keys.service.js';
import { POSTGRES_IMAGE } from '../queue/queue.testing.js';
import type { Database } from '@vectora-os/db';
import { ProjectsModule } from './projects.module.js';

const silent: MigrationLogger = { log: () => undefined, warn: () => undefined };
const PASSWORD = 'correct horse battery staple';

let container: StartedPostgreSqlContainer;
let dataDir: string;
let app: INestApplication;
let pool: pg.Pool;
let base: string;

interface Body {
  [key: string]: unknown;
  project?: { id: string; key: string; name: string; version: number };
  projects?: { id: string; key: string }[];
  member?: { userId: string; email: string; role: string; version: number };
  members?: { userId: string; email: string; role: string; version: number }[];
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
let viewer: Browser;
let outsider: Browser;
let ownerId: string;
let viewerId: string;

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  dataDir = await mkdtemp(join(tmpdir(), 'vectora-projects-'));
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
      McpModule,
    ],
  }).compile();
  app = moduleRef.createNestApplication(new NodeAdapter(), { logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}/api`;

  await addUser('admin@example.test', true);
  ownerId = await addUser('owner@example.test');
  viewerId = await addUser('viewer@example.test');
  await addUser('outsider@example.test');
  admin = await signIn('admin@example.test');
  owner = await signIn('owner@example.test');
  viewer = await signIn('viewer@example.test');
  outsider = await signIn('outsider@example.test');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await pool?.end();
  await container?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
}, 60_000);

describe('/api/projects', () => {
  let projectId: string;

  it('an instance admin creates a project with an owner; a repeat returns the same result', async () => {
    const key = randomUUID();
    const body = {
      key: 'VX',
      name: 'Vectora',
      ownerEmail: 'owner@example.test',
    };
    const created = await call(admin, 'POST', '/projects', body, key);
    expect(created.status).toBe(201);
    expect(created.body.project).toMatchObject({
      key: 'VX',
      name: 'Vectora',
      version: 1,
    });
    projectId = created.body.project?.id ?? '';

    const again = await call(admin, 'POST', '/projects', body, key);
    expect(again.status).toBe(201);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body).toEqual(created.body);
    const { rows } = await pool.query(
      "select count(*)::int n from project where key = 'VX'",
    );
    expect(rows[0].n).toBe(1);

    const changed = await call(
      admin,
      'POST',
      '/projects',
      { ...body, name: 'Other' },
      key,
    );
    expect(changed.status).toBe(409);
    expect(changed.body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('parallel repeats with one key create one project', async () => {
    const key = randomUUID();
    const body = { key: 'PAR', name: 'Parallel' };
    const replies = await Promise.all(
      Array.from({ length: 5 }, () =>
        call(admin, 'POST', '/projects', body, key),
      ),
    );
    expect(replies.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(replies.map((r) => r.body.project?.id)).size).toBe(1);
    const { rows } = await pool.query(
      "select count(*)::int n from project where key = 'PAR'",
    );
    expect(rows[0].n).toBe(1);
  });

  it('every mutation needs an Idempotency-Key', async () => {
    const reply = await call(
      admin,
      'POST',
      '/projects',
      { key: 'NOKEY', name: 'x' },
      null,
    );
    expect(reply.status).toBe(400);
    expect(reply.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('keys are 2–10 capitals and digits, unique; "*" is not a key', async () => {
    for (const key of ['*', 'vx', 'V', '1AB', 'TOOLONGKEY1', 'A-B']) {
      expect(
        (await call(admin, 'POST', '/projects', { key, name: 'x' })).status,
      ).toBe(400);
    }
    const taken = await call(admin, 'POST', '/projects', {
      key: 'VX',
      name: 'Again',
    });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('PROJECT_KEY_TAKEN');
  });

  it('only an instance admin creates projects', async () => {
    const reply = await call(owner, 'POST', '/projects', {
      key: 'MINE',
      name: 'Mine',
    });
    expect(reply.status).toBe(403);
  });

  it('a project is visible to its members only; the admin needs a role too', async () => {
    const mine = await call(owner, 'GET', '/projects');
    expect(mine.body.projects?.map((p) => p.key)).toEqual(['VX']);
    expect((await call(owner, 'GET', `/projects/${projectId}`)).status).toBe(
      200,
    );

    for (const who of [outsider, admin]) {
      expect((await call(who, 'GET', `/projects/${projectId}`)).status).toBe(
        404,
      );
      expect(
        (await call(who, 'GET', `/projects/${projectId}/members`)).status,
      ).toBe(404);
    }
    expect((await call(outsider, 'GET', '/projects')).body.projects).toEqual(
      [],
    );
    // the admin created PAR without an owner email: they own it, and only it shows
    expect(
      (await call(admin, 'GET', '/projects')).body.projects?.map((p) => p.key),
    ).toEqual(['PAR']);
    expect((await call(owner, 'GET', '/projects/not-a-uuid')).status).toBe(404);
    expect((await call(owner, 'GET', `/projects/${randomUUID()}`)).status).toBe(
      404,
    );
  });

  it('the owner adds members by email; mistakes are named', async () => {
    const added = await call(owner, 'POST', `/projects/${projectId}/members`, {
      email: 'Viewer@Example.test',
      role: 'viewer',
    });
    expect(added.status).toBe(201);
    expect(added.body.member).toMatchObject({
      userId: viewerId,
      role: 'viewer',
      version: 1,
    });

    const again = await call(owner, 'POST', `/projects/${projectId}/members`, {
      email: 'viewer@example.test',
      role: 'member',
    });
    expect(again.body.code).toBe('ALREADY_MEMBER');
    const unknown = await call(
      owner,
      'POST',
      `/projects/${projectId}/members`,
      {
        email: 'nobody@example.test',
        role: 'viewer',
      },
    );
    expect(unknown.status).toBe(422);
    expect(unknown.body.code).toBe('USER_NOT_FOUND');

    const members = await call(viewer, 'GET', `/projects/${projectId}/members`);
    expect(members.body.members?.map((m) => [m.email, m.role])).toEqual([
      ['owner@example.test', 'owner'],
      ['viewer@example.test', 'viewer'],
    ]);
  });

  it('a viewer reads but changes nothing', async () => {
    expect((await call(viewer, 'GET', `/projects/${projectId}`)).status).toBe(
      200,
    );
    expect(
      (
        await call(viewer, 'PATCH', `/projects/${projectId}`, {
          name: 'x',
          expectedVersion: 1,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(viewer, 'POST', `/projects/${projectId}/members`, {
          email: 'outsider@example.test',
          role: 'viewer',
        })
      ).status,
    ).toBe(403);
  });

  it('updates need the current version', async () => {
    const ok = await call(owner, 'PATCH', `/projects/${projectId}`, {
      description: 'Workspace for agents',
      expectedVersion: 1,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.project?.version).toBe(2);

    const stale = await call(owner, 'PATCH', `/projects/${projectId}`, {
      name: 'Lost update',
      expectedVersion: 1,
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      currentVersion: 2,
    });
    expect(
      (
        await call(owner, 'PATCH', `/projects/${projectId}`, {
          expectedVersion: 2,
        })
      ).status,
    ).toBe(400);
  });

  it('a project keeps at least one owner', async () => {
    const demote = await call(
      owner,
      'PATCH',
      `/projects/${projectId}/members/${ownerId}`,
      {
        role: 'maintainer',
        expectedVersion: 1,
      },
    );
    expect(demote.body.code).toBe('LAST_OWNER');
    const leave = await call(
      owner,
      'DELETE',
      `/projects/${projectId}/members/${ownerId}?expectedVersion=1`,
    );
    expect(leave.body.code).toBe('LAST_OWNER');
  });

  it('member changes need the current version; removal works', async () => {
    const promote = await call(
      owner,
      'PATCH',
      `/projects/${projectId}/members/${viewerId}`,
      {
        role: 'member',
        expectedVersion: 1,
      },
    );
    expect(promote.body.member).toMatchObject({ role: 'member', version: 2 });
    const stale = await call(
      owner,
      'PATCH',
      `/projects/${projectId}/members/${viewerId}`,
      {
        role: 'maintainer',
        expectedVersion: 1,
      },
    );
    expect(stale.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      currentVersion: 2,
    });
    const removed = await call(
      owner,
      'DELETE',
      `/projects/${projectId}/members/${viewerId}?expectedVersion=2`,
    );
    expect(removed.status).toBe(204);
    expect((await call(viewer, 'GET', `/projects/${projectId}`)).status).toBe(
      404,
    );
  });

  it('an instance admin may make someone an owner, nothing else', async () => {
    const viewerRole = await call(
      admin,
      'POST',
      `/projects/${projectId}/members`,
      {
        email: 'outsider@example.test',
        role: 'viewer',
      },
    );
    expect(viewerRole.status).toBe(404);
    const ownerRole = await call(
      admin,
      'POST',
      `/projects/${projectId}/members`,
      {
        email: 'outsider@example.test',
        role: 'owner',
      },
    );
    expect(ownerRole.status).toBe(201);
    // ...and still sees nothing of the project
    expect((await call(admin, 'GET', `/projects/${projectId}`)).status).toBe(
      404,
    );
    // the new owner can now demote the first one: two owners
    const demote = await call(
      outsider,
      'PATCH',
      `/projects/${projectId}/members/${ownerId}`,
      {
        role: 'maintainer',
        expectedVersion: 1,
      },
    );
    expect(demote.status).toBe(200);
  });

  describe('by key (VX-ADR-34)', () => {
    // A project of its own: earlier tests changed who holds which role in VX.
    let keysId: string;

    beforeAll(async () => {
      const created = await call(admin, 'POST', '/projects', {
        key: 'KEYS',
        name: 'Keys',
        ownerEmail: 'owner@example.test',
      });
      keysId = created.body.project?.id ?? '';
    });

    it('a project is found by its key, in any case; a foreign or unknown key is 404', async () => {
      for (const ref of ['KEYS', 'keys', keysId]) {
        const reply = await call(owner, 'GET', `/projects/${ref}`);
        expect(reply.status, ref).toBe(200);
        expect(reply.body.project?.id).toBe(keysId);
      }
      expect((await call(owner, 'GET', '/projects/KEYS/members')).status).toBe(
        200,
      );
      // Without a role a real key answers exactly like a missing one.
      const foreign = await call(outsider, 'GET', '/projects/KEYS');
      const missing = await call(outsider, 'GET', '/projects/NOPE');
      expect(foreign.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(foreign.body).toEqual(missing.body);
      for (const ref of ['KEYS-1', 'K', '*', '%27--']) {
        expect((await call(owner, 'GET', `/projects/${ref}`)).status, ref).toBe(
          404,
        );
      }
    });

    it('mutations accept the key and share idempotency with the id', async () => {
      const current = await call(owner, 'GET', '/projects/KEYS');
      const key = randomUUID();
      const body = {
        description: 'Changed through its key',
        expectedVersion: current.body.project?.version,
      };
      const byKey = await call(owner, 'PATCH', '/projects/KEYS', body, key);
      expect(byKey.status).toBe(200);
      // The same request through the id is the same operation: a replay, not a second change.
      const byId = await call(owner, 'PATCH', `/projects/${keysId}`, body, key);
      expect(byId.status).toBe(200);
      expect(byId.headers.get('idempotent-replayed')).toBe('true');
      expect(byId.body).toEqual(byKey.body);
      expect(
        (await call(outsider, 'PATCH', '/projects/KEYS', body)).status,
      ).toBe(404);
    });
  });

  it('MCP project_get reads the project from the database', async () => {
    const reader = app.get<ProjectsReader>(PROJECTS_READER);
    expect(await reader.get(projectId)).toMatchObject({
      key: 'VX',
    });
    expect((await reader.get('vx'))?.id).toBe(projectId);
    expect(await reader.get('demo')).toBeUndefined();
    expect(await reader.get(randomUUID())).toBeUndefined();
  });
});

describe('object keys (VX-ADR-34)', () => {
  async function newProject(key: string): Promise<string> {
    const reply = await call(admin, 'POST', '/projects', { key, name: key });
    if (reply.status !== 201) throw new Error(`create ${key}: ${reply.status}`);
    return reply.body.project?.id ?? '';
  }

  it('numbers objects per project and kind from 1, without duplicates under load', async () => {
    const keys = app.get(ObjectKeysService);
    const db = app.get<Database>(DATABASE);
    const a = await newProject('NUMA');
    const b = await newProject('NUMB');

    const numbers = await Promise.all(
      Array.from({ length: 25 }, () =>
        db.transaction((tx) => keys.allocate(tx, a, 'issue')),
      ),
    );
    expect([...numbers].sort((x, y) => x - y)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );
    // Another kind and another project count on their own.
    expect(await db.transaction((tx) => keys.allocate(tx, a, 'decision'))).toBe(
      1,
    );
    expect(await db.transaction((tx) => keys.allocate(tx, b, 'issue'))).toBe(1);
  });

  it('a rolled-back creation gives its number back', async () => {
    const keys = app.get(ObjectKeysService);
    const db = app.get<Database>(DATABASE);
    const project = await newProject('ROLL');
    await db
      .transaction(async (tx) => {
        await keys.allocate(tx, project, 'issue');
        throw new Error('creation failed');
      })
      .catch(() => undefined);
    expect(
      await db.transaction((tx) => keys.allocate(tx, project, 'issue')),
    ).toBe(1);
  });

  it('keeps the old key of a moved object as an alias', async () => {
    const keys = app.get(ObjectKeysService);
    const db = app.get<Database>(DATABASE);
    const target = randomUUID();
    await db.transaction((tx) => keys.addAlias(tx, 'vx-7', 'issue', target));
    expect(await keys.resolveAlias('VX-7', 'issue')).toBe(target);
    expect(await keys.resolveAlias('vx-7', 'issue')).toBe(target);
    expect(await keys.resolveAlias('VX-7', 'decision')).toBeUndefined();
    expect(await keys.resolveAlias('VX-8', 'issue')).toBeUndefined();
    await expect(
      db.transaction((tx) => keys.addAlias(tx, 'VX-ADR-1', 'issue', target)),
    ).rejects.toThrow();
  });
});
