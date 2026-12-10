// SPDX-License-Identifier: AGPL-3.0-only
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import {
  type MigrationLogger,
  SchemaDowngradeError,
  SchemaNotReadyError,
} from '@vectora-os/db';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { getRollbackPlans } from 'pg-boss';
import {
  PGBOSS_SCHEMA_VERSION,
  pgBossStep,
} from '../queue/queue.migrations.js';
import { QueueService } from '../queue/queue.service.js';
import { POSTGRES_IMAGE } from '../queue/queue.testing.js';
import {
  type MigrationConfig,
  migrationConfigFromEnv,
  prepareDatabase,
} from './migrations.js';

const silent: MigrationLogger = { log: () => undefined, warn: () => undefined };

let container: StartedPostgreSqlContainer;
let admin: pg.Pool;
let dataDir: string;
let counter = 0;

async function freshConfig(waitSeconds = 300): Promise<MigrationConfig> {
  const name = `srv${++counter}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(container.getConnectionUri());
  url.pathname = `/${name}`;
  const config = migrationConfigFromEnv({
    DATABASE_URL: url.toString(),
    VECTORA_DATA_DIR: dataDir,
    VECTORA_MIGRATE_WAIT: String(waitSeconds),
  });
  if (!config) throw new Error('DATABASE_URL was set');
  return config;
}

async function query<T extends pg.QueryResultRow>(
  config: MigrationConfig,
  text: string,
): Promise<T[]> {
  const client = new pg.Client({ connectionString: config.databaseUrl });
  await client.connect();
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  admin = new pg.Pool({
    connectionString: container.getConnectionUri(),
    max: 2,
  });
  dataDir = await mkdtemp(join(tmpdir(), 'vectora-data-'));
}, 120_000);

afterAll(async () => {
  await admin?.end();
  await container?.stop();
  await rm(dataDir, { recursive: true, force: true });
});

describe('prepareDatabase (server startup)', () => {
  it('ROLE=all on an empty database installs the schema and pgboss, no backup; the queue starts with migrate: false', async () => {
    const config = await freshConfig();
    await prepareDatabase('all', config, silent);

    const version = await query<{ version: string }>(
      config,
      'SELECT version FROM pgboss.version',
    );
    expect(Number(version[0]?.version)).toBe(PGBOSS_SCHEMA_VERSION);
    const applied = await query<{ n: string }>(
      config,
      'SELECT count(*)::text AS n FROM drizzle.__drizzle_migrations',
    );
    expect(Number(applied[0]?.n)).toBeGreaterThanOrEqual(1);
    await expect(readdir(join(dataDir, 'backups'))).rejects.toThrow();

    const queue = new QueueService(
      { role: 'all', databaseUrl: config.databaseUrl },
      { stopTimeoutMs: 1_000 },
    );
    await queue.onModuleInit();
    await queue.onApplicationShutdown();

    // A restart finds nothing to do.
    await expect(
      prepareDatabase('worker', config, silent),
    ).resolves.toBeUndefined();
  });

  it('ROLE=api never migrates: it waits for a worker, then starts', async () => {
    const config = await freshConfig(20);
    const api = prepareDatabase('api', { ...config }, silent);
    await new Promise((r) => setTimeout(r, 500));
    const before = await query<{ t: string | null }>(
      config,
      "SELECT to_regclass('pgboss.version')::text AS t",
    );
    expect(before[0]?.t).toBeNull();
    await prepareDatabase('worker', config, silent);
    await expect(api).resolves.toBeUndefined();
  }, 30_000);

  it('ROLE=api gives up when nobody migrates', async () => {
    const config = await freshConfig();
    await expect(
      prepareDatabase('api', { ...config, waitMs: 300 }, silent),
    ).rejects.toThrow(SchemaNotReadyError);
  });

  it('refuses to start on a pgboss schema newer than this build, and the queue refuses too', async () => {
    const config = await freshConfig();
    await prepareDatabase('all', config, silent);
    await query(
      config,
      `UPDATE pgboss.version SET version = '${PGBOSS_SCHEMA_VERSION + 1}'`,
    );

    const error = await prepareDatabase('all', config, silent).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(SchemaDowngradeError);
    expect((error as Error).message).toContain(
      `pgboss) is at version ${PGBOSS_SCHEMA_VERSION + 1}`,
    );
    await expect(prepareDatabase('api', config, silent)).rejects.toThrow(
      SchemaDowngradeError,
    );

    const queue = new QueueService(
      { role: 'all', databaseUrl: config.databaseUrl },
      { stopTimeoutMs: 1_000 },
    );
    await expect(queue.onModuleInit()).rejects.toThrow(SchemaDowngradeError);
  });

  it('upgrades an older pgboss schema, including the CONCURRENTLY index builds', async () => {
    const config = await freshConfig();
    await prepareDatabase('all', config, silent);
    // Roll the queue schema back to v45 with pg-boss's own rollback plans.
    for (let v = PGBOSS_SCHEMA_VERSION; v > 45; v--) {
      await query(config, getRollbackPlans('pgboss', v));
    }
    const indexes = `SELECT indexrelid::regclass::text AS name, indisvalid AS valid
                     FROM pg_index WHERE indexrelid::regclass::text LIKE 'pgboss.job_common_i1%'
                     ORDER BY 1`;
    const before = await query<{ name: string }>(config, indexes);

    const client = new pg.Client({ connectionString: config.databaseUrl });
    await client.connect();
    try {
      const step = pgBossStep();
      expect(await step.status(client)).toMatchObject({
        current: '45',
        pending: true,
      });
      await step.apply(client);
      expect(await step.status(client)).toMatchObject({
        current: String(PGBOSS_SCHEMA_VERSION),
        pending: false,
      });
    } finally {
      await client.end();
    }

    const after = await query<{ name: string; valid: boolean }>(
      config,
      indexes,
    );
    expect(after.length).toBeGreaterThan(before.length);
    expect(after.map((i) => i.name)).toEqual(
      expect.arrayContaining([
        'pgboss.job_common_i14',
        'pgboss.job_common_i15',
        'pgboss.job_common_i16',
      ]),
    );
    expect(after.every((i) => i.valid)).toBe(true);

    const queue = new QueueService(
      { role: 'all', databaseUrl: config.databaseUrl },
      { stopTimeoutMs: 1_000 },
    );
    await queue.onModuleInit();
    await queue.onApplicationShutdown();
  });
});
