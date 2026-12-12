// SPDX-License-Identifier: AGPL-3.0-only
import { PROJECT_KEY_PATTERN } from '@vectora-os/contracts';

/** Cyrillic letters as Latin ones, for keys of names written in Ukrainian or Russian. */
const LATIN: Record<string, string> = {
  а: 'A',
  б: 'B',
  в: 'V',
  г: 'H',
  ґ: 'G',
  д: 'D',
  е: 'E',
  є: 'YE',
  ё: 'YO',
  ж: 'ZH',
  з: 'Z',
  и: 'Y',
  і: 'I',
  ї: 'YI',
  й: 'Y',
  к: 'K',
  л: 'L',
  м: 'M',
  н: 'N',
  о: 'O',
  п: 'P',
  р: 'R',
  с: 'S',
  т: 'T',
  у: 'U',
  ф: 'F',
  х: 'KH',
  ц: 'TS',
  ч: 'CH',
  ш: 'SH',
  щ: 'SHCH',
  ъ: '',
  ы: 'Y',
  ь: '',
  э: 'E',
  ю: 'YU',
  я: 'YA',
};

const MAX = 10;

/**
 * A key suggested for a project or department name, as in Linear: the first letters of its words
 * ("Messenger beta" → `MB`), or the start of a single word ("Vectora" → `VEC`). Letters and digits
 * only, starting with a letter; `''` when the name gives none.
 */
export function keyFromName(name: string): string {
  const latin = [...name.toLowerCase()]
    .map((c) => LATIN[c] ?? c)
    .join('')
    .toUpperCase();
  const words = latin
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    // A key starts with a letter: leading digits of the first word go.
    .map((w, i) => (i === 0 ? w.replace(/^[0-9]+/, '') : w))
    .filter(Boolean);
  if (words.length === 0) return '';
  const [first] = words as [string, ...string[]];
  const key =
    words.length === 1
      ? first.slice(0, 3)
      : words
          .slice(0, 4)
          .map((w) => w[0])
          .join('');
  const result = key.slice(0, MAX);
  // A key has two characters at least: "Q" alone suggests nothing.
  return PROJECT_KEY_PATTERN.test(result) ? result : '';
}

/** The next keys to try when `key` is taken: `MB2`, `MB3`, … `MB9`, within the length allowed. */
export function nextKeys(key: string): string[] {
  return Array.from(
    { length: 8 },
    (_, i) => `${key.slice(0, MAX - 1)}${i + 2}`,
  );
}
