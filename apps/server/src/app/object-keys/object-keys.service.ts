// SPDX-License-Identifier: AGPL-3.0-only
import { Inject, Injectable } from '@nestjs/common';
import {
  formatObjectKey,
  type ObjectKeyKind,
  parseObjectKey,
} from '@vectora-os/contracts';
import {
  type Database,
  objectKeyAlias,
  objectKeyCounter,
} from '@vectora-os/db';
import { eq, sql } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import type { Executor } from '../database/executor.js';

/**
 * Shared server infrastructure (VX-ADR-34): numbers for object keys and the old keys of moved
 * objects. Owns `object_key_counter` and `object_key_alias`; domain modules call it inside the
 * transaction that creates or moves the object, so a rollback gives the number back.
 */
@Injectable()
export class ObjectKeysService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * The next number of `kind` in a project: 1, 2, 3… One upsert takes the row lock, so parallel
   * creators wait for each other and never get the same number; a rolled-back creation releases
   * its number with the transaction.
   */
  async allocate(
    tx: Tx,
    projectId: string,
    kind: ObjectKeyKind,
  ): Promise<number> {
    const [row] = await tx
      .insert(objectKeyCounter)
      .values({ projectId, kind, nextNumber: 2 })
      .onConflictDoUpdate({
        target: [objectKeyCounter.projectId, objectKeyCounter.kind],
        set: { nextNumber: sql`${objectKeyCounter.nextNumber} + 1` },
      })
      .returning({ next: objectKeyCounter.nextNumber });
    if (!row) throw new Error('object key counter returned no row');
    return row.next - 1;
  }

  /** Keeps the old key of an object that moved, so links to it still lead there. */
  async addAlias(
    tx: Tx,
    oldKey: string,
    kind: ObjectKeyKind,
    targetId: string,
  ): Promise<void> {
    const parsed = parseObjectKey(oldKey);
    if (!parsed || parsed.kind !== kind) {
      throw new Error(`not a ${kind} key`);
    }
    await tx
      .insert(objectKeyAlias)
      .values({ key: formatObjectKey(parsed), kind, targetId })
      .onConflictDoNothing();
  }

  /**
   * The id an old key now points to, or `undefined`. No authorization: the caller authorizes the
   * object it finds, and answers "not found" the same way for a missing and a forbidden one.
   */
  async resolveAlias(
    key: string,
    kind: ObjectKeyKind,
    db: Executor = this.db,
  ): Promise<string | undefined> {
    const parsed = parseObjectKey(key);
    if (!parsed || parsed.kind !== kind) return undefined;
    const [row] = await db
      .select({ targetId: objectKeyAlias.targetId, kind: objectKeyAlias.kind })
      .from(objectKeyAlias)
      .where(eq(objectKeyAlias.key, formatObjectKey(parsed)))
      .limit(1);
    return row?.kind === kind ? row.targetId : undefined;
  }
}
