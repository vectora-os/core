// SPDX-License-Identifier: AGPL-3.0-only
import {
  drizzleStep,
  fileTimestamp,
  MIGRATIONS_FOLDER,
  runPgTool,
} from '@vectora-os/db';
import {
  chmod,
  copyFile,
  lstat,
  readFile,
  rename,
  stat,
} from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import pg from 'pg';
import {
  backupsDir,
  DATA_FILES,
  DUMP,
  isMissing,
  makeBackup,
  MANIFEST,
  MANIFEST_FORMAT,
} from './backup.js';
import {
  type Cli,
  CliError,
  CONNECT_TIMEOUT_MS,
  dataDir,
  errorCode,
} from './cli.js';

export interface RestoreOptions {
  /** Do not ask. */
  yes: boolean;
  /** Back up what is there first; off only when that itself is impossible. */
  backupFirst: boolean;
}

interface Source {
  dump: string;
  /** Files of the data folder in the backup: name → path. */
  files: Map<string, string>;
}

/**
 * `vectora restore` (VX-11). The backup is loaded into a new database next to the current one and
 * checked there; only then the two change places, in one transaction. Until that moment a failure
 * leaves the instance as it was. Everyone is signed out: a session ended since the backup must not
 * come back to life.
 */
export async function restore(
  cli: Cli,
  databaseUrl: string,
  backup: string,
  options: RestoreOptions,
): Promise<void> {
  const { t } = cli;
  const source = await findBackup(cli, databaseUrl, backup);
  const target = databaseName(databaseUrl);
  // Renaming a database takes a connection to another one.
  const admin = await connect(
    withDatabase(databaseUrl, target === 'postgres' ? 'template1' : 'postgres'),
  );
  try {
    await refuseWhenInUse(cli, admin, target);
    const exists = await databaseExists(admin, target);
    if (
      !options.yes &&
      !(await cli.confirm(t('restore.confirm', { backup: basename(backup) })))
    ) {
      throw new CliError(t('restore.cancelled'));
    }
    if (exists && options.backupFirst && (await hasTables(databaseUrl))) {
      cli.err(t('restore.savingCurrent'));
      const path = await makeBackup(cli, databaseUrl, 'pre-restore');
      cli.err(t('restore.savedCurrent', { path }));
    }

    const stamp = fileTimestamp().toLowerCase();
    const loaded = `vectora_restore_${stamp}`;
    cli.err(t('restore.loading'));
    await createLike(admin, loaded, exists ? target : null);
    try {
      await load(cli, withDatabase(databaseUrl, loaded), loaded, source.dump);
      await refuseWhenInUse(cli, admin, target);
      await swap(admin, {
        loaded,
        target,
        old: exists ? `vectora_old_${stamp}` : null,
      });
    } catch (error) {
      await drop(admin, loaded).catch(() => undefined);
      throw errorCode(error) === '55006'
        ? new CliError(t('restore.inUse'))
        : error;
    }
    if (exists) {
      const old = `vectora_old_${stamp}`;
      // The instance is restored: a leftover is worth a line, not a failure.
      await drop(admin, old).catch(() =>
        cli.err(t('restore.oldLeft', { name: old })),
      );
    }
    await restoreFiles(cli, source.files);
  } finally {
    await admin.end().catch(() => undefined);
  }
  cli.out(t('restore.done'));
}

/** The dump and the files of a backup folder, or a bare `.dump` (a pre-migration one). */
async function findBackup(
  cli: Cli,
  databaseUrl: string,
  backup: string,
): Promise<Source> {
  const { t } = cli;
  const notFound = () => new CliError(t('restore.notFound', { backup }));
  const places = /[\\/]/.test(backup)
    ? [resolve(backup)]
    : [join(backupsDir(cli), backup), resolve(backup)];
  for (const path of places) {
    let isFolder: boolean;
    try {
      isFolder = (await stat(path)).isDirectory();
    } catch (error) {
      if (isMissing(error)) continue;
      throw new CliError(
        t('restore.unreadable', { backup, code: errorCode(error) }),
      );
    }
    const dump = isFolder ? join(path, DUMP) : path;
    const files = new Map<string, string>();
    if (isFolder) {
      if (!(await isFile(dump))) throw notFound();
      if ((await manifestFormat(path)) !== MANIFEST_FORMAT) {
        throw new CliError(t('restore.otherFormat', { backup }));
      }
      for (const name of DATA_FILES) {
        if (await isFile(join(path, name))) files.set(name, join(path, name));
      }
    }
    // Reads the whole table of contents: a file that is no backup is refused before any change.
    try {
      await runPgTool(cli.pgRestore, ['--list', dump], databaseUrl);
    } catch {
      throw new CliError(t('restore.damaged', { backup }));
    }
    return { dump, files };
  }
  throw notFound();
}

