// SPDX-License-Identifier: Apache-2.0
/**
 * Statuses, priorities and limits of issues (VX-23, VX-121, VX-130), kept free of zod so the web app
 * can use them without bundling the schemas. Each project has its own ordered statuses (VX-ADR-37);
 * every status has one of the shared types below, which views across projects and progress use.
 */

/** Shared status types, in workflow order (as in Linear). */
export const ISSUE_STATUS_TYPES = [
  'backlog',
  'unstarted',
  'started',
  'done',
  'canceled',
] as const;

/** Types a project's default status (where a new issue starts) may have. */
export const ISSUE_DEFAULT_STATUS_TYPES = ['backlog', 'unstarted'] as const;

/** Colours a status may take: theme tokens (`--color-<name>`; `neutral` is the muted text colour). */
export const ISSUE_STATUS_COLORS = [
  'neutral',
  'info',
  'warning',
  'success',
  'danger',
  'accent',
] as const;

/**
 * The statuses every new project starts with, in order; the first is the default. Projects that
 * existed before per-project statuses got the same set (migration 0006).
 */
export const DEFAULT_ISSUE_STATUSES = [
  { name: 'Backlog', type: 'backlog', color: 'neutral' },
  { name: 'Todo', type: 'unstarted', color: 'neutral' },
  { name: 'In progress', type: 'started', color: 'warning' },
  { name: 'In review', type: 'started', color: 'info' },
  { name: 'Done', type: 'done', color: 'success' },
  { name: 'Canceled', type: 'canceled', color: 'neutral' },
] as const satisfies readonly {
  name: string;
  type: (typeof ISSUE_STATUS_TYPES)[number];
  color: (typeof ISSUE_STATUS_COLORS)[number];
}[];

export const ISSUE_STATUS_TYPE_LABEL: Record<
  (typeof ISSUE_STATUS_TYPES)[number],
  string
> = {
  backlog: 'Backlog',
  unstarted: 'Not started',
  started: 'Started',
  done: 'Done',
  canceled: 'Canceled',
};

export const ISSUE_STATUS_NAME_MAX_LENGTH = 40;
/** The most statuses one project may have. */
export const ISSUE_STATUSES_MAX = 50;

/** From most to least pressing; `none` means not set. */
export const ISSUE_PRIORITIES = [
  'urgent',
  'high',
  'medium',
  'low',
  'none',
] as const;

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
