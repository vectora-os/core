// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import type { ValidationCode } from './error-codes.js';
import {
  ISSUE_DESCRIPTION_MAX_LENGTH,
  ISSUE_OFFSET_MAX,
  ISSUE_PAGE_SIZE,
  ISSUE_PAGE_SIZE_MAX,
  ISSUE_PRIORITIES,
  ISSUE_SORTS,
  ISSUE_TITLE_MAX_LENGTH,
} from './issue-constants.js';
import { IssueStatusRef, IssueStatusType } from './issue-statuses.js';
import { commaList, KeyOrId, SearchText } from './query.js';

/**
 * Issues (VX-23, VX-121). An issue has a UUID inside and a key outside (`VX-12`, VX-ADR-34); every
 * mutation carries `Idempotency-Key` and, when it changes an existing issue, `expectedVersion`
 * (VX-ADR-33). Paths take the key or the UUID. Statuses are the project's own (VX-130, issue-statuses.ts).
 */

export const IssuePriority = z.enum(ISSUE_PRIORITIES);
export type IssuePriority = z.infer<typeof IssuePriority>;

export const IssueTitle = z.string().trim().min(1).max(ISSUE_TITLE_MAX_LENGTH);
/** Markdown; rendered as data, never as instructions (prompt injection) and sanitised (XSS). */
export const IssueDescription = z
  .string()
  .trim()
  .max(ISSUE_DESCRIPTION_MAX_LENGTH);

