// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import {
  ISSUE_DESCRIPTION_MAX_LENGTH,
  ISSUE_PAGE_SIZE,
  ISSUE_PAGE_SIZE_MAX,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  ISSUE_TITLE_MAX_LENGTH,
} from './issue-constants.js';

/**
 * Issues (VX-23, VX-121). An issue has a UUID inside and a key outside (`VX-12`, VX-ADR-34); every
 * mutation carries `Idempotency-Key` and, when it changes an existing issue, `expectedVersion`
 * (VX-ADR-33). Paths take the key or the UUID.
 */

export const IssueStatus = z.enum(ISSUE_STATUSES);
export type IssueStatus = z.infer<typeof IssueStatus>;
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
  status: IssueStatus,
  priority: IssuePriority,
  /** A person; agents become delegates later (VX-104), never assignees. */
  assigneeId: z.uuid().nullable(),
  createdBy: z.uuid().nullable(),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Issue = z.infer<typeof Issue>;

/** `POST /api/projects/:projectId/issues` (member and above). */
export const CreateIssueRequest = z.object({
  title: IssueTitle,
  description: IssueDescription.default(''),
  status: IssueStatus.default('backlog'),
  priority: IssuePriority.default('none'),
});
export type CreateIssueRequest = z.infer<typeof CreateIssueRequest>;

/**
 * `GET /api/projects/:projectId/issues`: newest first. `status` is one status or several separated
 * by commas; `before` is the number to continue below, from `nextBefore` of the previous page.
 */
export const IssueListQuery = z.object({
  status: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',') : []))
    .pipe(z.array(IssueStatus)),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ISSUE_PAGE_SIZE_MAX)
    .default(ISSUE_PAGE_SIZE),
  before: z.coerce.number().int().positive().optional(),
});
export type IssueListQuery = z.infer<typeof IssueListQuery>;

export const IssueResponse = z.object({ issue: Issue });
export type IssueResponse = z.infer<typeof IssueResponse>;

export const IssueListResponse = z.object({
  issues: z.array(Issue),
  /** Pass as `before` for the next page; `null` on the last one. */
  nextBefore: z.number().int().positive().nullable(),
});
export type IssueListResponse = z.infer<typeof IssueListResponse>;

/**
 * `PATCH /api/issues/:issueRef` (member and above): the fields to change and the version the client
 * saw. `assigneeId: null` unassigns; an assignee must be a person in the project.
 */
export const UpdateIssueRequest = z
  .object({
    title: IssueTitle.optional(),
    description: IssueDescription.optional(),
    status: IssueStatus.optional(),
    priority: IssuePriority.optional(),
    assigneeId: z.uuid().nullable().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .refine(
    (r) =>
      r.title !== undefined ||
      r.description !== undefined ||
      r.status !== undefined ||
      r.priority !== undefined ||
      r.assigneeId !== undefined,
    { message: 'Nothing to change' },
  );
export type UpdateIssueRequest = z.infer<typeof UpdateIssueRequest>;

/** One status an issue entered; `fromStatus` is `null` for the first one, at creation. */
export const IssueHistoryEntry = z.object({
  fromStatus: IssueStatus.nullable(),
  toStatus: IssueStatus,
  changedBy: z.uuid().nullable(),
  changedAt: z.iso.datetime(),
});
export type IssueHistoryEntry = z.infer<typeof IssueHistoryEntry>;

/** `GET /api/issues/:issueRef/history`: oldest first. */
export const IssueHistoryResponse = z.object({
  history: z.array(IssueHistoryEntry),
});
export type IssueHistoryResponse = z.infer<typeof IssueHistoryResponse>;
