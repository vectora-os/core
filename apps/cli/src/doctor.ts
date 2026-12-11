// SPDX-License-Identifier: AGPL-3.0-only
import {
  createDatabase,
  drizzleStep,
  formatBytes,
  MIGRATIONS_FOLDER,
  MigrationError,
  PgToolError,
  pgToolMajor,
  runPgTool,
} from '@vectora-os/db';
import { hasAdmin } from '@vectora-os/identity';
import { constants } from 'node:fs';
import { access, statfs } from 'node:fs/promises';
import type pg from 'pg';
import { type Cli, dataDir, errorCode, openPool } from './cli.js';

/** `fail`: Vectora does not work. `warn`: it works, but something needs a look. */
type Status = 'ok' | 'warn' | 'fail';
interface Finding {
  status: Status;
  text: string;
}

const MARK: Record<Status, string> = { ok: '✓', warn: '!', fail: '✗' };

/** Checks the instance and says what is wrong. Exit code 1 when something is broken. */
export async function doctor(cli: Cli): Promise<number> {
  const { t } = cli;
  const findings: Finding[] = [];
  const add = (status: Status, text: string) => findings.push({ status, text });

  const databaseBytes = await checkDatabase(cli, add);
  await checkDataDir(cli, add, databaseBytes);
  if (await cli.serverHealthy()) add('ok', t('doctor.serverOk'));
  else add('warn', t('doctor.serverDown'));

  for (const { status, text } of findings) cli.out(`${MARK[status]} ${text}`);
  const failed = findings.some((f) => f.status === 'fail');
  cli.out('');
  cli.out(
    failed
      ? t('doctor.broken')
      : findings.some((f) => f.status === 'warn')
        ? t('doctor.warnings')
        : t('doctor.healthy'),
  );
  return failed ? 1 : 0;
}

type Add = (status: Status, text: string) => void;

/** Returns the size of the database, when it is known. */
async function checkDatabase(cli: Cli, add: Add): Promise<number | null> {
  const { t } = cli;
  const url = cli.env['DATABASE_URL']?.trim();
  if (!url) {
    add('fail', t('cli.noDatabase'));
    return null;
  }
  let pool: pg.Pool | undefined;
  try {
    pool = openPool(url);
    const { rows } = await pool.query<{
      version: string;
      major: number;
      bytes: string;
      vector: string | null;
    }>(
      `select current_setting('server_version') as version,
              current_setting('server_version_num')::int / 10000 as major,
              pg_database_size(current_database())::text as bytes,
              (select extversion from pg_extension where extname = 'vector') as vector`,
    );
    const [info] = rows;
    if (!info) throw new Error('no row');
    add('ok', t('doctor.databaseOk', { version: info.version }));

    if (info.vector === null) add('fail', t('doctor.vectorMissing'));
    else add('ok', t('doctor.vectorOk', { version: info.vector }));

    const dump = await pgDumpMajor(cli, url);
    if (dump === null) add('fail', t('doctor.pgDumpMissing'));
    else if (dump < info.major) {
      add('fail', t('doctor.pgDumpOld', { dump, server: info.major }));
    } else add('ok', t('doctor.pgDumpOk', { version: dump }));

    await checkSchema(cli, add, pool);
    return Number(info.bytes);
  } catch (error) {
    add('fail', t('cli.databaseFailed', { code: errorCode(error) }));
    return null;
  } finally {
    await pool?.end();
  }
}

/** The major version of `pg_dump` here, or `null` without one. */
async function pgDumpMajor(cli: Cli, url: string): Promise<number | null> {
  try {
    return pgToolMajor(await runPgTool(cli.pgDump, ['--version'], url));
  } catch (error) {
    if (error instanceof PgToolError) return null;
    throw error;
  }
}

async function checkSchema(cli: Cli, add: Add, pool: pg.Pool): Promise<void> {
  const { t } = cli;
  const client = await pool.connect();
  try {
    const schema = await drizzleStep(MIGRATIONS_FOLDER).status(client);
    if (schema.pending) {
      add('fail', t('doctor.schemaPending'));
      return;
    }
    add('ok', t('doctor.schemaOk'));
  } catch (error) {
    if (!(error instanceof MigrationError)) throw error;
    // The text is the runner's own and carries no data (packages/db).
    add('fail', error.message);
    return;
  } finally {
    client.release();
  }
  if (await hasAdmin(createDatabase(pool))) add('ok', t('doctor.adminOk'));
  else add('warn', t('doctor.adminMissing'));
}

async function checkDataDir(
  cli: Cli,
  add: Add,
  databaseBytes: number | null,
): Promise<void> {
  const { t } = cli;
  const dir = dataDir(cli.env);
  try {
    await access(dir, constants.R_OK | constants.W_OK | constants.X_OK);
    const fs = await statfs(dir);
    const free = fs.bavail * fs.bsize;
    // The backup before an upgrade needs up to the size of the database (docs/database.md).
    if (databaseBytes !== null && free < databaseBytes) {
      add(
        'warn',
        t('doctor.diskLow', {
          dir,
          free: formatBytes(free),
          need: formatBytes(databaseBytes),
        }),
      );
    } else add('ok', t('doctor.diskOk', { dir, free: formatBytes(free) }));
  } catch (error) {
    add('fail', t('doctor.dataDirFailed', { dir, code: errorCode(error) }));
  }
}
