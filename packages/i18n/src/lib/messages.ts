// SPDX-License-Identifier: AGPL-3.0-only
import { en } from '../catalogs/en.js';
import type { Locale } from './locales.js';

/** A message that depends on `{count}`: one text per plural category of the language. */
export type PluralMessage = Readonly<
  Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }
>;

type English = typeof en;
export type MessageKey = keyof English;

/** A language's messages: every key of the English catalog, plural where English is plural. */
export type Catalog = {
  readonly [K in MessageKey]: English[K] extends string
    ? string
    : PluralMessage;
};

type Names<S> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Names<Rest>
  : never;
type ParamNames<K extends MessageKey> = English[K] extends string
  ? Names<English[K]>
  : English[K] extends { other: infer Other }
    ? 'count' | Names<Other>
    : never;

export type ParamValue = string | number;
export type Params = Readonly<Record<string, ParamValue>>;

/** Keys of messages without parameters, for tables of labels (`Record<IssuePriority, PlainKey>`). */
export type PlainKey = {
  [K in MessageKey]: [ParamNames<K>] extends [never] ? K : never;
}[MessageKey];

/** The parameters a message needs, if any: a misspelt or missing one does not compile. */
export type MessageArgs<K extends MessageKey> = [ParamNames<K>] extends [never]
  ? []
  : [params: Readonly<Record<ParamNames<K>, ParamValue>>];

export type Translate = <K extends MessageKey>(
  key: K,
  ...args: MessageArgs<K>
) => string;

const rules = new Map<Locale, Intl.PluralRules>();

function pluralCategory(locale: Locale, count: number): Intl.LDMLPluralRule {
  let rule = rules.get(locale);
  if (!rule) {
    rule = new Intl.PluralRules(locale);
    rules.set(locale, rule);
  }
  return rule.select(count);
}

export function hasMessage(key: string): key is MessageKey {
  return Object.hasOwn(en, key);
}

/**
 * The text of a message with its parameters in place. Parameters are inserted as they are, once: a
 * `{name}` inside a value stays text. The result is plain text, never HTML.
 */
export function formatMessage(
  locale: Locale,
  catalog: Catalog,
  key: MessageKey,
  params: Params = {},
): string {
  const message: string | PluralMessage = catalog[key];
  const template =
    typeof message === 'string'
      ? message
      : (message[pluralCategory(locale, Number(params['count']))] ??
        message.other);
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder,
  );
}

/** A typed `t('key', { … })` for one language. */
export function translator(locale: Locale, catalog: Catalog): Translate {
  return (key, ...args) =>
    formatMessage(locale, catalog, key, args[0] as Params | undefined);
}

/** One language's catalog, loaded on demand so the browser downloads only the one it shows. */
export async function loadCatalog(locale: Locale): Promise<Catalog> {
  switch (locale) {
    case 'uk':
      return (await import('../catalogs/uk.js')).uk;
    case 'ru':
      return (await import('../catalogs/ru.js')).ru;
    default:
      return en;
  }
}