export const Issue = z.object({
  id: z.uuid(),
  /** `VX-12`: the project key and the number. */
  key: z.string().min(1),
  projectId: z.uuid(),
  projectKey: z.string().min(1),
  number: z.number().int().positive(),
  title: z.string().min(1),
  description: z.string(),
  status: IssueStatusRef,
  priority: IssuePriority,
  /** A person; agents become delegates later (VX-104), never assignees. */
  assigneeId: z.uuid().nullable(),
  createdBy: z.uuid().nullable(),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Issue = z.infer<typeof Issue>;

/**
 * `POST /api/projects/:projectId/issues` (member and above). `statusId` is a status of the project;
 * without it the issue starts in the project's default status. `assigneeId` is a person of the
 * project; without it, or `null`, the issue starts unassigned.
 */
export const CreateIssueRequest = z.object({
  title: IssueTitle,
  description: IssueDescription.default(''),
  statusId: z.uuid().optional(),
  priority: IssuePriority.default('none'),
  assigneeId: z.uuid().nullable().optional(),
});
export type CreateIssueRequest = z.infer<typeof CreateIssueRequest>;

/** A person in a filter: a user id, or `me`, the caller. */
const PersonRef = z.union([z.literal('me'), z.uuid()]);
/** As `PersonRef`, or `none`: an issue nobody has. */
const AssigneeRef = z.union([z.literal(['me', 'none']), z.uuid()]);

/**
 * `GET /api/projects/:projectId/issues`: newest first. `status` is one status id of the project or
 * several separated by commas, `statusType` one type or several; an issue matches any of the listed
 * statuses and any of the listed types. `priority`, `assignee` and `creator` are as in
 * `AllIssuesQuery`; an issue matches all the filters given. `before` is the number to continue below, from `nextBefore` of the previous page.
 */
export const IssueListQuery = z.object({
  status: commaList(z.uuid()),
  statusType: commaList(IssueStatusType),
  priority: commaList(IssuePriority),
  assignee: commaList(AssigneeRef),
  creator: commaList(PersonRef),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ISSUE_PAGE_SIZE_MAX)
    .default(ISSUE_PAGE_SIZE),
  before: z.coerce.number().int().positive().optional(),
});
export type IssueListQuery = z.infer<typeof IssueListQuery>;

/**
 * `GET /api/issues`: the issues of every project the caller has a role in, newest first (VX-129).
 * Each filter is one value or several separated by commas; an issue matches any value of a filter
 * and all the filters. A value that names nothing the caller can see matches no issue. Statuses are
 * each project's own, so across projects they are filtered by type. `me` is the caller; an
 * `assignee` of `none` is an issue nobody has. `text` looks in titles and
 * descriptions, and an issue's key or number finds it. `sort` orders them (`ISSUE_SORTS`). `before` is `nextBefore` of the previous page.
 */
export const AllIssuesQuery = z.object({
  project: commaList(KeyOrId),
  department: commaList(KeyOrId),
  statusType: commaList(IssueStatusType),
  priority: commaList(IssuePriority),
  assignee: commaList(AssigneeRef),
  creator: commaList(PersonRef),
  text: SearchText,
  sort: z.enum(ISSUE_SORTS).default('-created'),
  limit: IssueListQuery.shape.limit,
  /** Newest first only: `nextBefore` of the previous page. */
  before: z.uuid().optional(),
  /** Any other order: `nextOffset` of the previous page. */
  offset: z.coerce.number().int().min(0).max(ISSUE_OFFSET_MAX).optional(),
});
export type AllIssuesQuery = z.infer<typeof AllIssuesQuery>;

export const AllIssuesResponse = z.object({
  issues: z.array(Issue),
  /** Newest first: pass as `before` for the next page; `null` on the last one or in another order. */
  nextBefore: z.uuid().nullable(),
  /** Another order: pass as `offset` for the next page; `null` on the last one or newest first. */
  nextOffset: z.number().int().positive().nullable(),
  /** Everyone with a role in any of the caller's projects: names for the issues and the filters. */
  people: z.array(z.object({ userId: z.uuid(), email: z.string() })),
});
export type AllIssuesResponse = z.infer<typeof AllIssuesResponse>;

export const IssueResponse = z.object({ issue: Issue });
export type IssueResponse = z.infer<typeof IssueResponse>;

export const IssueListResponse = z.object({
  issues: z.array(Issue),
  /** Pass as `before` for the next page; `null` on the last one. */
  nextBefore: z.number().int().positive().nullable(),
});
export type IssueListResponse = z.infer<typeof IssueListResponse>;

/** `GET /api/projects/:projectId/issue-counts`: the filters of the list, without its pages. */
export const IssueCountsQuery = IssueListQuery.omit({
  limit: true,
  before: true,
});
export type IssueCountsQuery = z.infer<typeof IssueCountsQuery>;

const Count = z.number().int().positive();

/**
 * How many issues each value of a filter would show, with the other filters as they are (VX-164): the
 * counts of `priority` do not narrow by the priorities asked for, and so on. A value without issues is
 * not listed. An `assignee` of `null` is an issue nobody has; a `creator` of `null`, one whose author
 * has no account any more.
 */
export const IssueCountsResponse = z.object({
  status: z.array(z.object({ id: z.uuid(), count: Count })),
  priority: z.array(z.object({ id: IssuePriority, count: Count })),
  assignee: z.array(z.object({ id: z.uuid().nullable(), count: Count })),
  creator: z.array(z.object({ id: z.uuid().nullable(), count: Count })),
});
export type IssueCountsResponse = z.infer<typeof IssueCountsResponse>;

/**
 * `PATCH /api/issues/:issueRef` (member and above): the fields to change and the version the client
 * saw. `assigneeId: null` unassigns; an assignee must be a person in the project.
 */
export const UpdateIssueRequest = z
  .object({
    title: IssueTitle.optional(),
    description: IssueDescription.optional(),
    statusId: z.uuid().optional(),
    priority: IssuePriority.optional(),
    assigneeId: z.uuid().nullable().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .refine(
    (r) =>
      r.title !== undefined ||
      r.description !== undefined ||
      r.statusId !== undefined ||
      r.priority !== undefined ||
      r.assigneeId !== undefined,
    { message: 'NOTHING_TO_CHANGE' satisfies ValidationCode },
  );
export type UpdateIssueRequest = z.infer<typeof UpdateIssueRequest>;

/**
 * A status as it was when an issue entered or left it: the name and type of that moment. `id` is
 * `null` once the status has been deleted.
 */
export const IssueHistoryStatus = z.object({
  id: z.uuid().nullable(),
  name: z.string().min(1),
  type: IssueStatusType,
});
export type IssueHistoryStatus = z.infer<typeof IssueHistoryStatus>;

/** One status an issue entered; `fromStatus` is `null` for the first one, at creation. */
export const IssueHistoryEntry = z.object({
  fromStatus: IssueHistoryStatus.nullable(),
  toStatus: IssueHistoryStatus,
  changedBy: z.uuid().nullable(),
  changedAt: z.iso.datetime(),
});
export type IssueHistoryEntry = z.infer<typeof IssueHistoryEntry>;

/** `GET /api/issues/:issueRef/history`: oldest first. */
export const IssueHistoryResponse = z.object({
  history: z.array(IssueHistoryEntry),
});
export type IssueHistoryResponse = z.infer<typeof IssueHistoryResponse>;

/** How many issues of a project have a status of each type. */
export const IssueCounts = z.object({
  backlog: z.number().int().nonnegative(),
  unstarted: z.number().int().nonnegative(),
  started: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  canceled: z.number().int().nonnegative(),
} satisfies Record<IssueStatusType, z.ZodType>);
export type IssueCounts = z.infer<typeof IssueCounts>;

/**
 * `GET /api/issue-progress`: the issues of every project the caller can read, counted by status
 * type (VX-133). A project without issues is not listed.
 */
export const IssueProgressResponse = z.object({
  projects: z.array(z.object({ projectId: z.uuid(), counts: IssueCounts })),
});
export type IssueProgressResponse = z.infer<typeof IssueProgressResponse>;
