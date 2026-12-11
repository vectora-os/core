// SPDX-License-Identifier: AGPL-3.0-only
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzleStep, MIGRATIONS_FOLDER, runMigrations } from '@vectora-os/db';
import { en, translator } from '@vectora-os/i18n';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { type Cli, run } from './cli.js';

const POSTGRES_IMAGE = 'pgvector/pgvector:0.8.7-pg19-bookworm';
const SHIM = fileURLToPath(new URL('./testing/pg-shim.mjs', import.meta.url));
const tool = (name: string) => ({
  command: process.execPath,
  args: [SHIM, name],
});

let container: StartedPostgreSqlContainer;
let url: string;
let dataDir: string;
const backups = () => join(dataDir, 'backups');

async function vectora(args: string[], overrides: Partial<Cli> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const confirm = vi.fn(async () => true);
  const code = await run(args, {
    env: { DATABASE_URL: url, VECTORA_DATA_DIR: dataDir },
    t: translator('en', en),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    newPassword: () => Promise.reject(new Error('asked for a password')),
    confirm,
    pgDump: tool('pg_dump'),
    pgRestore: tool('pg_restore'),
    serverHealthy: async () => true,
    ...overrides,
  });
  return { code, out: out.join('\n'), err: err.join('\n'), confirm };
}

/** One query on its own connection: nothing stays connected, as with a stopped server. */
async function query(text: string, databaseUrl = url) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query(text)).rows;
  } finally {
    await client.end();
  }
}

const emails = async () =>
  (await query('select email from app_user order by email')).map(
    (r) => r.email,
  );
const databases = async () =>
  (
    await query(
      'select datname from pg_database where not datistemplate order by 1',
    )
  ).map((r) => r.datname);

const silent = { log: () => undefined, warn: () => undefined };
const migrate = (databaseUrl: string) =>
  runMigrations({
    databaseUrl,
    steps: [drizzleStep(MIGRATIONS_FOLDER)],
    backup: null,
    logger: silent,
  });

beforeAll(async () => {
  // A database of its own: `postgres`, which the container makes too, stays for maintenance.
  container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('vectora')
    .start();
  process.env['VECTORA_TEST_PG_CONTAINER'] = container
    .getName()
    .replace(/^\//, '');
  url = container.getConnectionUri();
  await migrate(url);
}, 180_000);

afterAll(async () => {
  await container?.stop();
}, 60_000);

/** Backups are named by the second. */
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1_100));

/** Ana with a session, a token file, and nothing else. */
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'vectora-backup-'));
  await writeFile(join(dataDir, 'api-tokens.json'), '"then"');
  await query(`
    drop table if exists later;
    delete from app_user;
    with u as (
      insert into app_user (email, password_hash) values ('ana@example.test', 'x') returning id
    )
    insert into session (user_id, token_hash, csrf_token_hash, absolute_expires_at)
    select id, 't', 'c', now() + interval '1 day' from u;
  `);
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

/** What happens to the instance after the backup. */
async function liveOn() {
  await writeFile(join(dataDir, 'api-tokens.json'), '"now"');
  await query(`
    delete from app_user;
    insert into app_user (email, password_hash) values ('bob@example.test', 'x');
    create table later (id int);
  `);
}

describe('vectora backup', () => {
  it('writes the database and the files, readable by the owner only', async () => {
    const { code, out } = await vectora(['backup']);
    expect(code).toBe(0);
    expect(basename(out)).toMatch(/^backup-\d{8}T\d{6}Z$/);
    expect((await readdir(out)).sort()).toEqual([
      'api-tokens.json',
      'database.dump',
      'manifest.json',
    ]);
    expect(await readFile(join(out, 'api-tokens.json'), 'utf8')).toBe('"then"');
    if (process.platform !== 'win32') {
      expect((await stat(out)).mode & 0o777).toBe(0o700);
      for (const name of await readdir(out)) {
        expect((await stat(join(out, name))).mode & 0o777, name).toBe(0o600);
      }
    }
  }, 60_000);

  it('leaves nothing behind when it fails', async () => {
    const { code, err } = await vectora(['backup'], {
      pgDump: {
        command: process.execPath,
        args: [
          '-e',
          `if (process.argv.includes('--version')) console.log('pg_dump (PostgreSQL) 19.0');
           else { console.error('pg_dump: error: out of luck\\nDETAIL: row of data'); process.exit(1); }`,
          '--',
        ],
      },
    });
    expect(code).toBe(1);
    expect(err).toContain('pg_dump: error: out of luck');
    expect(err).not.toContain('row of data');
    expect(await readdir(backups())).toEqual([]);
  }, 60_000);

  it('refuses a pg_dump older than the database', async () => {
    const { code, err } = await vectora(['backup'], {
      pgDump: {
        command: process.execPath,
        args: ['-e', "console.log('pg_dump (PostgreSQL) 18.0')", '--'],
      },
    });
    expect(code).toBe(1);
    expect(err).toContain('pg_dump 18');
  });
});

