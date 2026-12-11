// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { apiError } from '../http/api-error.js';
import { type Database, idempotencyRecord } from '@vectora-os/db';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { DATABASE } from '../database/database.module.js';

/** A transaction of the application database. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface IdempotentResult<T> {
  status: number;
  body: T;
}

export interface IdempotencyScope {
  /** `user:<id>` or `agent:<token id>`: the same key from two principals never collides. */
  principal: string;
  /** Stable operation name including the target, e.g. `projects.members.add:<projectId>`. */
  operation: string;
  /** The client's `Idempotency-Key` header (or MCP `idempotencyKey`), unchecked. */
  key: string | undefined;
  /** The request as the operation sees it; its hash tells a repeat from a different request. */
  request: unknown;
}

/** Records live this long (VX-ADR-33); a repeat after that runs again. */
export const IDEMPOTENCY_TTL_HOURS = 24;

/**
 * The longest a mutation waits for any one lock. Locks are held for milliseconds, so a longer wait
 * means something is stuck; without a limit the requests behind it would take every connection.
 */
export const LOCK_TIMEOUT_MS = 3_000;

const KEY = /^[\x21-\x7E]{1,255}$/;

/** JSON with sorted keys, so `{a, b}` and `{b, a}` hash the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

/** The client's key, or 400 when it is missing or not 1–255 printable ASCII characters. */
export function assertIdempotencyKey(key: string | undefined): string {
  if (key === undefined || !KEY.test(key)) {
    throw apiError(HttpStatus.BAD_REQUEST, 'IDEMPOTENCY_KEY_REQUIRED');
  }
  return key;
}

/** Postgres gave up waiting for a lock (`lock_not_available`); Drizzle wraps the driver's error. */
function isLockTimeout(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } } | null)?.cause;
  return [cause, error as { code?: string } | null].some(
    (e) => e?.code === '55P03',
  );
}

/**
 * Runs a mutation at most once per idempotency key (VX-ADR-33). The record and the mutation
 * commit in one transaction under an advisory lock on the key, so even concurrent repeats create
 * nothing twice. Only successful results are stored: after an error the same key may try again.
 * A mutation that waits too long for a lock is undone and answers 503.
 */
@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger('Idempotency');
  private lastPurge = 0;

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async run<T>(
    scope: IdempotencyScope,
    work: (tx: Tx) => Promise<IdempotentResult<T>>,
  ): Promise<IdempotentResult<T> & { replayed: boolean }> {
    const key = assertIdempotencyKey(scope.key);
    const requestHash = createHash('sha256')
      .update(canonicalJson(scope.request ?? null))
      .digest('hex');
    await this.purgeExpired();

    return this.transaction(async (tx) => {
      const lockKey = `${scope.principal}\n${scope.operation}\n${key}`;
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
      );
      const where = and(
        eq(idempotencyRecord.principal, scope.principal),
        eq(idempotencyRecord.operation, scope.operation),
        eq(idempotencyRecord.key, key),
      );
      const [stored] = await tx
        .select()
        .from(idempotencyRecord)
        .where(and(where, gt(idempotencyRecord.expiresAt, sql`now()`)))
        .limit(1);
      if (stored) {
        if (stored.requestHash !== requestHash) {
          throw apiError(HttpStatus.CONFLICT, 'IDEMPOTENCY_CONFLICT');
        }
        return {
          status: stored.statusCode,
          body: stored.response as T,
          replayed: true,
        };
      }

      const result = await work(tx);
      // An expired record with the same key may still be there: replace it.
      await tx.delete(idempotencyRecord).where(where);
      await tx.insert(idempotencyRecord).values({
        principal: scope.principal,
        operation: scope.operation,
        key,
        requestHash,
        statusCode: result.status,
        response: (result.body ?? {}) as object,
        expiresAt: sql`now() + make_interval(hours => ${IDEMPOTENCY_TTL_HOURS})`,
      });
      return { ...result, replayed: false };
    });
  }

  private async transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('lock_timeout', ${`${LOCK_TIMEOUT_MS}ms`}, true)`,
        );
        return work(tx);
      });
    } catch (error) {
      if (!isLockTimeout(error)) throw error;
      this.logger.warn(
        `a mutation waited over ${LOCK_TIMEOUT_MS} ms for a lock`,
      );
      throw apiError(HttpStatus.SERVICE_UNAVAILABLE, 'SERVER_BUSY');
    }
  }

  /** At most once a minute per process: expired records go, using the expires_at index. */
  private async purgeExpired(): Promise<void> {
    const now = Date.now();
    if (now - this.lastPurge < 60_000) return;
    this.lastPurge = now;
    await this.db
      .delete(idempotencyRecord)
      .where(lt(idempotencyRecord.expiresAt, sql`now()`));
  }
}
