// SPDX-License-Identifier: AGPL-3.0-only
import type { IssuePriority, IssueStatus } from '@vectora-os/contracts';

/**
 * How statuses and priorities look (docs/ux.md §3): an icon and a word, never colour alone. The tone
 * picks a colour token in `issues.less`; the word carries the meaning.
 */
export const STATUS_ICON: Record<IssueStatus, string> = {
  backlog: '@tui.circle-dashed',
  todo: '@tui.circle',
  in_progress: '@tui.circle-dot',
  in_review: '@tui.circle-dot-dashed',
  done: '@tui.circle-check',
  canceled: '@tui.circle-x',
};

export const PRIORITY_ICON: Record<IssuePriority, string> = {
  urgent: '@tui.circle-alert',
  high: '@tui.signal-high',
  medium: '@tui.signal-medium',
  low: '@tui.signal-low',
  none: '@tui.minus',
};
