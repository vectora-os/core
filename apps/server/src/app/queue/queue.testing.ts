// SPDX-License-Identifier: AGPL-3.0-only
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { PgBoss } from 'pg-boss';
import type { Role } from './queue.config.js';
import { pgBossStep } from './queue.migrations.js';
import { QueueService, type QueueServiceOptions } from './queue.service.js';

/** Test-only view of the raw pg-boss client; production code never gets it. */
export class TestQueueService extends QueueService {
  get pgBoss(): PgBoss {
    return this.boss;
  }
}

/** The image from deploy/docker-compose.yml: tests run on the Postgres that ships. */
export const POSTGRES_IMAGE = 'pgvector/pgvector:1.0.0-pg19-bookworm';

/** One Postgres container per test file, plus the queue services the tests start. */
export class QueueTestbed {
  private container?: StartedPostgreSqlContainer;
  private readonly services: QueueService[] = [];
  pool!: pg.Pool;

  get databaseUrl(): string {
    if (!this.container) throw new Error('QueueTestbed.start() first');
    return this.container.getConnectionUri();
  }

  async start(): Promise<void> {
    this.container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    this.pool = new pg.Pool({
      connectionString: this.container.getConnectionUri(),
    });
    // In production the migration runner does this before pg-boss starts (VX-ADR-26).
    const client = await this.pool.connect();
    try {
      await pgBossStep().apply(client);
    } finally {
      client.release();
    }
  }

  async queue(
    role: Role = 'all',
    options: QueueServiceOptions = {},
  ): Promise<TestQueueService> {
    const service = new TestQueueService(
      { role, databaseUrl: this.databaseUrl },
      { stopTimeoutMs: 2_000, ...options },
    );
    await service.onModuleInit();
    this.services.push(service);
    return service;
  }

  async stop(): Promise<void> {
    await Promise.all(this.services.map((s) => s.onApplicationShutdown()));
    await this.pool?.end();
    await this.container?.stop();
  }
}

/** Queue names are unique per test, so tests in a file never share jobs. */
export function queueName(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

export async function waitFor(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 15_000,
  stepMs = 50,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('waitFor: timed out');
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));
