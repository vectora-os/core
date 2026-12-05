// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_THEME_FAMILY, THEME_FAMILIES, themeName } from './theme';

describe('themes', () => {
  it('names a theme by family and mode', () => {
    expect(themeName('aqua', false)).toBe('aqua-light');
    expect(themeName('orchid', true)).toBe('orchid-dark');
  });

  it('defaults to one of its families', () => {
    expect(THEME_FAMILIES).toContain(DEFAULT_THEME_FAMILY);
  });
});
