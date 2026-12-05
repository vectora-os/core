// SPDX-License-Identifier: AGPL-3.0-only
import { TestBed } from '@angular/core/testing';
import { provideTaiga } from '@taiga-ui/core';
import {
  THEME_FAMILY_KEY,
  ThemeService,
  storedThemeFamily,
  storedThemeMode,
} from './theme';

const view = (values: Record<string, string>) =>
  ({
    localStorage: { getItem: (key: string) => values[key] ?? null },
  }) as unknown as Window;

const blocked = {
  get localStorage(): Storage {
    throw new DOMException('blocked', 'SecurityError');
  },
};

describe('stored theme', () => {
  it('reads a stored family, falling back to the default', () => {
    expect(storedThemeFamily(view({ [THEME_FAMILY_KEY]: 'meadow' }))).toBe(
      'meadow',
    );
    expect(storedThemeFamily(view({}))).toBe('aqua');
    expect(storedThemeFamily(view({ [THEME_FAMILY_KEY]: '<script>' }))).toBe(
      'aqua',
    );
    expect(storedThemeFamily(null)).toBe('aqua');
    expect(storedThemeFamily(blocked)).toBe('aqua');
  });

  it('reads the mode: a pinned choice, or the system', () => {
    expect(storedThemeMode(view({ tuiDark: 'true' }))).toBe('dark');
    expect(storedThemeMode(view({ tuiDark: 'false' }))).toBe('light');
    expect(storedThemeMode(view({}))).toBe('system');
    expect(storedThemeMode(blocked)).toBe('system');
  });
});

describe('ThemeService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideTaiga()] });
  });

  const html = () => document.documentElement.dataset['theme'];

  it('writes the family and mode to <html> and keeps them', () => {
    const theme = TestBed.inject(ThemeService);
    theme.setMode('light');
    TestBed.tick();
    expect(html()).toBe('aqua-light');

    theme.setFamily('orchid');
    theme.setMode('dark');
    TestBed.tick();
    expect(html()).toBe('orchid-dark');
    expect(localStorage.getItem(THEME_FAMILY_KEY)).toBe('orchid');
    expect(localStorage.getItem('tuiDark')).toBe('true');
    expect(theme.mode()).toBe('dark');
  });

  it('forgets the pinned mode when following the system', () => {
    const theme = TestBed.inject(ThemeService);
    theme.setMode('dark');
    theme.setMode('system');
    expect(localStorage.getItem('tuiDark')).toBeNull();
    expect(theme.mode()).toBe('system');
  });

  it('toggles light and dark, pinning the result', () => {
    const theme = TestBed.inject(ThemeService);
    theme.setMode('light');
    theme.toggleDark();
    expect(theme.dark()).toBe(true);
    expect(theme.mode()).toBe('dark');
  });
});
