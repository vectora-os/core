// SPDX-License-Identifier: AGPL-3.0-only
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { appUser } from './identity.js';
import { project } from './projects.js';

/**
 * Issues module tables (spec §5 `issue`, `issue_status_history`; VX-121, VX-130). Only the Issues
 * module writes to them. Ids are UUIDv7 (VX-ADR-34); people see the key `<project key>-<number>`.
 */

const STATUS_TYPES = sql`('backlog', 'unstarted', 'started', 'done', 'canceled')`;

/**
 * A project's own statuses (VX-ADR-37), ordered by `position`. Every status has a shared `type`;
 * one status per project is the default (type backlog or unstarted) and the Issues module keeps at
 * least one `done` status. `color` names a theme token.
 */
export const issueStatus = pgTable(
  'issue_status',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').notNull(),
    color: text('color').notNull().default('neutral'),
    position: integer('position').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /** Target of the issue's (project, status) key: an issue's status is of its own project. */
    unique('issue_status_project_id_id_key').on(t.projectId, t.id),
    uniqueIndex('issue_status_project_id_name_key').on(
      t.projectId,
      sql`lower(${t.name})`,
    ),
    uniqueIndex('issue_status_project_id_default_key')
      .on(t.projectId)
      .where(sql`${t.isDefault}`),
    check('issue_status_name_not_blank', sql`length(trim(${t.name})) > 0`),
    check('issue_status_type', sql`${t.type} in ${STATUS_TYPES}`),
    check(
      'issue_status_color',
      sql`${t.color} in ('neutral', 'info', 'warning', 'success', 'danger', 'accent')`,
    ),
    check('issue_status_position', sql`${t.position} >= 0`),
    check(
      'issue_status_default_type',
      sql`not ${t.isDefault} or ${t.type} in ('backlog', 'unstarted')`,
    ),
  ],
);

/**
 * What the words of a search are looked up in (VX-127). `simple`: words as they are written, since
 * one instance mixes languages; VX-64 brings word forms. The index below and the queries must use
 * the same expression.
 */
export const issueSearchVector = (t: {
  title: AnyPgColumn;
  description: AnyPgColumn;
}) => sql`to_tsvector('simple', ${t.title} || ' ' || ${t.description})`;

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
    /** A status of the issue's own project (composite key below). */
    statusId: uuid('status_id').notNull(),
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
    index('issue_project_id_status_id_idx').on(t.projectId, t.statusId),
    index('issue_assignee_id_idx').on(t.assigneeId),
    index('issue_search_idx').using('gin', issueSearchVector(t)),
    check('issue_number_positive', sql`${t.number} > 0`),
    check('issue_title_not_blank', sql`length(trim(${t.title})) > 0`),
    check(
      'issue_priority',
      sql`${t.priority} in ('urgent', 'high', 'medium', 'low', 'none')`,
    ),
    foreignKey({
      name: 'issue_status_id_fk',
      columns: [t.projectId, t.statusId],
      foreignColumns: [issueStatus.projectId, issueStatus.id],
    }).onDelete('restrict'),
  ],
);

/**
 * Every status an issue entered: who, when, from what (`null` when it was created). The name and
 * type are those of that moment; the status id is cleared if the status is deleted later.
 */
export const issueStatusHistory = pgTable(
  'issue_status_history',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    fromStatusId: uuid('from_status_id').references(() => issueStatus.id, {
      onDelete: 'set null',
    }),
    fromStatusName: text('from_status_name'),
    fromStatusType: text('from_status_type'),
    toStatusId: uuid('to_status_id').references(() => issueStatus.id, {
      onDelete: 'set null',
    }),
    toStatusName: text('to_status_name').notNull(),
    toStatusType: text('to_status_type').notNull(),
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
      sql`(${t.fromStatusName} is null and ${t.fromStatusType} is null and ${t.fromStatusId} is null) or (${t.fromStatusName} is not null and ${t.fromStatusType} in ${STATUS_TYPES})`,
    ),
    check(
      'issue_status_history_to_type',
      sql`${t.toStatusType} in ${STATUS_TYPES}`,
    ),
  ],
);

/**
 * Relations between issues of one project (VX-125). Each is stored once, in one direction:
 * `blocks` and `duplicates` read "from <type> to"; `relates` has the smaller id first. A pair of
 * issues has at most one relation of each type, in either direction, so A blocks B and B blocks A
 * cannot both exist; longer `blocks` cycles are refused by the Issues module.
 */
export const issueRelation = pgTable(
  'issue_relation',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    fromIssueId: uuid('from_issue_id')
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    toIssueId: uuid('to_issue_id')
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    /** Relations do not change; the version guards removal (VX-ADR-33). */
    version: integer('version').notNull().default(1),
    createdBy: uuid('created_by').references(() => appUser.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('issue_relation_pair_key').on(
      t.type,
      sql`least(${t.fromIssueId}, ${t.toIssueId})`,
      sql`greatest(${t.fromIssueId}, ${t.toIssueId})`,
    ),
    index('issue_relation_from_issue_id_idx').on(t.fromIssueId),
    index('issue_relation_to_issue_id_idx').on(t.toIssueId),
    check(
      'issue_relation_type',
      sql`${t.type} in ('blocks', 'relates', 'duplicates')`,
    ),
    check('issue_relation_not_self', sql`${t.fromIssueId} <> ${t.toIssueId}`),
    check(
      'issue_relation_relates_ordered',
      sql`${t.type} <> 'relates' or ${t.fromIssueId} < ${t.toIssueId}`,
    ),
  ],
);
