// SPDX-License-Identifier: AGPL-3.0-only

/** Theme families, each with a light and a dark mode; their colours live in `styles/tokens.css`. */
export const THEME_FAMILIES = ['aqua', 'luminous', 'meadow', 'orchid'] as const;

export type ThemeFamily = (typeof THEME_FAMILIES)[number];

/** The family used until the user picks one. */
export const DEFAULT_THEME_FAMILY: ThemeFamily = 'aqua';

/** The value of `data-theme` on <html>, for example `aqua-dark`. */
export function themeName(family: ThemeFamily, dark: boolean): string {
  return `${family}-${dark ? 'dark' : 'light'}`;
}
