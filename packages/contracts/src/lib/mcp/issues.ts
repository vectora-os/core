// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import {
  IssueStatusName,
  IssueStatusRef,
  IssueStatusType,
} from '../issue-statuses.js';
import { Issue } from '../issues.js';

/** MCP tools that read issues (spec §7, VX-127). */
export const ISSUE_SEARCH_TOOL = 'issue_search';
export const ISSUE_GET_TOOL = 'issue_get';

export const ISSUE_SEARCH_LIMIT = 20;
export const ISSUE_SEARCH_LIMIT_MAX = 50;

/** Input of `issue_search`: an issue matches when it fits everything given. */
export const IssueSearchInput = z.object({
  project: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe(
      'Project key, for example "VX", or the project id. Without it: every project the token covers.',
    ),
  text: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Words to find in titles and descriptions. All must be there; each also matches longer words that begin with it.',
    ),
  status: z
    .array(IssueStatusName)
    .max(20)
    .default([])
    .describe(
      'Names of statuses, for example ["In progress"], in any case. Each project has its own.',
    ),
  statusType: z
    .array(IssueStatusType)
    .max(5)
    .default([])
    .describe(
      'Types of statuses, the same in every project. Open work: backlog, unstarted, started.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(ISSUE_SEARCH_LIMIT_MAX)
    .default(ISSUE_SEARCH_LIMIT),
  before: z
    .uuid()
    .optional()
    .describe('`nextBefore` of the previous page, for the next one.'),
});
export type IssueSearchInput = z.infer<typeof IssueSearchInput>;

/** An issue in a list: enough to choose one; `issue_get` gives the rest. */
export const IssueSummary = Issue.pick({
  id: true,
  key: true,
  projectKey: true,
  title: true,
  priority: true,
  assigneeId: true,
  version: true,
  updatedAt: true,
}).extend({ status: IssueStatusRef.pick({ name: true, type: true }) });
export type IssueSummary = z.infer<typeof IssueSummary>;

/** Structured output of `issue_search`, newest first. */
export const IssueSearchOutput = z.object({
  issues: z.array(IssueSummary),
  /** Pass as `before` for the next page; `null` on the last one. */
  nextBefore: z.uuid().nullable(),
});
export type IssueSearchOutput = z.infer<typeof IssueSearchOutput>;

/** Input of `issue_get`. */
export const IssueGetInput = z.object({
  issue: z
    .string()
    .min(1)
    .max(64)
    .describe('Issue key, for example "VX-12" in any case, or the issue id.'),
});
export type IssueGetInput = z.infer<typeof IssueGetInput>;

/** Structured output of `issue_get`. */
export const IssueGetOutput = z.object({ issue: Issue });
export type IssueGetOutput = z.infer<typeof IssueGetOutput>;
