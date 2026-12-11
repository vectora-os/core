// SPDX-License-Identifier: AGPL-3.0-only
import {
  fileTimestamp,
  formatBytes,
  freeBytes,
  pgToolMajor,
  runPgTool,
} from '@vectora-os/db';
import {
  chmod,
  copyFile,
  mkdir,
  open,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { type Cli, CliError, CONNECT_TIMEOUT_MS, dataDir } from './cli.js';

/**
 * A backup is a folder in `$VECTORA_DATA_DIR/backups` with the database as `pg_dump` writes it, the
 * files of the data folder, and a manifest. It appears under its name only when complete.
 */
export const DUMP = 'database.dump';
export const MANIFEST = 'manifest.json';
export const MANIFEST_FORMAT = 1;
/** Files of the data folder that are part of the instance. */
export const DATA_FILES = ['api-tokens.json'] as const;

export const backupsDir = (cli: Cli) => join(dataDir(cli.env), 'backups');

export const isMissing = (error: unknown) =>
  (error as { code?: string } | null)?.code === 'ENOENT';

/** Makes a backup and returns its path. It holds password hashes: only the owner may read it. */
export async function makeBackup(
  cli: Cli,
  databaseUrl: string,
  prefix: 'backup' | 'pre-restore',
): Promise<string> {
  const { t } = cli;
  const dir = backupsDir(cli);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') await chmod(dir, 0o700);

  const { major, bytes } = await databaseInfo(databaseUrl);
  const dump = pgToolMajor(
    await runPgTool(cli.pgDump, ['--version'], databaseUrl),
  );
  if (dump === null || dump < major) {
    throw new CliError(
      t('doctor.pgDumpOld', { dump: dump ?? '?', server: major }),
    );
  }
  // Compressed, but a database of embeddings can dump to nearly its size.
  const free = await freeBytes(dir);
  if (free < bytes) {
    throw new CliError(
      t('backup.noSpace', {
        dir,
        free: formatBytes(free),
        need: formatBytes(bytes),
      }),
    );
  }

  const path = join(dir, `${prefix}-${fileTimestamp()}`);
  const partial = `${path}.partial`;
  // Not recursive: a backup started in the same second must not mix with this one.
  await mkdir(partial, { mode: 0o700 });
  try {
    const file = join(partial, DUMP);
    // Created 0600 before pg_dump opens it: pg_dump truncates an existing file and keeps its mode.
    await (await open(file, 'wx', 0o600)).close();
    await runPgTool(
      cli.pgDump,
      [
        '--format=custom',
        '--compress=zstd:1',
        '--no-password',
        `--file=${file}`,
      ],
      databaseUrl,
    );
    for (const name of DATA_FILES) {
      const target = join(partial, name);
      try {
        await copyFile(join(dataDir(cli.env), name), target);
        await chmod(target, 0o600);
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
    await writeFile(
      join(partial, MANIFEST),
      `${JSON.stringify(
        {
          format: MANIFEST_FORMAT,
          createdAt: new Date().toISOString(),
          postgres: major,
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
    await rename(partial, path);
  } catch (error) {
    await rm(partial, { recursive: true, force: true });
    throw error;
  }
  return path;
}

async function databaseInfo(
  databaseUrl: string,
): Promise<{ major: number; bytes: number }> {
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    const { rows } = await client.query<{ major: number; bytes: string }>(
      `select current_setting('server_version_num')::int / 10000 as major,
              pg_database_size(current_database())::text as bytes`,
    );
    return { major: rows[0]?.major ?? 0, bytes: Number(rows[0]?.bytes) };
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** `vectora backup`: the path on stdout, so a script can take it; the rest on stderr. */
export async function backup(cli: Cli, databaseUrl: string): Promise<void> {
  const path = await makeBackup(cli, databaseUrl, 'backup');
  const { size } = await stat(join(path, DUMP));
  cli.err(cli.t('backup.done', { size: formatBytes(size) }));
  cli.out(path);
}
