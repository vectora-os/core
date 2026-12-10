// SPDX-License-Identifier: AGPL-3.0-only
import { en } from './catalogs/en.js';
import { ru } from './catalogs/ru.js';
import { uk } from './catalogs/uk.js';
import type { Locale } from './lib/locales.js';
import type { Catalog } from './lib/messages.js';

/** Every catalog at once, for the server. The web app loads one at a time (`loadCatalog`). */
export const CATALOGS: Readonly<Record<Locale, Catalog>> = { en, uk, ru };
