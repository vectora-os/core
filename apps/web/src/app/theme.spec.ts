// SPDX-License-Identifier: AGPL-3.0-only
import { THEME_FAMILY_KEY, storedThemeFamily } from './theme';

const view = (value: string | null) =>
  ({
    localStorage: {
      getItem: (key: string) => (key === THEME_FAMILY_KEY ? value : null),
    },
  }) as unknown as Window;

describe('storedThemeFamily', () => {
  it('returns a stored family', () => {
    expect(storedThemeFamily(view('meadow'))).toBe('meadow');
  });

  it('falls back to the default for nothing, junk or a blocked storage', () => {
    expect(storedThemeFamily(view(null))).toBe('aqua');
    expect(storedThemeFamily(view('<script>'))).toBe('aqua');
    expect(storedThemeFamily(null)).toBe('aqua');
    const blocked = {
      get localStorage(): Storage {
        throw new DOMException('blocked', 'SecurityError');
      },
    };
    expect(storedThemeFamily(blocked)).toBe('aqua');
  });
});
