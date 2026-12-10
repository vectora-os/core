// SPDX-License-Identifier: AGPL-3.0-only
import type { PlainKey } from '@vectora-os/i18n';

/** A top-level section of the workspace: one sidebar entry, one lazy route, one palette command. */
export interface NavItem {
  readonly path: string;
  readonly labelKey: PlainKey;
  /** Taiga UI icon name (`@tui.<lucide name>`). */
  readonly icon: string;
}

/** A titled group of sections in the sidebar. A group without a title sits apart at the bottom. */
export interface NavGroup {
  readonly id: string;
  readonly titleKey: PlainKey | null;
  readonly items: readonly NavItem[];
}

/** The MVP modules (spec §4), grouped as the sidebar shows them. Settings stays last. */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'work',
    titleKey: 'nav.work',
    items: [
      { path: 'projects', labelKey: 'nav.projects', icon: '@tui.folder' },
      { path: 'issues', labelKey: 'nav.issues', icon: '@tui.list-todo' },
      {
        path: 'departments',
        labelKey: 'nav.departments',
        icon: '@tui.building-2',
      },
    ],
  },
  {
    id: 'knowledge',
    titleKey: 'nav.knowledgeGroup',
    items: [
      { path: 'documents', labelKey: 'nav.documents', icon: '@tui.file-text' },
      { path: 'decisions', labelKey: 'nav.decisions', icon: '@tui.scale' },
      { path: 'knowledge', labelKey: 'nav.knowledge', icon: '@tui.book-open' },
    ],
  },
  {
    id: 'agents',
    titleKey: 'nav.agentsGroup',
    items: [
      { path: 'agents', labelKey: 'nav.agents', icon: '@tui.bot' },
      {
        path: 'approvals',
        labelKey: 'nav.approvals',
        icon: '@tui.shield-check',
      },
    ],
  },
  {
    id: 'settings',
    titleKey: null,
    items: [
      { path: 'settings', labelKey: 'nav.settings', icon: '@tui.settings' },
    ],
  },
];

/** Every section in sidebar order: routes and palette commands are built from it. */
export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap(
  (group) => group.items,
);

/**
 * The section a URL belongs to, by its first path segment. A project's issues
 * (`/projects/VX/issues`) belong to Issues, where the sidebar entry leads (VX-123).
 */
export function sectionOf(url: string): NavItem | undefined {
  const segments = url.split(/[?#]/)[0].split('/').filter(Boolean);
  const path =
    segments[0] === 'projects' && segments[2] === 'issues'
      ? 'issues'
      : segments[0];
  return NAV_ITEMS.find((item) => item.path === path);
}
