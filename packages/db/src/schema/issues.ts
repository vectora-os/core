// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { appUser } from './identity.js';
import { project } from './projects.js';

/**
 * Issues module tables (spec §5 `issue`, `issue_status_history`; VX-121). Only the Issues module
 * writes to them. Ids are UUIDv7 (VX-ADR-34); people see the key `<project key>-<number>`.
 */

const STATUSES = sql`('backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled')`;

export const issue = pgTable(
  'issue',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** From the project's `issue` counter (ObjectKeysService); never reused. */
    number: integer('number').notNull(),
    title: text('title').notNull(),
    /** Markdown. */
    description: text('description').notNull().default(''),
    status: text('status').notNull(),
    priority: text('priority').notNull().default('none'),
    /** A person; agents are never assignees (VX-104 adds delegates). */
    assigneeId: uuid('assignee_id').references(() => appUser.id, {
      onDelete: 'set null',
    }),
    createdBy: uuid('created_by').references(() => appUser.id, {
      onDelete: 'set null',
    }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('issue_project_id_number_key').on(t.projectId, t.number),
    index('issue_project_id_status_idx').on(t.projectId, t.status),
    index('issue_assignee_id_idx').on(t.assigneeId),
    check('issue_number_positive', sql`${t.number} > 0`),
    check('issue_title_not_blank', sql`length(trim(${t.title})) > 0`),
    check('issue_status', sql`${t.status} in ${STATUSES}`),
    check(
      'issue_priority',
      sql`${t.priority} in ('urgent', 'high', 'medium', 'low', 'none')`,
    ),
  ],
);

/** Every status an issue entered: who, when, from what (`null` when it was created). */
export const issueStatusHistory = pgTable(
  'issue_status_history',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    changedBy: uuid('changed_by').references(() => appUser.id, {
      onDelete: 'set null',
    }),
    changedAt: timestamp('changed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('issue_status_history_issue_id_idx').on(t.issueId, t.changedAt),
    check(
      'issue_status_history_from',
      sql`${t.fromStatus} is null or ${t.fromStatus} in ${STATUSES}`,
    ),
    check('issue_status_history_to', sql`${t.toStatus} in ${STATUSES}`),
  ],
);
