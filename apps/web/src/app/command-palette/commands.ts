// SPDX-License-Identifier: AGPL-3.0-only

/** One entry of the command palette. Modules add theirs here as they ship. */
export interface PaletteCommand {
  readonly id: string;
  readonly label: string;
  /** Taiga UI icon name (`@tui.<lucide name>`). */
  readonly icon: string;
  /** The page's own shortcut for the same action, shown next to the label (`C`). */
  readonly shortcut?: string;
  /** The key of the issue or document it opens, before the label. */
  readonly key?: string;
  readonly run: () => void;
}

/** Entries under one heading; the commands themselves have none. */
export interface PaletteSection {
  readonly title: string;
  readonly entries: readonly PaletteCommand[];
}

/**
 * Commands whose label contains every word of the query, case-insensitively, in their original order.
 * An empty query keeps all commands.
 */
export function filterCommands(
  commands: readonly PaletteCommand[],
  query: string,
): readonly PaletteCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);

  return commands.filter((command) => {
    const label = command.label.toLowerCase();
    return words.every((word) => label.includes(word));
  });
}
