// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { project } from './projects.js';

/**
 * Human keys of objects (VX-ADR-34): shared server infrastructure, written only by the server's
 * ObjectKeysService; domain modules ask it for numbers and aliases in their own transactions.
 */

const KINDS = sql`('issue', 'decision', 'document', 'run', 'approval')`;

/** The next number per project and kind: VX-1, VX-2… Numbers are never reused. */
export const objectKeyCounter = pgTable(
  'object_key_counter',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    nextNumber: integer('next_number').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.kind] }),
    check('object_key_counter_kind', sql`${t.kind} in ${KINDS}`),
    check('object_key_counter_next_number', sql`${t.nextNumber} > 1`),
  ],
);

/**
 * A key an object had before it moved to another project: `VX-12` keeps leading to the object
 * that is now `CORE-3`. `key` is the canonical upper-case key.
 */
export const objectKeyAlias = pgTable(
  'object_key_alias',
  {
    key: text('key').primaryKey(),
    kind: text('kind').notNull(),
    targetId: uuid('target_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('object_key_alias_target_id_idx').on(t.targetId),
    check('object_key_alias_kind', sql`${t.kind} in ${KINDS}`),
  ],
);
