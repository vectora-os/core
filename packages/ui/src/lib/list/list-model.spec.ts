// SPDX-License-Identifier: AGPL-3.0-only
import { keepPresent, pick, range, step } from './list-model';

const IDS = ['a', 'b', 'c', 'd'];

describe('list model', () => {
  it('steps through rows and stops at the ends', () => {
    expect(step(IDS, null, 1)).toBe('a');
    expect(step(IDS, 'a', 1)).toBe('b');
    expect(step(IDS, 'a', -1)).toBe('a');
    expect(step(IDS, 'd', 1)).toBe('d');
    expect(step(IDS, 'b', Infinity)).toBe('d');
    expect(step(IDS, 'c', -Infinity)).toBe('a');
    expect(step(IDS, 'gone', 1)).toBe('a');
    expect(step([], null, 1)).toBeNull();
  });

  it('returns a range in list order either way', () => {
    expect(range(IDS, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(range(IDS, 'd', 'b')).toEqual(['b', 'c', 'd']);
    expect(range(IDS, 'gone', 'c')).toEqual(['c']);
  });

  it('toggles a row alone and extends from the anchor', () => {
    expect([...pick(IDS, new Set(), 'b', null, false)]).toEqual(['b']);
    expect([...pick(IDS, new Set(['b']), 'b', 'b', false)]).toEqual([]);
    expect([...pick(IDS, new Set(['a']), 'c', 'a', true)].sort()).toEqual([
      'a',
      'b',
      'c',
    ]);
    // Without an anchor, extending is a plain toggle.
    expect([...pick(IDS, new Set(), 'c', null, true)]).toEqual(['c']);
  });

  it('forgets rows that left the list', () => {
    expect([...keepPresent(['a', 'c'], new Set(['a', 'b']))]).toEqual(['a']);
  });
});