/** A regular file, not a link to somewhere else. */
async function isFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function manifestFormat(folder: string): Promise<unknown> {
  try {
    const manifest = JSON.parse(
      await readFile(join(folder, MANIFEST), 'utf8'),
    ) as { format?: unknown } | null;
    return manifest?.format;
  } catch {
    return undefined;
  }
}

function databaseName(databaseUrl: string): string {
  return decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
}

function withDatabase(databaseUrl: string, name: string): string {
  const url = new URL(databaseUrl);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.href;
}

async function connect(databaseUrl: string): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    application_name: 'vectora-cli',
  });
  client.on('error', () => undefined);
  await client.connect();
  return client;
}

/** A server still running would go on writing to the database that is about to be replaced. */
async function refuseWhenInUse(
  cli: Cli,
  admin: pg.Client,
  target: string,
): Promise<void> {
  const { rowCount } = await admin.query(
    `select 1 from pg_stat_activity
     where datname = $1 and backend_type = 'client backend' limit 1`,
    [target],
  );
  if (rowCount) throw new CliError(cli.t('restore.inUse'));
}

async function databaseExists(
  admin: pg.Client,
  name: string,
): Promise<boolean> {
  const { rowCount } = await admin.query(
    'select 1 from pg_database where datname = $1',
    [name],
  );
  return rowCount === 1;
}

async function hasTables(databaseUrl: string): Promise<boolean> {
  const client = await connect(databaseUrl);
  try {
    const { rowCount } = await client.query(
      `select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname not in ('pg_catalog', 'information_schema')
         and left(n.nspname, 3) <> 'pg_' limit 1`,
    );
    return rowCount === 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** An empty database that sorts and encodes text like `like`, when there is one. */
async function createLike(
  admin: pg.Client,
  name: string,
  like: string | null,
): Promise<void> {
  const { rows } = await admin.query<{
    encoding: string;
    collate: string;
    ctype: string;
  }>(
    `select pg_encoding_to_char(encoding) as encoding, datcollate as collate, datctype as ctype
     from pg_database where datname = $1 and datlocprovider = 'c'`,
    [like],
  );
  const [row] = rows;
  const text = row
    ? ` encoding ${pg.escapeLiteral(row.encoding)}
        lc_collate ${pg.escapeLiteral(row.collate)}
        lc_ctype ${pg.escapeLiteral(row.ctype)}`
    : '';
  await admin.query(
    `create database ${pg.escapeIdentifier(name)} template template0${text}`,
  );
}

/** Loads the dump into the new database and checks that this build can start on it. */
async function load(
  cli: Cli,
  databaseUrl: string,
  name: string,
  dump: string,
): Promise<void> {
  await runPgTool(
    cli.pgRestore,
    [
      '--exit-on-error',
      '--no-owner',
      '--no-password',
      `--dbname=${name}`,
      dump,
    ],
    databaseUrl,
  );
  const client = await connect(databaseUrl);
  try {
    // Throws on a schema newer than this build, with what to do about it.
    const schema = await drizzleStep(MIGRATIONS_FOLDER).status(client);
    if (schema.current === null) {
      throw new CliError(cli.t('restore.notVectora'));
    }
    // A backup from before there were accounts has no such table.
    const { rows } = await client.query<{ name: string | null }>(
      "select to_regclass('public.session')::text as name",
    );
    if (rows[0]?.name) await client.query('delete from public.session');
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function swap(
  admin: pg.Client,
  names: { loaded: string; target: string; old: string | null },
): Promise<void> {
  const rename = (from: string, to: string) =>
    admin.query(
      `alter database ${pg.escapeIdentifier(from)} rename to ${pg.escapeIdentifier(to)}`,
    );
  await admin.query('begin');
  try {
    if (names.old) await rename(names.target, names.old);
    await rename(names.loaded, names.target);
    await admin.query('commit');
  } catch (error) {
    await admin.query('rollback').catch(() => undefined);
    throw error;
  }
}

async function drop(admin: pg.Client, name: string): Promise<void> {
  await admin.query(`drop database if exists ${pg.escapeIdentifier(name)}`);
}

async function restoreFiles(
  cli: Cli,
  files: Map<string, string>,
): Promise<void> {
  for (const [name, from] of files) {
    const path = join(dataDir(cli.env), name);
    try {
      const partial = `${path}.restore`;
      await copyFile(from, partial);
      await chmod(partial, 0o600);
      await rename(partial, path);
    } catch (error) {
      throw new CliError(
        cli.t('restore.fileFailed', { path, code: errorCode(error) }),
      );
    }
  }
}
