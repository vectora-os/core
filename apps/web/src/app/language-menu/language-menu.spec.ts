// SPDX-License-Identifier: AGPL-3.0-only
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TuiRoot, provideTaiga } from '@taiga-ui/core';
import { LanguageMenu } from './language-menu';

@Component({
  imports: [LanguageMenu, TuiRoot],
  template: `<tui-root><vec-language-menu /></tui-root>`,
})
class Host {}

describe('LanguageMenu', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('opens a list of languages, each in its own words, and switches to the chosen one', async () => {
    TestBed.configureTestingModule({ providers: [provideTaiga()] });
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const button = root.querySelector<HTMLButtonElement>('button');
    expect(button?.getAttribute('aria-label')).toBe('Language');
    const options = () => [
      ...root.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ];
    expect(options()).toEqual([]);

    button?.click();
    await fixture.whenStable();
    expect(
      options().map((o) => [
        o.lang,
        o.textContent?.trim(),
        o.getAttribute('aria-checked'),
      ]),
    ).toEqual([
      ['en', 'English', 'true'],
      ['uk', 'Українська', 'false'],
      ['ru', 'Русский', 'false'],
    ]);

    options()[2]?.click();
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(button?.getAttribute('aria-label')).toBe('Язык');
    });
    expect(document.documentElement.lang).toBe('ru');
    expect(document.activeElement).toBe(button);
  });
});
