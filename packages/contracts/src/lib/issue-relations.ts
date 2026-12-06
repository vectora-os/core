// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { ISSUE_RELATION_TYPES } from './issue-constants.js';
import { IssueStatusRef } from './issue-statuses.js';

/**
 * Relations between issues of one project (VX-125): blocks / blocked by, relates, duplicates /
 * duplicated by. Each is stored once and shown from both issues; `blocks` never forms a cycle.
 * Paths take the issue's key, UUID or old key (VX-ADR-34).
 */

export const IssueRelationType = z.enum(ISSUE_RELATION_TYPES);
export type IssueRelationType = z.infer<typeof IssueRelationType>;

/** The other issue of a relation, enough to show and open it. */
export const RelatedIssue = z.object({
  id: z.uuid(),
  key: z.string().min(1),
  title: z.string().min(1),
  status: IssueStatusRef,
});
export type RelatedIssue = z.infer<typeof RelatedIssue>;

/** A relation as seen from the issue in the path: `type` reads "this issue <type> `issue`". */
export const IssueRelation = z.object({
  id: z.uuid(),
  type: IssueRelationType,
  issue: RelatedIssue,
  /** Relations do not change; the version guards removal (VX-ADR-33). */
  version: z.number().int().positive(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type IssueRelation = z.infer<typeof IssueRelation>;

/**
 * `POST /api/issues/:issueRef/relations` (member and above): `target` is the other issue's key
 * (`VX-12`, any case) or UUID, in the same project.
 */
export const CreateIssueRelationRequest = z.object({
  type: IssueRelationType,
  target: z.string().trim().min(1).max(64),
});
export type CreateIssueRelationRequest = z.infer<
  typeof CreateIssueRelationRequest
>;

export const IssueRelationResponse = z.object({ relation: IssueRelation });
export type IssueRelationResponse = z.infer<typeof IssueRelationResponse>;

/** `GET /api/issues/:issueRef/relations`: grouped by type in the order of `ISSUE_RELATION_TYPES`. */
export const IssueRelationListResponse = z.object({
  relations: z.array(IssueRelation),
});
export type IssueRelationListResponse = z.infer<
  typeof IssueRelationListResponse
>;
