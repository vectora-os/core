// SPDX-License-Identifier: AGPL-3.0-only
import { appUser, type Database, session } from '@vectora-os/db';
import { eq, sql } from 'drizzle-orm';
import { hashPassword } from './password.js';

/** Serializes the creation of admins across processes: the setup screen, replicas, the CLI. */
export const ADMIN_LOCK = sql`pg_advisory_xact_lock(hashtext('vectora.identity.first-admin'))`;

// lower() on both sides: the same function as the unique index, also for non-ASCII emails.
const hasEmail = (email: string) =>
  eq(sql`lower(${appUser.email})`, sql`lower(${email})`);

/** A new instance admin, whoever there is already. `false` when the email has an account. */
export async function createAdmin(
  db: Database,
  email: string,
  password: string,
): Promise<boolean> {
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select ${ADMIN_LOCK}`);
    const taken = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(hasEmail(email))
      .limit(1);
    if (taken.length > 0) return false;
    await tx
      .insert(appUser)
      .values({ email, passwordHash, isInstanceAdmin: true });
    return true;
  });
}

/** A new password, and every session of the user ends. `false` when nobody has this email. */
export async function resetPassword(
  db: Database,
  email: string,
  password: string,
): Promise<boolean> {
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const [user] = await tx
      .update(appUser)
      .set({
        passwordHash,
        version: sql`${appUser.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(hasEmail(email))
      .returning({ id: appUser.id });
    if (!user) return false;
    await tx.delete(session).where(eq(session.userId, user.id));
    return true;
  });
}

/** Whether anybody administers the instance. */
export async function hasAdmin(db: Database): Promise<boolean> {
  const rows = await db
    .select({ id: appUser.id })
    .from(appUser)
    .where(eq(appUser.isInstanceAdmin, true))
    .limit(1);
  return rows.length > 0;
}
