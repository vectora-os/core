// SPDX-License-Identifier: AGPL-3.0-only
import { TestBed } from '@angular/core/testing';
import { provideTaiga } from '@taiga-ui/core';
import { LanguageMenu } from './language-menu';

describe('LanguageMenu', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('names each language in itself and switches to the chosen one', async () => {
    TestBed.configureTestingModule({ providers: [provideTaiga()] });
    const fixture = TestBed.createComponent(LanguageMenu);
    await fixture.whenStable();
    const host: HTMLElement = fixture.nativeElement;
    const labels = [...host.querySelectorAll<HTMLElement>('label')];
    expect(labels.map((l) => [l.lang, l.textContent?.trim()])).toEqual([
      ['en', 'English'],
      ['uk', 'Українська'],
      ['ru', 'Русский'],
    ]);

    labels[2]?.querySelector('input')?.click();
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(host.querySelector('button')?.getAttribute('aria-label')).toBe(
        'Язык',
      );
    });
    expect(document.documentElement.lang).toBe('ru');
    expect(labels.map((l) => l.querySelector('input')?.checked)).toEqual([
      false,
      false,
      true,
    ]);
  });
});
