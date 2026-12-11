// SPDX-License-Identifier: AGPL-3.0-only
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { drizzleStep, MIGRATIONS_FOLDER, runMigrations } from '@vectora-os/db';
import { en, translator } from '@vectora-os/i18n';
import { verifyPassword } from '@vectora-os/identity';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { type Cli, run } from './cli.js';

/** The image from deploy/docker-compose.yml: tests run on the Postgres that ships. */
const POSTGRES_IMAGE = 'pgvector/pgvector:0.8.7-pg19-bookworm';
const PASSWORD = 'correct horse battery staple';

let container: StartedPostgreSqlContainer;
let pool: pg.Pool;
let url: string;
let dataDir: string;

/** A pg_dump that only knows its version. */
const pgDump = (major: number) => ({
  command: process.execPath,
  args: ['-e', `console.log('pg_dump (PostgreSQL) ${major}.0')`, '--'],
});

/** Runs a command as the terminal would; `password` is what the person types. */
async function vectora(
  args: string[],
  { password = PASSWORD, ...rest }: { password?: string } & Partial<Cli> = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const asked = vi.fn(async () => password);
  const code = await run(args, {
    env: { DATABASE_URL: url, VECTORA_DATA_DIR: dataDir },
    t: translator('en', en),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    newPassword: asked,
    confirm: () => Promise.reject(new Error('asked')),
    pgDump: pgDump(19),
    pgRestore: pgDump(19),
    serverHealthy: async () => true,
    ...rest,
  });
  return { code, out: out.join('\n'), err: err.join('\n'), asked };
}

const user = async (email: string) =>
  (await pool.query('select * from app_user where email = $1', [email]))
    .rows[0];

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  url = container.getConnectionUri();
  dataDir = await mkdtemp(join(tmpdir(), 'vectora-cli-'));
  pool = new pg.Pool({ connectionString: url });
}, 180_000);

afterAll(async () => {
  await pool?.end();
  await container?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
}, 60_000);

// In order: the first block sees a database without a schema, the next ones a migrated one.
describe('before the first start', () => {
  it('doctor says the schema is missing, accounts fail with a code only', async () => {
    const checked = await vectora(['doctor']);
    expect(checked.code).toBe(1);
    expect(checked.out).toContain('✗ The pgvector extension is not installed');
    expect(checked.out).toContain('✗ The database schema is not up to date');

    const created = await vectora(['create-admin', 'a@example.test']);
    expect(created.code).toBe(1);
    expect(created.err).toContain('42P01');
  });
});

describe('on a migrated database', () => {
  beforeAll(async () => {
    await runMigrations({
      databaseUrl: url,
      steps: [drizzleStep(MIGRATIONS_FOLDER)],
      backup: null,
      logger: { log: () => undefined, warn: () => undefined },
    });
  }, 60_000);

  it('doctor warns until there is an admin', async () => {
    const { code, out } = await vectora(['doctor']);
    expect(out).toContain('! No instance admin yet');
    expect(code).toBe(0);
  });

  it('create-admin makes an instance admin who can sign in', async () => {
    const { code, out } = await vectora(['create-admin', 'Ada@example.test']);
    expect({ code, out }).toEqual({
      code: 0,
      out: 'Admin Ada@example.test created.',
    });
    const row = await user('Ada@example.test');
    expect(row.is_instance_admin).toBe(true);
    expect(await verifyPassword(PASSWORD, row.password_hash)).toBe(true);
  });

  it('create-admin changes nothing for an email that has an account, in any case', async () => {
    const before = await user('Ada@example.test');
    const again = await vectora(['create-admin', 'ada@EXAMPLE.test'], {
      password: 'another long password',
    });
    expect(again.code).toBe(1);
    expect(again.err).toContain('already has an account');
    expect(await user('Ada@example.test')).toEqual(before);
    expect((await pool.query('select 1 from app_user')).rowCount).toBe(1);
  });

  it('reset-password changes the password and ends the sessions of that user only', async () => {
    const ada = await user('Ada@example.test');
    const { rows } = await pool.query(
      "insert into app_user (email, password_hash) values ('bob@example.test', 'x') returning id",
    );
    for (const [id, n] of [
      [ada.id, 1],
      [ada.id, 2],
      [rows[0].id, 3],
    ]) {
      await pool.query(
        `insert into session (user_id, token_hash, csrf_token_hash, absolute_expires_at)
         values ($1, $2, 'x', now() + interval '1 day')`,
        [id, `t${n}`],
      );
    }
    const { code, out } = await vectora(
      ['reset-password', 'ada@example.test'],
      { password: 'a brand new password' },
    );
    expect(code).toBe(0);
    expect(out).toContain('signed out everywhere');
    const after = await user('Ada@example.test');
    expect(after.version).toBe(ada.version + 1);
    expect(after.is_instance_admin).toBe(true);
    expect(
      await verifyPassword('a brand new password', after.password_hash),
    ).toBe(true);
    const left = await pool.query('select token_hash from session');
    expect(left.rows).toEqual([{ token_hash: 't3' }]);
  });

  it('reset-password says when nobody has the email', async () => {
    const { code, err } = await vectora(['reset-password', 'no@example.test']);
    expect(code).toBe(1);
    expect(err).toBe('No account with this email');
  });

  it('refuses a bad email, a short password and a password on the command line', async () => {
    const email = await vectora(['create-admin', 'nope']);
    expect(email.code).toBe(1);
    expect(email.asked).not.toHaveBeenCalled();

    const short = await vectora(['create-admin', 'c@example.test'], {
      password: 'short',
    });
    expect(short.code).toBe(1);
    expect(short.err).toContain('12');
    expect(short.err).not.toContain('short');

    const inline = await vectora(['create-admin', 'c@example.test', PASSWORD]);
    expect(inline.code).toBe(1);
    expect(inline.err).toContain('Usage');
    expect(inline.err).not.toContain(PASSWORD);
    expect(await user('c@example.test')).toBeUndefined();
  });

  it('doctor finds a healthy instance healthy', async () => {
    const { code, out } = await vectora(['doctor']);
    expect(out).not.toMatch(/^[!✗]/m);
    expect(out).toContain('Everything is fine.');
    expect(code).toBe(0);
  });

  it('doctor fails on an old or missing pg_dump and a missing data folder', async () => {
    const old = await vectora(['doctor'], { pgDump: pgDump(18) });
    expect(old.code).toBe(1);
    expect(old.out).toContain('✗ pg_dump 18 cannot back up PostgreSQL 19');
    const none = await vectora(['doctor'], {
      pgDump: { command: 'no-such-pg-dump' },
    });
    expect(none.code).toBe(1);
    const dir = await vectora(['doctor'], {
      env: { DATABASE_URL: url, VECTORA_DATA_DIR: join(dataDir, 'missing') },
    });
    expect(dir.code).toBe(1);
    expect(dir.out).toContain('ENOENT');
  });

  it('doctor only warns when the server does not answer', async () => {
    const { code, out } = await vectora(['doctor'], {
      serverHealthy: async () => false,
    });
    expect(code).toBe(0);
    expect(out).toContain('! The server does not answer');
  });

  it('never shows the password of the database', async () => {
    const wrong = new URL(url);
    wrong.password = 'sup3r-s3cret';
    for (const args of [['doctor'], ['reset-password', 'ada@example.test']]) {
      const { code, out, err } = await vectora(args, {
        env: { DATABASE_URL: wrong.href, VECTORA_DATA_DIR: dataDir },
      });
      expect(code).toBe(1);
      expect(out + err).toContain('28P01');
      expect(out + err).not.toContain('sup3r-s3cret');
    }
  });
});
