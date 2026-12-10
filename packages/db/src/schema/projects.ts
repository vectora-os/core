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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { appUser } from './identity.js';

/**
 * Projects module tables (spec §5 `project`, `project_member`; VX-ADR-11, VX-ADR-31, VX-ADR-33;
 * departments VX-ADR-37). Only the Projects module writes to them.
 */

/**
 * A department: groups projects, which inherit its members' roles. `key` (e.g. `ENG`) never changes
 * and shares one namespace with project keys (enforced by the service).
 */
export const department = pgTable(
  'department',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('department_key_key').on(t.key),
    check('department_key_format', sql`${t.key} ~ '^[A-Z][A-Z0-9]{1,9}$'`),
    check('department_name_not_blank', sql`length(trim(${t.name})) > 0`),
  ],
);

/** A person's role in a department. A department always keeps an owner (enforced by the service). */
export const departmentMember = pgTable(
  'department_member',
  {
    departmentId: uuid('department_id')
      .notNull()
      .references(() => department.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.departmentId, t.userId] }),
    index('department_member_user_id_idx').on(t.userId),
    check(
      'department_member_role',
      sql`${t.role} in ('viewer', 'member', 'maintainer', 'owner')`,
    ),
  ],
);

/** A project. `key` (e.g. `VX`) is set at creation and never changes: issue keys are built from it. */
export const project = pgTable(
  'project',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    /** At most one department; a department that still has projects cannot be deleted. */
    departmentId: uuid('department_id').references(() => department.id),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('project_key_key').on(t.key),
    index('project_department_id_idx').on(t.departmentId),
    check('project_key_format', sql`${t.key} ~ '^[A-Z][A-Z0-9]{1,9}$'`),
    check('project_name_not_blank', sql`length(trim(${t.name})) > 0`),
  ],
);

/** A person's role in a project. A project always keeps at least one owner (enforced by the service). */
export const projectMember = pgTable(
  'project_member',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index('project_member_user_id_idx').on(t.userId),
    check(
      'project_member_role',
      sql`${t.role} in ('viewer', 'member', 'maintainer', 'owner')`,
    ),
  ],
);
