// SPDX-License-Identifier: AGPL-3.0-only
import type { PlainKey } from '@vectora-os/i18n';
import { DOCUMENT } from '@angular/common';
import { Injectable, effect, inject, signal } from '@angular/core';
import { TUI_DARK_MODE } from '@taiga-ui/core';
import {
  DEFAULT_THEME_FAMILY,
  THEME_FAMILIES,
  type ThemeFamily,
  themeName,
} from '@vectora-os/ui';

/** localStorage key of the chosen theme family; the light/dark choice is Taiga's `tuiDark`. */
export const THEME_FAMILY_KEY = 'vecThemeFamily';
/** Taiga's key (`TUI_DARK_MODE_KEY` default): absent means "follow the system". */
const DARK_KEY = 'tuiDark';

/** Light, dark, or whatever the operating system prefers. */
export type ThemeMode = 'light' | 'dark' | 'system';

export const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system'];

/** Display names (message keys), also used by the palette. */
export const FAMILY_LABELS: Record<ThemeFamily, PlainKey> = {
  aqua: 'theme.family.aqua',
  luminous: 'theme.family.luminous',
  meadow: 'theme.family.meadow',
  orchid: 'theme.family.orchid',
};

export const MODE_LABELS: Record<ThemeMode, PlainKey> = {
  light: 'theme.mode.light',
  dark: 'theme.mode.dark',
  system: 'theme.mode.system',
};

type View = Pick<Window, 'localStorage'> | null | undefined;

function read(view: View, key: string): string | null {
  try {
    // Reading `localStorage` itself throws when the browser blocks storage.
    return view?.localStorage.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** The stored family, or the default when nothing valid is stored or storage is unavailable. */
export function storedThemeFamily(view: View): ThemeFamily {
  const value = read(view, THEME_FAMILY_KEY);
  return (THEME_FAMILIES as readonly string[]).includes(value ?? '')
    ? (value as ThemeFamily)
    : DEFAULT_THEME_FAMILY;
}

/** The stored mode: Taiga keeps `true`/`false` once the user picks; nothing means "system". */
export function storedThemeMode(view: View): ThemeMode {
  const value = read(view, DARK_KEY);
  return value === 'true' ? 'dark' : value === 'false' ? 'light' : 'system';
}

/**
 * The user's theme: a family and a mode, kept in localStorage and written to `data-theme` on <html>
 * (`public/theme-boot.js` does the same before the app loads, so the page never flashes another theme).
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly view = this.document.defaultView;
  /** Taiga's signal: the effective dark/light, following the system while no choice is stored. */
  readonly dark = inject(TUI_DARK_MODE);

  private readonly familyState = signal(storedThemeFamily(this.view));
  private readonly modeState = signal(storedThemeMode(this.view));
  readonly family = this.familyState.asReadonly();
  readonly mode = this.modeState.asReadonly();

  constructor() {
    effect(() => {
      this.document.documentElement.dataset['theme'] = themeName(
        this.familyState(),
        this.dark(),
      );
    });
  }

  setFamily(family: ThemeFamily): void {
    try {
      this.view?.localStorage.setItem(THEME_FAMILY_KEY, family);
    } catch {
      // Not kept across reloads when storage is blocked; still applied now.
    }
    this.familyState.set(family);
  }

  setMode(mode: ThemeMode): void {
    if (mode === 'system') {
      this.dark.reset();
    } else {
      this.dark.set(mode === 'dark');
    }
    this.modeState.set(mode);
  }

  /** Flips light and dark, pinning the result (the palette's quick toggle). */
  toggleDark(): void {
    this.setMode(this.dark() ? 'light' : 'dark');
  }
}
