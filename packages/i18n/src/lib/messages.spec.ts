// SPDX-License-Identifier: AGPL-3.0-only
import { CATALOGS } from '../catalogs.js';
import { en } from '../catalogs/en.js';
import {
  acceptedLocale,
  LOCALES,
  matchLocale,
  terminalLocale,
} from './locales.js';
import {
  formatMessage,
  hasMessage,
  loadCatalog,
  type MessageKey,
  translator,
} from './messages.js';

const KEYS = Object.keys(en) as MessageKey[];
const texts = (message: unknown): string[] =>
  typeof message === 'string'
    ? [message]
    : Object.values(message as Record<string, string>);
const params = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe.each(LOCALES)('catalog %s', (locale) => {
  const catalog = CATALOGS[locale];

  it('has exactly the keys of the English catalog', () => {
    expect(Object.keys(catalog).sort()).toEqual([...KEYS].sort());
  });

  it('has no empty text and the parameters of the English text', () => {
    for (const key of KEYS) {
      const expected = params(texts(en[key]).at(-1) ?? '');
      for (const text of texts(catalog[key])) {
        expect(text.trim(), key).not.toBe('');
        expect(params(text), key).toEqual(expected);
      }
    }
  });

  it('has a text for every plural category of the language', () => {
    const categories = new Intl.PluralRules(locale).resolvedOptions()
      .pluralCategories;
    for (const key of KEYS) {
      const message: unknown = catalog[key];
      if (typeof message === 'string') continue;
      expect(Object.keys(message as object).sort(), key).toEqual(
        [...categories].sort(),
      );
    }
  });

  it('is the one loaded on demand', async () => {
    expect(await loadCatalog(locale)).toBe(catalog);
  });
});

describe('formatMessage', () => {
  const t = (locale: (typeof LOCALES)[number]) =>
    translator(locale, CATALOGS[locale]);

  it('puts parameters in place', () => {
    expect(t('en')('issues.created', { key: 'VX-1' })).toBe('VX-1 created');
    expect(t('uk')('issues.created', { key: 'VX-1' })).toBe('Створено VX-1');
  });

  it('chooses the plural form of the language', () => {
    const ru = t('ru');
    expect(
      [1, 2, 5, 11, 21].map((count) => ru('issues.copied', { count })),
    ).toEqual([
      'Скопирован 1 ключ',
      'Скопировано 2 ключа',
      'Скопировано 5 ключей',
      'Скопировано 11 ключей',
      'Скопирован 21 ключ',
    ]);
    expect(t('en')('issues.copied', { count: 1 })).toBe('Copied 1 key');
  });

  it('inserts values as they are, once, and ignores inherited names', () => {
    expect(t('en')('issues.created', { key: '{key} $& <b>' })).toBe(
      '{key} $& <b> created',
    );
    expect(formatMessage('en', en, 'issues.created', {})).toBe('{key} created');
  });

  it('knows its keys, not inherited ones', () => {
    expect(hasMessage('error.VERSION_CONFLICT')).toBe(true);
    for (const key of ['error.NOPE', 'toString', '__proto__']) {
      expect(hasMessage(key)).toBe(false);
    }
  });
});

describe('locales', () => {
  it('matches by primary subtag, English otherwise', () => {
    expect(matchLocale(['de-DE', 'uk-UA', 'ru'])).toBe('uk');
    expect(matchLocale(['RU'])).toBe('ru');
    expect(matchLocale(['de', ''])).toBe('en');
  });
  it('reads the language of a terminal', () => {
    expect(terminalLocale({ LANG: 'uk_UA.UTF-8' })).toBe('uk');
    expect(terminalLocale({ LC_ALL: 'ru_RU', LANG: 'uk_UA' })).toBe('ru');
    expect(terminalLocale({ LC_ALL: '', LANG: 'ru' })).toBe('ru');
    expect(terminalLocale({ LANG: 'C.UTF-8' })).toBe('en');
    expect(terminalLocale({})).toBe('en');
  });

  it('reads Accept-Language with its weights', () => {
    expect(acceptedLocale('en;q=0.5, ru;q=0.9, uk;q=0.1')).toBe('ru');
    expect(acceptedLocale('uk')).toBe('uk');
    expect(acceptedLocale('uk;q=0, ru;q=x')).toBe('en');
    for (const header of [undefined, null, '', '*', ';;;,,']) {
      expect(acceptedLocale(header)).toBe('en');
    }
  });
});
