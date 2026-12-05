// SPDX-License-Identifier: AGPL-3.0-only
import { TestBed } from '@angular/core/testing';
import { provideTaiga } from '@taiga-ui/core';
import { ThemeService } from '../theme';
import { ThemeMenu } from './theme-menu';

describe('ThemeMenu', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideTaiga()] });
  });

  async function render() {
    const fixture = TestBed.createComponent(ThemeMenu);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('opens a labelled popover from a labelled button', async () => {
    const { root } = await render();
    const button = root.querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('Theme');
    expect(button?.getAttribute('popovertarget')).toBe('theme-menu');
    const menu = root.querySelector('#theme-menu');
    expect(menu?.hasAttribute('popover')).toBe(true);
    expect(menu?.getAttribute('role')).toBe('dialog');
  });

  it('offers every family and mode as radio groups, the current ones checked', async () => {
    const { root } = await render();
    const legends = [...root.querySelectorAll('legend')].map((l) =>
      l.textContent?.trim(),
    );
    expect(legends).toEqual(['Colours', 'Mode']);
    const family = [
      ...root.querySelectorAll<HTMLInputElement>('input[name="theme-family"]'),
    ];
    expect(family.map((i) => i.closest('label')?.textContent?.trim())).toEqual([
      'Aqua',
      'Luminous',
      'Meadow',
      'Orchid',
    ]);
    expect(family.find((i) => i.checked)?.value).toBe('aqua');
    expect(
      root.querySelector<HTMLInputElement>('input[name="theme-mode"]:checked')
        ?.value,
    ).toBe('system');
  });

  it('applies a picked family and mode', async () => {
    const { fixture, root } = await render();
    const theme = TestBed.inject(ThemeService);
    root.querySelector<HTMLInputElement>('input[value="meadow"]')?.click();
    root.querySelector<HTMLInputElement>('input[value="dark"]')?.click();
    await fixture.whenStable();
    expect(theme.family()).toBe('meadow');
    expect(theme.mode()).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBe('meadow-dark');
  });

  it('paints each swatch with its own family', async () => {
    const { root } = await render();
    TestBed.inject(ThemeService).setMode('light');
    await TestBed.createComponent(ThemeMenu).whenStable();
    const swatch = root.querySelector('input[value="luminous"] ~ .swatch');
    expect(swatch?.getAttribute('data-theme')).toMatch(/^luminous-/);
  });
});
