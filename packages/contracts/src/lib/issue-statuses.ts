// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import type { ValidationCode } from './error-codes.js';
import {
  ISSUE_STATUS_COLORS,
  ISSUE_STATUS_NAME_MAX_LENGTH,
  ISSUE_STATUS_TYPES,
} from './issue-constants.js';
import { ExpectedVersion } from './projects.js';

/**
 * A project's own issue statuses (VX-ADR-37, VX-130). Each project has an ordered set; every status
 * has a shared type, so views across projects and progress work by type. The set always has a
 * status of type `done` and one default status of type `backlog` or `unstarted`, where new issues
 * start. Maintainers and owners change it; every change carries `Idempotency-Key`, and a change to
 * an existing status also its `expectedVersion` (VX-ADR-33).
 */

export const IssueStatusType = z.enum(ISSUE_STATUS_TYPES);
export type IssueStatusType = z.infer<typeof IssueStatusType>;
export const IssueStatusColor = z.enum(ISSUE_STATUS_COLORS);
export type IssueStatusColor = z.infer<typeof IssueStatusColor>;

export const IssueStatusName = z
  .string()
  .trim()
  .min(1)
  .max(ISSUE_STATUS_NAME_MAX_LENGTH);

/** A status of a project's set. */
export const IssueStatus = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  name: z.string().min(1),
  type: IssueStatusType,
  color: IssueStatusColor,
  /** 0-based place in the project's order. */
  position: z.number().int().min(0),
  /** Where new issues start; exactly one per project. */
  isDefault: z.boolean(),
  version: z.number().int().positive(),
});
export type IssueStatus = z.infer<typeof IssueStatus>;

/** An issue's status as the issue carries it. */
export const IssueStatusRef = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  type: IssueStatusType,
  color: IssueStatusColor,
});
export type IssueStatusRef = z.infer<typeof IssueStatusRef>;

/** `GET /api/projects/:projectId/issue-statuses` (viewer and above): in the project's order. */
export const IssueStatusListResponse = z.object({
  statuses: z.array(IssueStatus),
});
export type IssueStatusListResponse = z.infer<typeof IssueStatusListResponse>;

export const IssueStatusResponse = z.object({ status: IssueStatus });
export type IssueStatusResponse = z.infer<typeof IssueStatusResponse>;

/**
 * `POST /api/projects/:projectId/issue-statuses` (maintainer and above). Without `position` the
 * status goes last; names are unique in the project, ignoring case.
 */
export const CreateIssueStatusRequest = z.object({
  name: IssueStatusName,
  type: IssueStatusType,
  color: IssueStatusColor.default('neutral'),
  position: z.number().int().min(0).optional(),
});
export type CreateIssueStatusRequest = z.infer<typeof CreateIssueStatusRequest>;

/**
 * `PATCH /api/projects/:projectId/issue-statuses/:statusId` (maintainer and above). `position`
 * moves the status to that place, shifting the others; `isDefault: true` makes it the default
 * (the previous default stops being one). A default cannot be unset directly: make another one
 * the default.
 */
export const UpdateIssueStatusRequest = z
  .object({
    name: IssueStatusName.optional(),
    type: IssueStatusType.optional(),
    color: IssueStatusColor.optional(),
    position: z.number().int().min(0).optional(),
    isDefault: z.literal(true).optional(),
    expectedVersion: ExpectedVersion,
  })
  .refine(
    (r) =>
      r.name !== undefined ||
      r.type !== undefined ||
      r.color !== undefined ||
      r.position !== undefined ||
      r.isDefault !== undefined,
    { message: 'NOTHING_TO_CHANGE' satisfies ValidationCode },
  );
export type UpdateIssueStatusRequest = z.infer<typeof UpdateIssueStatusRequest>;

/**
 * `DELETE /api/projects/:projectId/issue-statuses/:statusId?expectedVersion=3&moveTo=<statusId>`
 * (maintainer and above). A status that issues have needs `moveTo`, another status of the project:
 * the issues move there, each with a history entry. The default status and the last `done` status
 * cannot be deleted.
 */
export const DeleteIssueStatusQuery = z.object({
  expectedVersion: z.coerce.number().pipe(ExpectedVersion),
  moveTo: z.uuid().optional(),
});
export type DeleteIssueStatusQuery = z.infer<typeof DeleteIssueStatusQuery>;
