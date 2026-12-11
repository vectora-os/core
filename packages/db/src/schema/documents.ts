// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { appUser } from './identity.js';
import { project } from './projects.js';

/** Documents module tables (spec §5; VX-16). Only the Documents module writes to them. */

/** What is true of the document as a whole; its title and text are in its versions. */
export const document = pgTable(
  'document',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** From the project's `document` counter (ObjectKeysService); never reused. */
    number: integer('number').notNull(),
    /** The current version: a row of `document_version`. */
    version: integer('version').notNull().default(1),
    createdBy: uuid('created_by').references(() => appUser.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Deleted documents keep their rows, so they can be brought back and their keys stay taken. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => appUser.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    uniqueIndex('document_project_id_number_key').on(t.projectId, t.number),
    check('document_number_positive', sql`${t.number} > 0`),
    check('document_version_positive', sql`${t.version} > 0`),
  ],
);

/**
 * A document as someone saved it. Never changed: a trigger in the migration refuses it, except that
 * `created_by` empties when its user is deleted.
 */
export const documentVersion = pgTable(
  'document_version',
  {
    documentId: uuid('document_id')
      .notNull()
      .references(() => document.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    /** Markdown. */
    body: text('body').notNull(),
    /** The earlier version this one brought back. */
    restoredFrom: integer('restored_from'),
    createdBy: uuid('created_by').references(() => appUser.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.documentId, t.version] }),
    check(
      'document_version_title_not_blank',
      sql`length(trim(${t.title})) > 0`,
    ),
    check('document_version_number_positive', sql`${t.version} > 0`),
    check(
      'document_version_restored_from',
      sql`${t.restoredFrom} > 0 and ${t.restoredFrom} < ${t.version}`,
    ),
  ],
);
