// SPDX-License-Identifier: AGPL-3.0-only
import { TestBed } from '@angular/core/testing';
import { provideTaiga } from '@taiga-ui/core';
import { I18n } from '../i18n/i18n';
import { LanguageSelect } from './language-select';

describe('LanguageSelect', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('shows the current language by its own name, under a label in that language', async () => {
    TestBed.configureTestingModule({ providers: [provideTaiga()] });
    const fixture = TestBed.createComponent(LanguageSelect);
    await fixture.whenStable();
    const input: HTMLInputElement =
      fixture.nativeElement.querySelector('input');
    expect(input.value).toBe('English');
    expect(input.getAttribute('aria-label')).toBe('Language');

    await TestBed.inject(I18n).setLocale('uk');
    await fixture.whenStable();
    expect(input.value).toBe('Українська');
    expect(input.getAttribute('aria-label')).toBe('Мова');
  });
});
