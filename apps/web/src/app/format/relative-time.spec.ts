// SPDX-License-Identifier: AGPL-3.0-only
import { relativeTime } from './relative-time';

const NOW = new Date('2026-12-05T12:00:00Z');

describe('relativeTime', () => {
  it('uses the largest whole unit', () => {
    expect(relativeTime('2026-12-05T11:59:30Z', NOW)).toBe('just now');
    expect(relativeTime('2026-12-05T11:55:00Z', NOW)).toBe('5 minutes ago');
    expect(relativeTime('2026-12-05T09:00:00Z', NOW)).toBe('3 hours ago');
    expect(relativeTime('2026-12-04T12:00:00Z', NOW)).toBe('yesterday');
    expect(relativeTime('2026-11-20T12:00:00Z', NOW)).toBe('2 weeks ago');
  });

  it('returns nothing for an invalid date', () => {
    expect(relativeTime('not a date', NOW)).toBe('');
  });
});
