// SPDX-License-Identifier: AGPL-3.0-only

/** Languages of the interface (VX-151). English is the reference and the fallback. */
export const LOCALES = ['en', 'uk', 'ru'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Each language in its own words: what a language picker shows, whatever the current language. */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: 'English',
  uk: 'Українська',
  ru: 'Русский',
};

export function isLocale(value: unknown): value is Locale {
  return (LOCALES as readonly unknown[]).includes(value);
}

/** The first of the wanted language tags we have, by primary subtag (`uk-UA` → `uk`). */
export function matchLocale(tags: readonly string[]): Locale {
  for (const tag of tags) {
    const primary = tag.trim().toLowerCase().split('-')[0];
    if (isLocale(primary)) return primary;
  }
  return DEFAULT_LOCALE;
}

/** The best locale for an `Accept-Language` header, honouring `q` weights; `q=0` means "never". */
export function acceptedLocale(header: string | null | undefined): Locale {
  const wanted = (header ?? '')
    .slice(0, 1000) // longer than any browser sends
    .split(',')
    .map((part) => {
      const [tag = '', ...options] = part.split(';').map((s) => s.trim());
      const q = options.find((o) => o.startsWith('q='))?.slice(2);
      const weight = q === undefined ? 1 : Number(q);
      return { tag, weight: Number.isFinite(weight) ? weight : 0 };
    })
    .filter(({ tag, weight }) => tag !== '' && weight > 0)
    .sort((a, b) => b.weight - a.weight);
  return matchLocale(wanted.map(({ tag }) => tag));
}

/** The locale of a terminal, by the POSIX variables (`uk_UA.UTF-8`); the first one set wins. */
export function terminalLocale(
  env: Readonly<Record<string, string | undefined>>,
): Locale {
  const value = env['LC_ALL'] || env['LC_MESSAGES'] || env['LANG'] || '';
  return matchLocale([value.replace(/[_.@].*$/, '')]);
}
