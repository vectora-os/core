// SPDX-License-Identifier: AGPL-3.0-only
import { department, project } from '@vectora-os/db';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../idempotency/idempotency.service.js';

/**
 * Projects and departments share one namespace of keys (VX-ADR-37): `ENG` is one or the other. Two
 * tables cannot share a unique index, so whoever creates either first takes this lock on the key
 * until the transaction ends, then looks in the other table. `false`: the other kind has the key.
 * The unique index of its own table still catches the rest.
 */
export async function claimKey(
  tx: Tx,
  key: string,
  kind: 'project' | 'department',
): Promise<boolean> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`projects.key:${key}`}, 0))`,
  );
  const other = kind === 'project' ? department : project;
  const rows = await tx
    .select({ id: other.id })
    .from(other)
    .where(eq(other.key, key))
    .limit(1);
  return rows.length === 0;
}
