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
  type Document,
  DOCUMENT_BODY_MAX_LENGTH,
  type DocumentLink,
  type DocumentSummary,
  type DocumentVersion,
  SESSION_COOKIE,
} from '@vectora-os/contracts';
import type { MigrationLogger } from '@vectora-os/db';
import { hashPassword } from '@vectora-os/identity';
import { randomUUID } from 'node:crypto';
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
import { IssuesModule } from '../issues/issues.module.js';
import { ObjectKeysModule } from '../object-keys/object-keys.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { POSTGRES_IMAGE } from '../queue/queue.testing.js';
import { DocumentsModule } from './documents.module.js';

const silent: MigrationLogger = { log: () => undefined, warn: () => undefined };
const PASSWORD = 'correct horse battery staple';

let container: StartedPostgreSqlContainer;
let app: INestApplication;
let pool: pg.Pool;
let base: string;

interface Body {
  [key: string]: unknown;
  code?: string;
  currentVersion?: number;
  document: Document;
  issue: { id: string; key: string };
  link: DocumentLink;
  links: DocumentLink[];
  documents: DocumentSummary[];
  version: DocumentVersion;
  versions: DocumentVersion[];
  nextBefore: number | string | null;
  people: { userId: string; email: string }[];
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

async function ok(reply: Promise<Reply>, status = 200): Promise<Body> {
  const { status: actual, body } = await reply;
  expect({ status: actual, body }).toMatchObject({ status });
  return body;
}

const ids: Record<string, string> = {};
async function person(name: string, admin = false): Promise<Browser> {
  const email = `${name}@example.test`;
  const { rows } = await pool.query(
    'insert into app_user (email, password_hash, is_instance_admin) values ($1, $2, $3) returning id',
    [email, await hashPassword(PASSWORD), admin],
  );
  ids[name] = rows[0].id;
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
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

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  const url = container.getConnectionUri();
  await prepareDatabase(
    'all',
    migrationConfigFromEnv({
      DATABASE_URL: url,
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
      DocumentsModule.forRoot(true),
    ],
  }).compile();
  app = moduleRef.createNestApplication(new NodeAdapter(), { logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}/api`;

  admin = await person('admin', true);
  owner = await person('owner');
  member = await person('member');
  viewer = await person('viewer');
  outsider = await person('outsider');
  for (const key of ['VX', 'CORE']) {
    await ok(
      call(admin, 'POST', '/projects', {
        key,
        name: key,
        ownerEmail: 'owner@example.test',
      }),
      201,
    );
  }
  for (const role of ['member', 'viewer']) {
    await ok(
      call(owner, 'POST', '/projects/VX/members', {
        email: `${role}@example.test`,
        role,
      }),
      201,
    );
  }
}, 180_000);

afterAll(async () => {
  await app?.close();
  await pool?.end();
  await container?.stop();
}, 60_000);

const create = async (body: object, project = 'VX', who = member) =>
  (await ok(call(who, 'POST', `/projects/${project}/documents`, body), 201))
    .document;

describe('documents (VX-16)', () => {
  it('a member creates one with a key of its own; a repeat returns the same', async () => {
    const key = randomUUID();
    const input = { title: ' Plan ', body: '# Plan\n\n  as *written*\r\n' };
    const first = await call(
      member,
      'POST',
      '/projects/VX/documents',
      input,
      key,
    );
    const again = await call(
      member,
      'POST',
      '/projects/vx/documents',
      input,
      key,
    );
    expect(first.status).toBe(201);
    expect(first.body.document).toMatchObject({
      key: 'VX-DOC-1',
      projectKey: 'VX',
      title: 'Plan',
      body: input.body,
      version: 1,
      createdBy: ids['member'],
      updatedBy: ids['member'],
    });
    expect(again.status).toBe(201);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(again.body).toEqual(first.body);

    // Its own count in each project, apart from issues.
    expect((await create({ title: 'x' })).key).toBe('VX-DOC-2');
    expect((await create({ title: 'x' }, 'CORE', owner)).key).toBe(
      'CORE-DOC-1',
    );
  });

  it('is found by its key in any case, its id and an old key; nothing else', async () => {
    const { id, key } = await create({ title: 'Found' });
    await pool.query(
      "insert into object_key_alias (key, kind, target_id) values ('VX-DOC-900', 'document', $1)",
      [id],
    );
    for (const ref of [key, key.toLowerCase(), id, 'vx-doc-900']) {
      const { document } = await ok(call(viewer, 'GET', `/documents/${ref}`));
      expect(document.key, ref).toBe(key);
    }
    for (const ref of ['VX-DOC-999', 'VX-1', 'nonsense', randomUUID()]) {
      const reply = await call(viewer, 'GET', `/documents/${ref}`);
      expect(reply.status, ref).toBe(404);
      expect(reply.body.code, ref).toBe('DOCUMENT_NOT_FOUND');
    }
  });

  it('each change makes a version and loses none', async () => {
    const { key } = await create({ title: 'One', body: 'first' });
    const path = `/documents/${key}`;
    const second = await ok(
      call(owner, 'PATCH', path, { body: 'second', expectedVersion: 1 }),
    );
    expect(second.document).toMatchObject({
      title: 'One',
      body: 'second',
      version: 2,
      createdBy: ids['member'],
      updatedBy: ids['owner'],
    });
    await ok(call(member, 'PATCH', path, { title: 'Two', expectedVersion: 2 }));

    const { versions, nextBefore } = await ok(
      call(viewer, 'GET', `${path}/versions`),
    );
    expect(nextBefore).toBeNull();
    expect(versions.map((v) => [v.version, v.title, v.createdBy])).toEqual([
      [3, 'Two', ids['member']],
      [2, 'One', ids['owner']],
      [1, 'One', ids['member']],
    ]);
    expect(JSON.stringify(versions)).not.toContain('second');

    const old = await ok(call(viewer, 'GET', `${path}/versions/1`));
    expect(old.version).toMatchObject({ title: 'One', body: 'first' });
  });

  it('a change that changes nothing makes no version', async () => {
    const { key } = await create({ title: 'Same', body: 'text' });
    const { document } = await ok(
      call(member, 'PATCH', `/documents/${key}`, {
        title: 'Same',
        body: 'text',
        expectedVersion: 1,
      }),
    );
    expect(document.version).toBe(1);
  });

  it('a change at an old version is refused and names the current one', async () => {
    const { key } = await create({ title: 'Race', body: '' });
    const path = `/documents/${key}`;
    // All at once, from the same version: exactly one wins.
    const replies = await Promise.all(
      ['a', 'b', 'c', 'd'].map((body) =>
        call(member, 'PATCH', path, { body, expectedVersion: 1 }),
      ),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    const refused = replies.find((r) => r.status === 409);
    expect(refused?.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      currentVersion: 2,
    });
    const { versions } = await ok(call(viewer, 'GET', `${path}/versions`));
    expect(versions).toHaveLength(2);
  });

  it('brings an earlier version back as a new one', async () => {
    const { key } = await create({ title: 'Good', body: 'good' });
    const path = `/documents/${key}`;
    await ok(
      call(member, 'PATCH', path, {
        title: 'Bad',
        body: 'bad',
        expectedVersion: 1,
      }),
    );
    const idempotencyKey = randomUUID();
    const restore = () =>
      call(
        member,
        'POST',
        `${path}/restore`,
        { version: 1, expectedVersion: 2 },
        idempotencyKey,
      );
    const { document } = await ok(restore());
    expect(document).toMatchObject({ title: 'Good', body: 'good', version: 3 });
    expect((await ok(restore())).document.version).toBe(3);

    const { versions } = await ok(call(viewer, 'GET', `${path}/versions`));
    expect(versions.map((v) => [v.version, v.title, v.restoredFrom])).toEqual([
      [3, 'Good', 1],
      [2, 'Bad', null],
      [1, 'Good', null],
    ]);

    const stale = await call(member, 'POST', `${path}/restore`, {
      version: 1,
      expectedVersion: 2,
    });
    expect(stale.body.code).toBe('VERSION_CONFLICT');
    for (const version of [99, 2_147_483_647]) {
      const missing = await call(member, 'POST', `${path}/restore`, {
        version,
        expectedVersion: 3,
      });
      expect(missing.status).toBe(404);
      expect(missing.body.code).toBe('DOCUMENT_VERSION_NOT_FOUND');
    }
  });

  it('the database itself refuses to change a version', async () => {
    const { id } = await create({ title: 'Kept', body: 'kept' });
    for (const change of [
      "body = 'x'",
      "title = 'x'",
      'version = 7',
      'created_at = now()',
      `created_by = '${ids['owner']}'`,
    ]) {
      await expect(
        pool.query(
          `update document_version set ${change} where document_id = $1`,
          [id],
        ),
        change,
      ).rejects.toThrow('cannot be changed');
    }
  });

  it('outlives the account of its author', async () => {
    const leaver = await person('leaver');
    await ok(
      call(owner, 'POST', '/projects/VX/members', {
        email: 'leaver@example.test',
        role: 'member',
      }),
      201,
    );
    const { key } = await create({ title: 'Left behind' }, 'VX', leaver);
    await pool.query('delete from app_user where id = $1', [ids['leaver']]);
    const { document } = await ok(call(viewer, 'GET', `/documents/${key}`));
    expect(document).toMatchObject({ createdBy: null, updatedBy: null });
  });

  it('lists the newest first, without texts, in pages', async () => {
    for (const title of ['L1', 'L2', 'L3']) {
      await create({ title, body: 'secret text' }, 'CORE', owner);
    }
    const first = await ok(
      call(owner, 'GET', '/projects/core/documents?limit=2'),
    );
    expect(first.documents.map((d) => d.title)).toEqual(['L3', 'L2']);
    expect(JSON.stringify(first)).not.toContain('secret text');
    const rest = await ok(
      call(
        owner,
        'GET',
        `/projects/core/documents?limit=2&before=${first.nextBefore}`,
      ),
    );
    expect(rest.documents.map((d) => d.title)).toEqual(['L1', 'x']);
    expect(rest.nextBefore).toBeNull();
    expect(
      (await call(owner, 'GET', '/projects/core/documents?limit=0')).status,
    ).toBe(400);

    const { key } = await create({ title: 'V' }, 'CORE', owner);
    for (const [i, title] of ['a', 'b'].entries()) {
      await ok(
        call(owner, 'PATCH', `/documents/${key}`, {
          title,
          expectedVersion: i + 1,
        }),
      );
    }
    const page = await ok(
      call(owner, 'GET', `/documents/${key}/versions?limit=1&before=3`),
    );
    expect(page.versions.map((v) => v.version)).toEqual([2]);
    expect(page.nextBefore).toBe(2);
  });

  it('takes the longest text, in any alphabet, and no longer one', async () => {
    const body = 'я'.repeat(DOCUMENT_BODY_MAX_LENGTH);
    const { key } = await create({ title: 'Long', body });
    const { document } = await ok(call(viewer, 'GET', `/documents/${key}`));
    expect(document.body).toBe(body);
    const longer = await call(member, 'PATCH', `/documents/${key}`, {
      body: `${body}я`,
      expectedVersion: 1,
    });
    expect(longer.status).toBe(400);
    const huge = await call(member, 'PATCH', `/documents/${key}`, {
      body: 'x'.repeat(2_000_000),
      expectedVersion: 1,
    });
    expect(huge.status).toBe(413);
  });

  it('a deleted document is gone until it is brought back, as it was', async () => {
    const { key, id } = await create({ title: 'Gone', body: 'text' });
    const path = `/documents/${key}`;
    await ok(call(member, 'PATCH', path, { body: 'v2', expectedVersion: 1 }));
    const stale = await call(member, 'DELETE', `${path}?expectedVersion=1`);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
    expect((await call(member, 'DELETE', path)).status).toBe(400);
    expect(
      (await call(viewer, 'DELETE', `${path}?expectedVersion=2`)).status,
    ).toBe(403);

    const idempotencyKey = randomUUID();
    for (let i = 0; i < 2; i++) {
      const deleted = await call(
        member,
        'DELETE',
        `${path}?expectedVersion=2`,
        undefined,
        idempotencyKey,
      );
      expect(deleted.status).toBe(204);
    }
    for (const [method, at, body] of [
      ['GET', path],
      ['GET', `/documents/${id}`],
      ['GET', `${path}/versions`],
      ['GET', `${path}/versions/1`],
      ['PATCH', path, { body: 'x', expectedVersion: 2 }],
      ['POST', `${path}/restore`, { version: 1, expectedVersion: 2 }],
      ['DELETE', `${path}?expectedVersion=2`],
    ] as [string, string, object?][]) {
      const reply = await call(member, method, at, body);
      expect(reply.status, `${method} ${at}`).toBe(404);
      expect(reply.body.code).toBe('DOCUMENT_NOT_FOUND');
    }
    const listed = async (who: Browser, query = '') =>
      (await ok(call(who, 'GET', `/documents${query}`))).documents.map(
        (d) => d.key,
      );
    expect(await listed(member)).not.toContain(key);
    const project = await ok(call(member, 'GET', '/projects/VX/documents'));
    expect(project.documents.map((d) => d.key)).not.toContain(key);
    expect(await listed(member, '?deleted=true')).toContain(key);
    // Those who cannot bring it back do not see it.
    expect(await listed(viewer, '?deleted=true')).toEqual([]);

    const undelete = (who: Browser, expectedVersion: number) =>
      call(who, 'POST', `${path}/undelete`, { expectedVersion });
    expect((await undelete(viewer, 2)).status).toBe(403);
    expect((await undelete(outsider, 2)).status).toBe(404);
    expect((await undelete(member, 1)).body.code).toBe('VERSION_CONFLICT');
    const { document } = await ok(undelete(member, 2));
    expect(document).toMatchObject({
      key,
      body: 'v2',
      version: 2,
      deletedAt: null,
    });
    expect((await undelete(member, 2)).status).toBe(404);
    const { versions } = await ok(call(viewer, 'GET', `${path}/versions`));
    expect(versions).toHaveLength(2);
  });

  it('a deleted document keeps its key', async () => {
    const { key, number } = await create({ title: 'Taken' });
    await ok(
      call(member, 'DELETE', `/documents/${key}?expectedVersion=1`),
      204,
    );
    expect((await create({ title: 'Next' })).number).toBe(number + 1);
  });

  it('lists the documents of every project with a role, and no others', async () => {
    await create({ title: 'Mine' }, 'CORE', owner);
    const all = await ok(call(owner, 'GET', '/documents?limit=200'));
    const keys = all.documents.map((d) => d.key);
    expect(keys.some((k) => k.startsWith('VX-'))).toBe(true);
    expect(keys.some((k) => k.startsWith('CORE-'))).toBe(true);
    expect(all.documents[0]?.title).toBe('Mine');

    const own = await ok(call(member, 'GET', '/documents?limit=200'));
    expect(own.documents.every((d) => d.projectKey === 'VX')).toBe(true);
    expect(JSON.stringify(own.people)).not.toContain('outsider');
    for (const query of ['project=CORE', 'project=NOSUCH']) {
      const none = await ok(call(member, 'GET', `/documents?${query}`));
      expect(none.documents, query).toEqual([]);
    }
    const filtered = await ok(
      call(owner, 'GET', '/documents?project=core,nosuch&limit=1'),
    );
    expect(filtered.documents.map((d) => d.title)).toEqual(['Mine']);
    const next = await ok(
      call(
        owner,
        'GET',
        `/documents?project=core&before=${filtered.nextBefore}`,
      ),
    );
    expect(next.documents.map((d) => d.title)).not.toContain('Mine');
    for (const who of [outsider, admin]) {
      expect(await ok(call(who, 'GET', '/documents'))).toEqual({
        documents: [],
        nextBefore: null,
        people: [],
      });
    }
    expect((await call(owner, 'GET', '/documents?deleted=yes')).status).toBe(
      400,
    );
  });

  it('finds documents by the beginnings of words of their current titles', async () => {
    await create({ title: 'Zebra launch 100%' });
    const { key } = await create({ title: 'Old zebra name' });
    await ok(
      call(member, 'PATCH', `/documents/${key}`, {
        title: 'Launch notes',
        expectedVersion: 1,
      }),
    );
    const titles = async (text: string, who = viewer) =>
      (
        await ok(
          call(who, 'GET', `/documents?text=${encodeURIComponent(text)}`),
        )
      ).documents.map((d) => d.title);
    expect(await titles('laun ZEB')).toEqual(['Zebra launch 100%']);
    // By key, in any case, and by number.
    expect(await titles(key.toLowerCase())).toEqual(['Launch notes']);
    const number = key.split('-').at(-1) ?? '';
    expect(await titles(number)).toContain('Launch notes');
    expect(await titles(`NOSUCH-DOC-${number}`)).toEqual([]);
    expect(await titles('zeb')).toEqual(['Zebra launch 100%']);
    expect(await titles('aunch')).toEqual([]);
    expect(await titles('100%')).toEqual(['Zebra launch 100%']);
    expect(await titles('%')).toEqual([]);
    expect(await titles('_ebra')).toEqual([]);
    expect(await titles("zebra' or 1=1")).toEqual([]);
    expect((await call(viewer, 'GET', '/documents?text=')).status).toBe(400);
  });

  describe('links to issues', () => {
    const addIssue = async (project: string, title: string) =>
      (
        await ok(
          call(owner, 'POST', `/projects/${project}/issues`, { title }),
          201,
        )
      ).issue;

    it('are made and seen from both sides, and removed', async () => {
      const { key, id } = await create({ title: 'Linked' });
      const issue = await addIssue('VX', 'About it');
      const path = `/documents/${key}/issues`;
      const idempotencyKey = randomUUID();
      const add = () =>
        call(
          member,
          'POST',
          path,
          { issue: issue.key.toLowerCase() },
          idempotencyKey,
        );
      const { link } = await ok(add(), 201);
      expect((await ok(add(), 201)).link).toEqual(link);
      expect(link).toMatchObject({
        document: { id, key, title: 'Linked' },
        issue: { id: issue.id, key: issue.key, title: 'About it' },
        version: 1,
        createdBy: ids['member'],
      });
      expect((await ok(call(viewer, 'GET', path))).links).toEqual([link]);
      const fromIssue = `/issues/${issue.key}/documents`;
      expect((await ok(call(viewer, 'GET', fromIssue))).links).toEqual([link]);

      const again = await call(member, 'POST', path, { issue: issue.id });
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('LINK_EXISTS');

      // With the title of the current version.
      await ok(
        call(member, 'PATCH', `/documents/${key}`, {
          title: 'Renamed',
          expectedVersion: 1,
        }),
      );
      const { links } = await ok(call(viewer, 'GET', fromIssue));
      expect(links[0]?.document.title).toBe('Renamed');

      const stale = await call(
        member,
        'DELETE',
        `${path}/${link.id}?expectedVersion=2`,
      );
      expect(stale.body.code).toBe('VERSION_CONFLICT');
      await ok(
        call(member, 'DELETE', `${path}/${link.id}?expectedVersion=1`),
        204,
      );
      expect((await ok(call(viewer, 'GET', fromIssue))).links).toEqual([]);
      const gone = await call(
        member,
        'DELETE',
        `${path}/${link.id}?expectedVersion=1`,
      );
      expect(gone.body.code).toBe('LINK_NOT_FOUND');
    });

    it('stay in one project, whatever the person may see', async () => {
      const { key } = await create({ title: 'Here' });
      const elsewhere = await addIssue('CORE', 'There');
      const link = (who: Browser, issue: string) =>
        call(who, 'POST', `/documents/${key}/issues`, { issue });
      // The owner has a role in both projects.
      const other = await link(owner, elsewhere.key);
      expect(other.status).toBe(422);
      expect(other.body.code).toBe('LINK_OTHER_PROJECT');
      // The member has none in CORE: it is not told that the issue exists.
      const hidden = await link(member, elsewhere.key);
      const missing = await link(member, 'CORE-999');
      expect(hidden.status).toBe(404);
      expect(hidden.body).toEqual(missing.body);
      expect(
        (await call(member, 'GET', `/issues/${elsewhere.key}/documents`))
          .status,
      ).toBe(404);
    });

    it('one document cannot remove the link of another', async () => {
      const first = await create({ title: 'First' });
      const second = await create({ title: 'Second' });
      const issue = await addIssue('VX', 'x');
      const { link } = await ok(
        call(member, 'POST', `/documents/${first.key}/issues`, {
          issue: issue.key,
        }),
        201,
      );
      const reply = await call(
        member,
        'DELETE',
        `/documents/${second.key}/issues/${link.id}?expectedVersion=1`,
      );
      expect(reply.status).toBe(404);
    });

    it('are out of sight while the document is deleted, and come back with it', async () => {
      const { key } = await create({ title: 'Away' });
      const issue = await addIssue('VX', 'x');
      await ok(
        call(member, 'POST', `/documents/${key}/issues`, { issue: issue.key }),
        201,
      );
      const ofIssue = async () =>
        (await ok(call(viewer, 'GET', `/issues/${issue.key}/documents`))).links
          .length;
      await ok(
        call(member, 'DELETE', `/documents/${key}?expectedVersion=1`),
        204,
      );
      expect(await ofIssue()).toBe(0);
      await ok(
        call(member, 'POST', `/documents/${key}/undelete`, {
          expectedVersion: 1,
        }),
      );
      expect(await ofIssue()).toBe(1);
      await pool.query('delete from issue where id = $1', [issue.id]);
      const { links } = await ok(
        call(viewer, 'GET', `/documents/${key}/issues`),
      );
      expect(links).toEqual([]);
    });
  });

  it('roles: a viewer reads; without a role nothing can be told from what does not exist', async () => {
    const { key, id } = await create({ title: 'Private' });
    const LINK = randomUUID();
    const requests = (ref: string, project: string) =>
      [
        ['GET', `/projects/${project}/documents`],
        ['POST', `/projects/${project}/documents`, { title: 'x' }],
        ['GET', `/documents/${ref}`],
        ['PATCH', `/documents/${ref}`, { title: 'x', expectedVersion: 1 }],
        ['DELETE', `/documents/${ref}?expectedVersion=1`],
        ['POST', `/documents/${ref}/undelete`, { expectedVersion: 1 }],
        ['GET', `/documents/${ref}/versions`],
        ['GET', `/documents/${ref}/versions/1`],
        ['GET', `/documents/${ref}/versions/zero`],
        ['GET', `/documents/${ref}/issues`],
        ['POST', `/documents/${ref}/issues`, { issue: 'VX-1' }],
        ['DELETE', `/documents/${ref}/issues/${LINK}?expectedVersion=1`],
        ['DELETE', `/documents/${ref}/issues/zero?expectedVersion=1`],
        [
          'POST',
          `/documents/${ref}/restore`,
          { version: 1, expectedVersion: 1 },
        ],
      ] as [string, string, object?][];

    const answers = [];
    for (const [method, path, body] of requests(key, 'VX')) {
      answers.push((await call(viewer, method, path, body)).status);
    }
    // Not deleted, so there is nothing to bring back: 404.
    expect(answers).toEqual([
      200, 403, 200, 403, 403, 404, 200, 200, 404, 200, 403, 403, 404, 403,
    ]);

    for (const who of [outsider, admin]) {
      for (const ref of [key, id]) {
        const there = requests(ref, 'VX');
        const nowhere = requests(
          ref === id ? randomUUID() : 'VX-DOC-999',
          'NOSUCH',
        );
        for (const [i, [method, path, body]] of there.entries()) {
          for (const idempotencyKey of [randomUUID(), null]) {
            const keyFor = method === 'GET' ? null : idempotencyKey;
            const real = await call(who, method, path, body, keyFor);
            const none = await call(
              who,
              method,
              nowhere[i]?.[1] ?? '',
              body,
              keyFor,
            );
            expect([400, 404], path).toContain(real.status);
            expect(real.body, path).toEqual(none.body);
          }
        }
      }
    }
    expect((await fetch(`${base}/documents/${key}`)).status).toBe(401);
  });
});
