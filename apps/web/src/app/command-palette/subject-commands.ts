// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import { inject } from '@angular/core';
import type { Issue } from '@vectora-os/contracts';
import { Router } from '@angular/router';
import { I18n } from '../i18n/i18n';
import { dialogsClosed } from '../issues/dialog-focus';
import type { PaletteCommand } from './commands';

/** The properties of an issue that have a key and a picker. */
export type IssueProperty = 'status' | 'priority' | 'assignee';

/**
 * The palette's commands for one issue or document, the same wherever it is on screen: on its page,
 * in a list, on the board (VX-159). Call it in an injection context.
 */
export function subjectCommands() {
  const { t } = inject(I18n);
  const router = inject(Router);
  const document = inject(DOCUMENT);
  /** Taiga gives focus back when the palette leaves: a command that moves focus runs after it. */
  const after = (action: () => void) => () =>
    void dialogsClosed(document).then(action);

  return {
    after,
    /** "Change status S", "Set priority P", "Assign to A". */
    properties: (
      pick: (property: IssueProperty) => void,
      only: readonly IssueProperty[] = ['status', 'priority', 'assignee'],
    ): PaletteCommand[] =>
      (
        [
          ['status', 'picker.status', '@tui.circle-dot', 'S'],
          ['priority', 'picker.priority', '@tui.signal-high', 'P'],
          ['assignee', 'picker.assignee', '@tui.user-round', 'A'],
        ] as const
      )
        .filter(([property]) => only.includes(property))
        .map(([property, label, icon, shortcut]) => ({
          id: `subject:${property}`,
          label: t(label),
          icon,
          shortcut,
          run: after(() => pick(property)),
        })),
    copyKey: (key: string, say: (text: string) => void): PaletteCommand => ({
      id: 'subject:copy',
      label: t('palette.copyKey'),
      icon: '@tui.copy',
      run: () =>
        void navigator.clipboard.writeText(key).then(
          () => say(t('issues.copied', { count: 1 })),
          () => say(t('issues.copyFailed')),
        ),
    }),
    open: (issue: Pick<Issue, 'key'>): PaletteCommand => ({
      id: 'subject:open',
      label: t('palette.open'),
      icon: '@tui.arrow-right',
      shortcut: 'Enter',
      run: () => void router.navigate(['/issues', issue.key]),
    }),
  };
}
