// SPDX-License-Identifier: AGPL-3.0-only
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { appUser, type Database } from '@vectora-os/db';
import { eq, sql } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import {
  HashQueueFullError,
  hashPassword,
  needsRehash,
  prepareDummyHash,
  verifyAgainstDummy,
  verifyPassword,
} from './password.js';
import { CLOCK, type Clock } from './sessions.service.js';
import type { Executor } from '../database/executor.js';

export interface UserRecord {
  id: string;
  email: string;
  instanceAdmin: boolean;
}

/** Serializes first-admin creation across processes and replicas. */
const SETUP_LOCK = sql`pg_advisory_xact_lock(hashtext('vectora.identity.first-admin'))`;

/** Owner of `app_user` (Identity module). */
@Injectable()
export class UsersService implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** The dummy hash for unknown emails is ready before the first sign-in (VX-ADR-32). */
  async onModuleInit(): Promise<void> {
    await prepareDummyHash();
  }

  async hasUsers(): Promise<boolean> {
    const rows = await this.db
      .select({ id: appUser.id })
      .from(appUser)
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Creates the first instance admin, atomically and only while no user exists.
   * Returns `null` when someone else got there first.
   */
  async createFirstAdmin(
    email: string,
    password: string,
  ): Promise<UserRecord | null> {
    const passwordHash = await hashPassword(password);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select ${SETUP_LOCK}`);
      const existing = await tx
        .select({ id: appUser.id })
        .from(appUser)
        .limit(1);
      if (existing.length > 0) return null;
      const [row] = await tx
        .insert(appUser)
        .values({ email, passwordHash, isInstanceAdmin: true })
        .returning();
      return row ? toRecord(row) : null;
    });
  }

  /**
   * The user for an email/password pair, or `null`. Unknown emails take as long as wrong
   * passwords. A hash with old parameters is upgraded on success, as a versioned change.
   */
  async authenticate(
    email: string,
    password: string,
  ): Promise<UserRecord | null> {
    // lower() on both sides: the same function as the unique index, also for non-ASCII emails.
    const [row] = await this.db
      .select()
      .from(appUser)
      .where(eq(sql`lower(${appUser.email})`, sql`lower(${email.trim()})`))
      .limit(1);
    if (!row) return verifyAgainstDummy(password).then(() => null);
    if (!(await verifyPassword(password, row.passwordHash))) return null;
    if (needsRehash(row.passwordHash)) {
      await this.upgradeHash(row.id, password);
    }
    return toRecord(row);
  }

  /** Best effort: when the argon2 queue is full the upgrade waits for the next sign-in. */
  private async upgradeHash(id: string, password: string): Promise<void> {
    let passwordHash: string;
    try {
      passwordHash = await hashPassword(password);
    } catch (error) {
      if (error instanceof HashQueueFullError) return;
      throw error;
    }
    await this.db
      .update(appUser)
      .set({
        passwordHash,
        version: sql`${appUser.version} + 1`,
        updatedAt: this.now(),
      })
      .where(eq(appUser.id, id));
  }

  /** Case-insensitive, with the same lower() as the unique index. */
  /** `db`: the caller's transaction when it has one open (see Executor). */
  async findByEmail(
    email: string,
    db: Executor = this.db,
  ): Promise<UserRecord | null> {
    const [row] = await db
      .select()
      .from(appUser)
      .where(eq(sql`lower(${appUser.email})`, sql`lower(${email.trim()})`))
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    const [row] = await this.db
      .select()
      .from(appUser)
      .where(eq(appUser.id, id))
      .limit(1);
    return row ? toRecord(row) : null;
  }
}

function toRecord(row: typeof appUser.$inferSelect): UserRecord {
  return { id: row.id, email: row.email, instanceAdmin: row.isInstanceAdmin };
}
