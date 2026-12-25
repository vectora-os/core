// SPDX-License-Identifier: AGPL-3.0-only
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PgDumpBackup, type PgDumpBackupOptions } from '../lib/pg-dump.js';
import type { MigrationLogger } from '../lib/steps.js';

/** The image from deploy/docker-compose.yml: tests run on the Postgres that ships. */
export const POSTGRES_IMAGE = 'pgvector/pgvector:1.0.0-pg19-bookworm';

export const PG_DUMP_SHIM = fileURLToPath(
  new URL('./pg-dump-shim.mjs', import.meta.url),
);

export interface FixtureMigration {
  tag: string;
  when: number;
  sql: string;
}

/** Writes a Drizzle migrations folder (journal + SQL) like `drizzle-kit generate` does. */
export async function writeMigrations(
  dir: string,
  migrations: FixtureMigration[],
): Promise<string> {
  await mkdir(join(dir, 'meta'), { recursive: true });
  for (const m of migrations) {
    await writeFile(join(dir, `${m.tag}.sql`), m.sql);
  }
  await writeFile(
    join(dir, 'meta', '_journal.json'),
    JSON.stringify({
      version: '7',
      dialect: 'postgresql',
      entries: migrations.map((m, idx) => ({
        idx,
        version: '7',
        when: m.when,
        tag: m.tag,
        breakpoints: true,
      })),
    }),
  );
  return dir;
}

/** Collects log lines so tests can assert on what an operator would read. */
export class MemoryLogger implements MigrationLogger {
  readonly lines: string[] = [];
  log(message: string): void {
    this.lines.push(message);
  }
  warn(message: string): void {
    this.lines.push(`WARN ${message}`);
  }
}

/**
 * One Postgres container per test file. Each test gets its own database (`database()`), so tests
 * in a file never see each other's schema.
 */
export class PostgresTestbed {
  private container?: StartedPostgreSqlContainer;
  private admin?: pg.Pool;
  private tempDirs: string[] = [];
  private counter = 0;

  get containerName(): string {
    if (!this.container) throw new Error('PostgresTestbed.start() first');
    return this.container.getName().replace(/^\//, '');
  }

  get username(): string {
    if (!this.container) throw new Error('PostgresTestbed.start() first');
    return this.container.getUsername();
  }

  async start(): Promise<void> {
    this.container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    process.env['VECTORA_TEST_PG_CONTAINER'] = this.containerName;
    this.admin = new pg.Pool({
      connectionString: this.container.getConnectionUri(),
      max: 2,
    });
  }

  /** A fresh, empty database; returns its connection URL. */
  async database(): Promise<string> {
    if (!this.container || !this.admin) throw new Error('start() first');
    const name = `t${++this.counter}_${process.pid}`;
    await this.admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(this.container.getConnectionUri());
    url.pathname = `/${name}`;
    return url.toString();
  }

  async tempDir(prefix = 'vectora-db-'): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    this.tempDirs.push(dir);
    return dir;
  }

  /** PgDumpBackup that runs the container's pg_dump 19 through the shim. */
  backup(
    databaseUrl: string,
    dir: string,
    options: Partial<PgDumpBackupOptions> & { shimArgs?: string[] } = {},
  ): PgDumpBackup {
    const { shimArgs = [], ...rest } = options;
    return new PgDumpBackup({
      databaseUrl,
      dir,
      pgDump: { command: process.execPath, args: [PG_DUMP_SHIM, ...shimArgs] },
      ...rest,
    });
  }

  /** Runs a command inside the Postgres container (pg_restore, psql). */
  async exec(command: string[]): Promise<{ exitCode: number; output: string }> {
    if (!this.container) throw new Error('start() first');
    const result = await this.container.exec(command, { user: 'postgres' });
    return { exitCode: result.exitCode, output: result.output };
  }

  /**
   * Copies a host file into the container, readable by its `postgres` user: dumps are 0600 on
   * POSIX hosts, and the copy would keep that mode and its host owner.
   */
  async copyToContainer(source: string, target: string): Promise<void> {
    if (!this.container) throw new Error('start() first');
    await this.container.copyFilesToContainer([
      { source, target, mode: 0o644 },
    ]);
  }

  async query<T extends pg.QueryResultRow>(
    databaseUrl: string,
    text: string,
  ): Promise<T[]> {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      return (await client.query<T>(text)).rows;
    } finally {
      await client.end();
    }
  }

  async stop(): Promise<void> {
    await this.admin?.end();
    await this.container?.stop();
    await Promise.all(
      this.tempDirs.map((d) => rm(d, { recursive: true, force: true })),
    );
  }
}
