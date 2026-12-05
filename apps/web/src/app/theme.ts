// SPDX-License-Identifier: AGPL-3.0-only
import {
  DEFAULT_THEME_FAMILY,
  THEME_FAMILIES,
  type ThemeFamily,
} from '@vectora-os/ui';

/** localStorage key of the chosen theme family; the light/dark choice is Taiga's `tuiDark`. */
export const THEME_FAMILY_KEY = 'vecThemeFamily';

/** The stored family, or the default when nothing valid is stored or storage is unavailable. */
export function storedThemeFamily(
  view: Pick<Window, 'localStorage'> | null | undefined,
): ThemeFamily {
  let value: string | null = null;
  try {
    // Reading `localStorage` itself throws when the browser blocks storage.
    value = view?.localStorage.getItem(THEME_FAMILY_KEY) ?? null;
  } catch {
    // The default theme is fine then.
  }
  return (THEME_FAMILIES as readonly string[]).includes(value ?? '')
    ? (value as ThemeFamily)
    : DEFAULT_THEME_FAMILY;
}
