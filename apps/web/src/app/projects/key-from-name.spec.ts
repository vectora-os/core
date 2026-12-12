// SPDX-License-Identifier: AGPL-3.0-only
import { keyFromName, nextKeys } from './key-from-name';

describe('keyFromName', () => {
  it('takes the first letters of the words, or the start of one word', () => {
    expect(keyFromName('Messenger beta')).toBe('MB');
    expect(keyFromName('Vectora')).toBe('VEC');
    expect(keyFromName('  core   platform team  ')).toBe('CPT');
    expect(keyFromName('One two three four five')).toBe('OTTF');
  });

  it('writes Ukrainian and Russian names in Latin letters', () => {
    expect(keyFromName('Мобільний застосунок')).toBe('MZ');
    expect(keyFromName('Платформа')).toBe('PLA');
    expect(keyFromName('Щоденник')).toBe('SHC');
  });

  it('starts with a letter, has two at least, and gives nothing for no letters', () => {
    expect(keyFromName('2026 roadmap')).toBe('ROA');
    expect(keyFromName('Q')).toBe('');
    expect(keyFromName('QA')).toBe('QA');
    expect(keyFromName('A b')).toBe('AB');
    expect(keyFromName('!!! ---')).toBe('');
    expect(keyFromName('')).toBe('');
  });

  it('offers numbered keys after a taken one, within ten characters', () => {
    expect(nextKeys('MB').slice(0, 3)).toEqual(['MB2', 'MB3', 'MB4']);
    expect(nextKeys('ABCDEFGHIJ')[0]).toBe('ABCDEFGHI2');
  });
});