describe('vectora restore', () => {
  it('brings back the database and the files, signs everyone out and saves what was there', async () => {
    const { out: path } = await vectora(['backup']);
    await liveOn();
    const { code, err, confirm } = await vectora(['restore', basename(path)]);
    expect({ code, err }).toMatchObject({ code: 0 });
    expect(confirm).toHaveBeenCalledOnce();
    expect(await emails()).toEqual(['ana@example.test']);
    expect(await query('select 1 from session')).toEqual([]);
    expect(await query("select to_regclass('later') as t")).toEqual([
      { t: null },
    ]);
    expect(await readFile(join(dataDir, 'api-tokens.json'), 'utf8')).toBe(
      '"then"',
    );
    expect(await databases()).toEqual(['postgres', 'vectora']);

    // And back again, from the copy it made before.
    const saved = (await readdir(backups())).find((n) =>
      n.startsWith('pre-restore-'),
    );
    expect(err).toContain(saved);
    const back = await vectora([
      'restore',
      join(backups(), saved ?? ''),
      '--yes',
      '--no-backup',
    ]);
    expect(back.code).toBe(0);
    expect(back.confirm).not.toHaveBeenCalled();
    expect(await emails()).toEqual(['bob@example.test']);
    expect(await readFile(join(dataDir, 'api-tokens.json'), 'utf8')).toBe(
      '"now"',
    );
    await query('drop table later');
  }, 120_000);

  it('takes a bare dump, as made before an upgrade, and leaves the files alone', async () => {
    const { out: path } = await vectora(['backup']);
    await liveOn();
    const { code } = await vectora([
      'restore',
      join(path, 'database.dump'),
      '--yes',
      '--no-backup',
    ]);
    expect(code).toBe(0);
    expect(await emails()).toEqual(['ana@example.test']);
    expect(await readFile(join(dataDir, 'api-tokens.json'), 'utf8')).toBe(
      '"now"',
    );
  }, 120_000);

  it('works when the database is gone', async () => {
    const { out: path } = await vectora(['backup']);
    const admin = new URL(url);
    admin.pathname = '/postgres';
    await query('drop database vectora', admin.href);
    expect((await vectora(['restore', path, '--yes'])).code).toBe(0);
    expect(await emails()).toEqual(['ana@example.test']);
  }, 120_000);

  it('changes nothing while something is connected, or without a yes', async () => {
    const { out: path } = await vectora(['backup']);
    await liveOn();
    const server = new pg.Client({ connectionString: url });
    await server.connect();
    try {
      const { code, err, confirm } = await vectora(['restore', path, '--yes']);
      expect(code).toBe(1);
      expect(err).toContain('docker compose stop vectora');
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      await server.end();
    }
    const no = await vectora(['restore', path], {
      confirm: async () => false,
    });
    expect(no.code).toBe(1);
    expect(await emails()).toEqual(['bob@example.test']);
    expect(await databases()).toEqual(['postgres', 'vectora']);
    await query('drop table later');
  }, 120_000);

  it('changes nothing when a server connects while the backup loads', async () => {
    const { out: path } = await vectora(['backup']);
    await liveOn();
    const server = new pg.Client({ connectionString: url });
    let uses = 0;
    const { code, err } = await vectora(
      ['restore', path, '--yes', '--no-backup'],
      {
        pgRestore: {
          command: process.execPath,
          // The first use reads the list, before the check for connections; the second one loads.
          get args() {
            if (++uses === 2) void server.connect();
            return [SHIM, 'pg_restore'];
          },
        },
      },
    );
    await server.end();
    expect(uses).toBe(2);
    expect(code).toBe(1);
    expect(err).toContain('The database is in use');
    expect(await emails()).toEqual(['bob@example.test']);
    expect(await databases()).toEqual(['postgres', 'vectora']);
    await query('drop table later');
  }, 120_000);

  it('changes nothing for a backup that is missing, damaged, foreign or newer', async () => {
    await mkdir(backups(), { recursive: true });
    await writeFile(join(backups(), 'junk.dump'), 'not a dump');
    const { out: path } = await vectora(['backup']);
    await writeFile(join(path, 'manifest.json'), '{"format":99}');

    // A dump of something else, and one of a newer Vectora.
    const admin = new URL(url);
    admin.pathname = '/postgres';
    await query('create database other', admin.href);
    const other = new URL(url);
    other.pathname = '/other';
    await query('create table t (id int)', other.href);
    const env = { DATABASE_URL: other.href, VECTORA_DATA_DIR: dataDir };
    await nextSecond();
    const foreign = (await vectora(['backup'], { env })).out;
    await query('drop table t', other.href);
    await migrate(other.href);
    await query(
      "insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', 9999999999999)",
      other.href,
    );
    await nextSecond();
    const newer = (await vectora(['backup'], { env })).out;
    await query('drop database other', admin.href);

    for (const [backup, message] of [
      ['nope', 'no backup'],
      ['junk.dump', 'not a backup, or it is damaged'],
      [basename(path), 'another version of Vectora'],
      [foreign, 'not a backup of Vectora'],
      [newer, 'newer than this Vectora build'],
    ] as const) {
      const { code, err } = await vectora([
        'restore',
        backup,
        '--yes',
        '--no-backup',
      ]);
      expect(code, backup).toBe(1);
      expect(err, backup).toContain(message);
    }
    expect(await emails()).toEqual(['ana@example.test']);
    expect(await databases()).toEqual(['postgres', 'vectora']);
  }, 180_000);
});
