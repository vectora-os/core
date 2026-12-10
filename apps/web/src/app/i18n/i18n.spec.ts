// SPDX-License-Identifier: AGPL-3.0-only
import { TestBed } from '@angular/core/testing';
import { I18n, LOCALE_KEY } from './i18n';

describe('I18n', () => {
  let i18n: I18n;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'en';
    i18n = TestBed.inject(I18n);
  });

  afterEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'en';
    vi.restoreAllMocks();
  });

  it('is English until a language is chosen', () => {
    expect(i18n.t('common.save')).toBe('Save');
  });

  it('switches texts, lang and relative times, and remembers the choice', async () => {
    await i18n.setLocale('uk');
    expect(i18n.locale()).toBe('uk');
    expect(i18n.t('common.save')).toBe('Зберегти');
    expect(i18n.t('issues.copied', { count: 3 })).toBe('Скопійовано 3 ключі');
    expect(document.documentElement.lang).toBe('uk');
    expect(localStorage.getItem(LOCALE_KEY)).toBe('uk');
    const yesterday = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
    expect(i18n.ago(yesterday)).toBe('учора');
    expect(i18n.ago(new Date().toISOString())).toBe('щойно');
  });

  it('starts in the stored language, else in the first one of the browser we have', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de', 'ru-RU']);
    await i18n.init();
    expect(i18n.locale()).toBe('ru');
    localStorage.setItem(LOCALE_KEY, 'uk');
    await i18n.init();
    expect(i18n.locale()).toBe('uk');
    localStorage.setItem(LOCALE_KEY, 'xx');
    await i18n.init();
    expect(i18n.locale()).toBe('ru');
  });

  it('keeps the last choice when two come at once', async () => {
    await Promise.all([i18n.setLocale('uk'), i18n.setLocale('en')]);
    expect(i18n.locale()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });
});
