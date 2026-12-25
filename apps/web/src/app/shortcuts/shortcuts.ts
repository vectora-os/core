// SPDX-License-Identifier: AGPL-3.0-only
import type { PlainKey } from '@vectora-os/i18n';

export interface Shortcut {
  readonly label: PlainKey;
  /** One key or combination, or several that do the same. Keys pressed in turn have a space. */
  readonly keys: readonly string[];
}

export interface ShortcutSection {
  readonly title: PlainKey;
  /** The pages it is about; there it comes first. None: it is about every page. */
  readonly on?: RegExp;
  readonly shortcuts: readonly Shortcut[];
}

const key = (label: PlainKey, ...keys: string[]): Shortcut => ({ label, keys });

const PROPERTIES = [
  key('shortcuts.status', 'S'),
  key('shortcuts.priority', 'P'),
  key('shortcuts.assignee', 'A'),
];

/**
 * Every shortcut of the product, the one place that lists them (docs/ux.md §1, VX-161): the `?`
 * panel shows it. A new shortcut is added here together with its handler.
 */
export const SHORTCUTS: readonly ShortcutSection[] = [
  {
    title: 'shortcuts.section.anywhere',
    shortcuts: [
      key('palette.title', 'Ctrl K', '⌘ K'),
      key('shortcuts.title', '?'),
      key('shortcuts.sidebar', '['),
      key('issues.new', 'N I'),
      key('documents.new', 'N D'),
      key('projects.new', 'N P'),
      key('departments.new', 'N T'),
    ],
  },
  {
    title: 'shortcuts.section.lists',
    on: /^(?!.*[?&]view=board)\/(issues|documents|projects|departments)(\/?([?#]|$)|\/[^/?#]+\/issues)/,
    shortcuts: [
      key('shortcuts.next', 'J', '↓'),
      key('shortcuts.previous', 'K', '↑'),
      key('shortcuts.ends', 'Home', 'End'),
      key('shortcuts.open', 'Enter'),
      key('shortcuts.select', 'X'),
      key('shortcuts.extend', 'Shift J', 'Shift K'),
      key('shortcuts.clear', 'Esc'),
    ],
  },
  {
    title: 'shortcuts.section.issues',
    on: /^\/(issues\/?([?#]|$)|projects\/[^/?#]+\/issues)/,
    shortcuts: [key('issues.new', 'C'), key('shortcuts.filter', 'F')],
  },
  {
    // Of the selected issues, or of the one in focus.
    title: 'shortcuts.section.projectIssues',
    on: /^(?!.*[?&]view=board)\/projects\/[^/?#]+\/issues/,
    shortcuts: PROPERTIES,
  },
  {
    title: 'shortcuts.section.board',
    on: /^\/projects\/[^/?#]+\/issues.*[?&]view=board/,
    shortcuts: [
      key('shortcuts.moveFocus', '← ↑ ↓ →'),
      key('shortcuts.moveIssue', 'Shift ←', 'Shift →'),
      key('shortcuts.status', 'S'),
      key('shortcuts.undoMove', 'Ctrl Z', '⌘ Z'),
    ],
  },
  {
    title: 'shortcuts.section.issue',
    on: /^\/issues\/[^/?#]+/,
    shortcuts: [
      key('shortcuts.editTitle', 'E', 'F2'),
      ...PROPERTIES,
      key('shortcuts.relate', 'R'),
      key('shortcuts.blockedBy', 'M B'),
      key('shortcuts.blocks', 'M X'),
      key('shortcuts.related', 'M R'),
      key('shortcuts.duplicate', 'M M'),
      key('shortcuts.linkDocument', 'L'),
    ],
  },
  {
    title: 'shortcuts.section.documents',
    on: /^\/documents/,
    shortcuts: [
      key('documents.new', 'C'),
      key('shortcuts.editTitle', 'E', 'F2'),
      key('shortcuts.linkIssue', 'L'),
    ],
  },
  {
    title: 'shortcuts.section.spaces',
    on: /^\/(projects|departments)(?!\/[^/?#]+\/issues)/,
    shortcuts: [
      key('shortcuts.createSpace', 'C'),
      key('shortcuts.editName', 'E', 'F2'),
    ],
  },
  {
    title: 'shortcuts.section.editor',
    shortcuts: [
      key('shortcuts.save', 'Ctrl Enter', '⌘ Enter'),
      key('shortcuts.bold', 'Ctrl B', '⌘ B'),
      key('shortcuts.italic', 'Ctrl I', '⌘ I'),
      key('shortcuts.code', 'Ctrl E', '⌘ E'),
      key('shortcuts.strike', 'Ctrl Shift X', '⌘ Shift X'),
      key('shortcuts.link', 'Ctrl K', '⌘ K'),
      key('shortcuts.bullets', 'Ctrl Shift 8', '⌘ Shift 8'),
      key('shortcuts.numbers', 'Ctrl Shift 9', '⌘ Shift 9'),
      key('shortcuts.checklist', 'Ctrl Shift 7', '⌘ Shift 7'),
      key('shortcuts.codeBlock', 'Ctrl Shift \\', '⌘ Shift \\'),
      key('shortcuts.formatBar', 'Alt F10'),
      key('shortcuts.insert', '/'),
    ],
  },
];

/** The sections of the page at `url` first, then those of every page and of other pages. */
export function sectionsFor(url: string): readonly ShortcutSection[] {
  const here = SHORTCUTS.filter((s) => s.on?.test(url));
  return [...here, ...SHORTCUTS.filter((s) => !here.includes(s))];
}
