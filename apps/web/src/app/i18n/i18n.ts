// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  type Catalog,
  DEFAULT_LOCALE,
  type Locale,
  type Params,
  type Translate,
  en,
  formatMessage,
  isLocale,
  loadCatalog,
  matchLocale,
} from '@vectora-os/i18n';
import { relativeTime } from '../format/relative-time';

/** localStorage key of the chosen language; absent means "follow the browser". */
export const LOCALE_KEY = 'vecLocale';

/**
 * The language of the interface (VX-151): the one chosen here, or the browser's, or English. `t()`
 * reads a signal, so a template or a computed that calls it follows a change of language at once.
 */
@Injectable({ providedIn: 'root' })
export class I18n {
  private readonly document = inject(DOCUMENT);
  private readonly view = this.document.defaultView;
  private readonly state = signal<{ locale: Locale; catalog: Catalog }>({
    locale: DEFAULT_LOCALE,
    catalog: en,
  });
  private wanted: Locale = DEFAULT_LOCALE;

  readonly locale = computed(() => this.state().locale);

  /** The text of a message; bound, so components expose it to their templates as `t`. */
  readonly t: Translate = (key, ...args) => {
    const { locale, catalog } = this.state();
    return formatMessage(locale, catalog, key, args[0] as Params | undefined);
  };

  /** "3 hours ago", "yesterday", "just now". */
  readonly ago = (iso: string): string =>
    relativeTime(iso, new Date(), this.locale(), this.t('time.justNow'));

  /** Before the first render (`provideAppInitializer`), so the app never shows another language. */
  init(): Promise<void> {
    return this.use(
      this.stored() ?? matchLocale(this.view?.navigator.languages ?? []),
    );
  }

  async setLocale(locale: Locale): Promise<void> {
    try {
      this.view?.localStorage.setItem(LOCALE_KEY, locale);
    } catch {
      // Not kept across reloads when storage is blocked; still applied now.
    }
    await this.use(locale);
  }

  private stored(): Locale | null {
    try {
      const value = this.view?.localStorage.getItem(LOCALE_KEY);
      return isLocale(value) ? value : null;
    } catch {
      return null;
    }
  }

  private async use(locale: Locale): Promise<void> {
    this.wanted = locale;
    try {
      const catalog = await loadCatalog(locale);
      // A later choice wins, whichever loads first.
      if (this.wanted !== locale) return;
      this.state.set({ locale, catalog });
      this.document.documentElement.lang = locale;
    } catch {
      // The language could not be loaded: the current one stays.
    }
  }
}
