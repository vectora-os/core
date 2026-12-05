// SPDX-License-Identifier: Apache-2.0
/**
 * Statuses, priorities and limits of issues (VX-23, VX-121), kept free of zod so the web app can use
 * them without bundling the schemas. A fixed set in the MVP, chosen by the product owner on
 * 05.12.2026; `triage` comes with VX-103.
 */

/** In workflow order. */
export const ISSUE_STATUSES = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'canceled',
] as const;

/** From most to least pressing; `none` means not set. */
export const ISSUE_PRIORITIES = [
  'urgent',
  'high',
  'medium',
  'low',
  'none',
] as const;

export const ISSUE_STATUS_LABEL: Record<
  (typeof ISSUE_STATUSES)[number],
  string
> = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  canceled: 'Canceled',
};

export const ISSUE_PRIORITY_LABEL: Record<
  (typeof ISSUE_PRIORITIES)[number],
  string
> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority',
};

export const ISSUE_TITLE_MAX_LENGTH = 300;
export const ISSUE_DESCRIPTION_MAX_LENGTH = 50_000;
/** Page size of issue lists: the default and the most a request may ask for. */
export const ISSUE_PAGE_SIZE = 50;
export const ISSUE_PAGE_SIZE_MAX = 200;

/**
 * Relations between issues of one project (VX-125), as seen from one of them. `blocked_by` and
 * `duplicated_by` are the other side of `blocks` and `duplicates`; `relates` is the same from both.
 */
export const ISSUE_RELATION_TYPES = [
  'blocks',
  'blocked_by',
  'relates',
  'duplicates',
  'duplicated_by',
] as const;

export const ISSUE_RELATION_LABEL: Record<
  (typeof ISSUE_RELATION_TYPES)[number],
  string
> = {
  blocks: 'Blocks',
  blocked_by: 'Blocked by',
  relates: 'Related to',
  duplicates: 'Duplicates',
  duplicated_by: 'Duplicated by',
};
