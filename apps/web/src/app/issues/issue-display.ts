// SPDX-License-Identifier: AGPL-3.0-only
import type {
  IssuePriority,
  IssueRelationType,
  IssueStatusColor,
  IssueStatusType,
} from '@vectora-os/contracts';
import type { PlainKey } from '@vectora-os/i18n';

/**
 * How statuses and priorities look (docs/ux.md §3): an icon and a word, never colour alone. A
 * status's icon follows its type (VX-130), its colour token tints it (`status_<color>` in
 * `issues.less`), and its name carries the meaning.
 */
export const STATUS_ICON: Record<IssueStatusType, string> = {
  backlog: '@tui.circle-dashed',
  unstarted: '@tui.circle',
  started: '@tui.circle-dot',
  done: '@tui.circle-check',
  canceled: '@tui.circle-x',
};

/**
 * The colour a status type shows where no project's status is at hand (the status filter across
 * projects): the colour of that type in the statuses every project starts with.
 */
export const STATUS_TYPE_COLOR: Record<IssueStatusType, IssueStatusColor> = {
  backlog: 'neutral',
  unstarted: 'neutral',
  started: 'warning',
  done: 'success',
  canceled: 'neutral',
};

export const PRIORITY_ICON: Record<IssuePriority, string> = {
  urgent: '@tui.circle-alert',
  high: '@tui.signal-high',
  medium: '@tui.signal-medium',
  low: '@tui.signal-low',
  none: '@tui.minus',
};

/** Names of priorities, status types, relations and status colours, as message keys (VX-151). */
export const PRIORITY_LABEL: Record<IssuePriority, PlainKey> = {
  urgent: 'priority.urgent',
  high: 'priority.high',
  medium: 'priority.medium',
  low: 'priority.low',
  none: 'priority.none',
};

export const STATUS_TYPE_LABEL: Record<IssueStatusType, PlainKey> = {
  backlog: 'statusType.backlog',
  unstarted: 'statusType.unstarted',
  started: 'statusType.started',
  done: 'statusType.done',
  canceled: 'statusType.canceled',
};

export const RELATION_LABEL: Record<IssueRelationType, PlainKey> = {
  blocks: 'relation.blocks',
  blocked_by: 'relation.blocked_by',
  relates: 'relation.relates',
  duplicates: 'relation.duplicates',
  duplicated_by: 'relation.duplicated_by',
};

export const STATUS_COLOR_LABEL: Record<IssueStatusColor, PlainKey> = {
  neutral: 'statusColor.neutral',
  info: 'statusColor.info',
  warning: 'statusColor.warning',
  success: 'statusColor.success',
  danger: 'statusColor.danger',
  accent: 'statusColor.accent',
};

/** "Unassigned" in an assignee picker, which needs a value for it. */
export const UNASSIGNED = 'none';
