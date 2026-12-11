// SPDX-License-Identifier: AGPL-3.0-only
import {
  chmod,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import { BackupError } from './errors.js';
import {
  fileTimestamp,
  formatBytes,
  freeBytes,
  PgToolError,
  pgToolMajor,
  runPgTool,
  type PgTool,
} from './pg-tool.js';
import { consoleLogger, type MigrationLogger } from './steps.js';

export interface BackupResult {
  path: string;
  bytes: number;
  durationMs: number;
}

/** Makes a full backup of the database before the runner changes the schema. */
export interface Backup {
  create(input: {
    client: pg.ClientBase;
    label: string;
  }): Promise<BackupResult>;
  /**
   * Drops old backups. The runner calls it only after every step has been applied: while an
   * upgrade keeps failing, the backup made before it must never be pruned away.
   */
  prune?(): Promise<void>;
}

export interface PgDumpBackupOptions {
  databaseUrl: string;
  /** Folder for the dumps, e.g. `/data/backups`; created with mode 0700. */
  dir: string;
  /** How many `pre-migrate-*.dump` files to keep, the new one included. Default 3. */
  keep?: number;
  /** The pg_dump executable. Default `pg_dump` from PATH. */
  pgDump?: PgTool;
  /** Free bytes in `dir`; replaceable in tests. */
  freeSpace?: (dir: string) => Promise<number>;
  /**
   * How often to log the size of the growing dump while pg_dump runs, so a long upgrade is
   * visible in `docker compose logs`. Default 10 s.
   */
  progressIntervalMs?: number;
  logger?: MigrationLogger;
}

export const PRE_MIGRATE_PREFIX = 'pre-migrate-';

const DUMP_FILE = /^pre-migrate-.+\.dump$/;
/**
 * Pre-migration backup with pg_dump in custom format (VX-ADR-25): one file per upgrade in the
 * data volume, readable by `pg_restore`. The dump holds every row of the instance, so the folder
 * is 0700 and the file 0600 from the moment it exists.
 */
export class PgDumpBackup implements Backup {
  private readonly keep: number;
  private readonly logger: MigrationLogger;
  private readonly freeSpace: (dir: string) => Promise<number>;
  private readonly progressIntervalMs: number;

  constructor(private readonly options: PgDumpBackupOptions) {
    this.keep = Math.max(1, options.keep ?? 3);
    this.logger = options.logger ?? consoleLogger;
    this.freeSpace = options.freeSpace ?? freeBytes;
    this.progressIntervalMs = Math.max(1, options.progressIntervalMs ?? 10_000);
  }

  async create({
    client,
    label,
  }: {
    client: pg.ClientBase;
    label: string;
  }): Promise<BackupResult> {
    const started = performance.now();
    const { dir } = this.options;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // mkdir does not tighten a folder that already exists.
    if (process.platform !== 'win32') await chmod(dir, 0o700);
    await this.removePartials();

    const { rows } = await client.query<{ version: string; size: string }>(
      `SELECT current_setting('server_version_num') AS version,
              pg_database_size(current_database())::text AS size`,
    );
    const serverMajor = Math.floor(Number(rows[0]?.version) / 10_000);
    const databaseBytes = Number(rows[0]?.size);

    const dumpMajor = await this.pgDumpMajor();
    if (dumpMajor < serverMajor) {
      throw new BackupError(
        `pg_dump ${dumpMajor} cannot back up PostgreSQL ${serverMajor}: ` +
          `install postgresql-client-${serverMajor} (the Vectora image ships the matching version).`,
      );
    }

    // The custom format is compressed, but a database of mostly incompressible data (embeddings)
    // can dump to nearly its size: ask for the full size to be free.
    const free = await this.freeSpace(dir);
    if (free < databaseBytes) {
      throw new BackupError(
        `Not enough free space for the pre-migration backup in ${dir}: the database is ` +
          `${formatBytes(databaseBytes)}, ${formatBytes(free)} is free. Free up at least ` +
          `${formatBytes(databaseBytes - free)} (old dumps live in the same folder) and restart. ` +
          'Nothing was migrated. To upgrade without a backup, set VECTORA_MIGRATE_BACKUP=off.',
      );
    }

    const safeLabel = label.replace(/[^A-Za-z0-9_.+-]/g, '_').slice(0, 120);
    const file = join(
      dir,
      `${PRE_MIGRATE_PREFIX}${safeLabel}-${fileTimestamp()}.dump`,
    );
    const partial = `${file}.partial`;
    // Created 0600 before pg_dump opens it: pg_dump truncates an existing file and keeps its mode.
    await (await open(partial, 'wx', 0o600)).close();
    try {
      // zstd level 1: on an 800 MB database as small as the default gzip and ~11x faster (VX-10).
      // No --verbose: it would put table names into the logs.
      await this.withProgress(partial, () =>
        this.run([
          '--format=custom',
          '--compress=zstd:1',
          '--no-password',
          `--file=${partial}`,
        ]),
      );
      await rename(partial, file);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    const bytes = (await stat(file)).size;
    const durationMs = Math.round(performance.now() - started);
    this.logger.log(
      `pre-migration backup: ${file} (${formatBytes(bytes)}, ${durationMs} ms)`,
    );
    return { path: file, bytes, durationMs };
  }

  /**
   * Logs the size of the growing dump and the time spent every `progressIntervalMs` while `work`
   * runs: only these two numbers, never the URL, the file name or anything from the database.
   */
  private async withProgress<T>(
    partial: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const started = performance.now();
    let done = false;
    const timer = setInterval(() => {
      void stat(partial)
        .then((s) => s.size)
        .catch(() => 0)
        .then((size) => {
          if (done) return;
          const seconds = Math.round((performance.now() - started) / 1000);
          this.logger.log(
            `pre-migration backup in progress: ${formatBytes(size)}, ${seconds} s`,
          );
        })
        // A progress line is never worth an unhandled rejection that stops the upgrade.
        .catch(() => undefined);
    }, this.progressIntervalMs);
    try {
      return await work();
    } finally {
      done = true;
      clearInterval(timer);
    }
  }

  private async pgDumpMajor(): Promise<number> {
    const output = await this.run(['--version']);
    const major = pgToolMajor(output);
    if (major === null) {
      throw new BackupError(
        `cannot read the pg_dump version from "${output.trim()}"`,
      );
    }
    return major;
  }

  /** Runs pg_dump with the connection in its environment; resolves with stdout. */
  private async run(args: string[]): Promise<string> {
    const tool = this.options.pgDump ?? { command: 'pg_dump' };
    try {
      return await runPgTool(tool, args, this.options.databaseUrl);
    } catch (error) {
      if (!(error instanceof PgToolError)) throw error;
      throw new BackupError(
        error.exitCode === null
          ? `cannot run pg_dump (${tool.command}): ${error.message}. Nothing was migrated.`
          : `pg_dump failed with exit code ${error.exitCode}: ${error.stderr}. Nothing was migrated.`,
      );
    }
  }

  /** Leftovers of a run that died mid-dump. */
  private async removePartials(): Promise<void> {
    for (const name of await readdir(this.options.dir)) {
      if (
        name.startsWith(PRE_MIGRATE_PREFIX) &&
        name.endsWith('.dump.partial')
      ) {
        await rm(join(this.options.dir, name), { force: true });
      }
    }
  }

  async prune(): Promise<void> {
    const dumps = await Promise.all(
      (await readdir(this.options.dir))
        .filter((name) => DUMP_FILE.test(name))
        .map(async (name) => {
          const path = join(this.options.dir, name);
          return { path, mtime: (await stat(path)).mtimeMs };
        }),
    );
    dumps.sort((a, b) => b.mtime - a.mtime || b.path.localeCompare(a.path));
    for (const old of dumps.slice(this.keep)) {
      await rm(old.path, { force: true });
      this.logger.log(`removed old pre-migration backup ${old.path}`);
    }
  }
}
