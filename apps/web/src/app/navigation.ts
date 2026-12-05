// SPDX-License-Identifier: AGPL-3.0-only

/** A top-level section of the workspace: one sidebar entry, one lazy route, one palette command. */
export interface NavItem {
  readonly path: string;
  readonly label: string;
  /** Taiga UI icon name (`@tui.<lucide name>`). */
  readonly icon: string;
}

/** A titled group of sections in the sidebar. A group without a title sits apart at the bottom. */
export interface NavGroup {
  readonly id: string;
  readonly title: string | null;
  readonly items: readonly NavItem[];
}

/** The MVP modules (spec §4), grouped as the sidebar shows them. Settings stays last. */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'work',
    title: 'Work',
    items: [
      { path: 'projects', label: 'Projects', icon: '@tui.folder' },
      { path: 'issues', label: 'Issues', icon: '@tui.list-todo' },
    ],
  },
  {
    id: 'knowledge',
    title: 'Knowledge',
    items: [
      { path: 'documents', label: 'Documents', icon: '@tui.file-text' },
      { path: 'decisions', label: 'Decisions', icon: '@tui.scale' },
      { path: 'knowledge', label: 'Knowledge', icon: '@tui.book-open' },
    ],
  },
  {
    id: 'agents',
    title: 'Agents',
    items: [
      { path: 'agents', label: 'Agents', icon: '@tui.bot' },
      { path: 'approvals', label: 'Approvals', icon: '@tui.shield-check' },
    ],
  },
  {
    id: 'settings',
    title: null,
    items: [{ path: 'settings', label: 'Settings', icon: '@tui.settings' }],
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
