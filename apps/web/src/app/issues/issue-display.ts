// SPDX-License-Identifier: AGPL-3.0-only
import type { IssuePriority, IssueStatusType } from '@vectora-os/contracts';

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

export const PRIORITY_ICON: Record<IssuePriority, string> = {
  urgent: '@tui.circle-alert',
  high: '@tui.signal-high',
  medium: '@tui.signal-medium',
  low: '@tui.signal-low',
  none: '@tui.minus',
};
