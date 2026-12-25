// SPDX-License-Identifier: AGPL-3.0-only
import { isShortcutsKey, isSidebarKey } from '../command-palette/shortcut';
import { SHORTCUTS, sectionsFor } from './shortcuts';

describe('the shortcut registry', () => {
  const titles = (url: string) =>
    sectionsFor(url).map((s) => s.title.replace('shortcuts.section.', ''));

  it.each([
    ['/issues', ['lists', 'issues', 'anywhere']],
    ['/projects/VX/issues?status=a', ['lists', 'issues', 'projectIssues']],
    ['/projects/VX/issues?view=board', ['issues', 'board', 'anywhere']],
    ['/issues/VX-12', ['issue', 'anywhere', 'lists']],
    ['/documents/VX-D3', ['documents', 'anywhere', 'lists']],
    ['/projects/VX', ['spaces', 'anywhere', 'lists']],
    ['/settings', ['anywhere', 'lists', 'issues']],
  ])('puts the shortcuts of %s first', (url, first) => {
    expect(titles(url).slice(0, 3)).toEqual(first);
    expect(titles(url)).toHaveLength(SHORTCUTS.length);
  });

  it('gives a key one meaning in a section', () => {
    for (const { title, shortcuts } of SHORTCUTS) {
      const keys = shortcuts.flatMap((s) => s.keys);
      expect(new Set(keys).size, title).toBe(keys.length);
    }
  });
});

describe('the keys of the shell', () => {
  const press = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

  it('knows ? and [ by the physical key', () => {
    // A Cyrillic layout has other characters on both keys.
    expect(
      isShortcutsKey(press({ code: 'Slash', key: ',', shiftKey: true })),
    ).toBe(true);
    expect(isSidebarKey(press({ code: 'BracketLeft', key: 'х' }))).toBe(true);
    // German: ? is on another key.
    expect(
      isShortcutsKey(press({ code: 'Minus', key: '?', shiftKey: true })),
    ).toBe(true);
  });

  it('leaves combinations to the browser', () => {
    expect(isShortcutsKey(press({ code: 'Slash', key: '/' }))).toBe(false);
    for (const mod of ['ctrlKey', 'metaKey', 'altKey', 'repeat']) {
      expect(isSidebarKey(press({ code: 'BracketLeft', [mod]: true }))).toBe(
        false,
      );
      expect(
        isShortcutsKey(press({ code: 'Slash', shiftKey: true, [mod]: true })),
      ).toBe(false);
    }
  });
});
