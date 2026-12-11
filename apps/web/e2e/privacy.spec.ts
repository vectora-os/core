// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test';
import { pickTheme } from './theme';

// The browser talks only to the instance (VX-74): no fonts, scripts or styles from third-party hosts,
// so nothing about the team leaks to them and air-gapped installs work the same.
test('the shell loads nothing from outside the instance', async ({
  page,
  baseURL,
}) => {
  const instance = new URL(baseURL ?? 'http://localhost:8080').origin;
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/^(https?|wss?):$/.test(url.protocol) && url.origin !== instance) {
      foreign.push(request.url());
    }
  });

  // Watched on the network, not in the page's resource timing: Chromium sometimes leaves images a
  // stylesheet loads out of it, though they did load.
  const mark = page.waitForResponse((response) =>
    response.url().endsWith('/assets/brand/vectora-mark.svg'),
  );
  await page.goto('/');
  await expect(page.locator('tui-root')).toBeAttached();
  await pickTheme(page, { mode: 'Dark' });
  // Fonts are requested when text renders and images when they enter the page: wait for both.
  await page.evaluate(() => document.fonts.ready);
  // The sidebar mark (a CSS mask) loads too; wait until it has.
  expect((await mark).ok()).toBe(true);

  expect(foreign).toEqual([]);
});

test('text uses the system font stack, not a web font', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Projects' }),
  ).toBeVisible();

  const { family, webFonts } = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      family: getComputedStyle(
        document.querySelector('tui-root') ?? document.body,
      ).fontFamily,
      webFonts: [...document.fonts].map((font) => font.family),
    };
  });
  expect(family).toMatch(/^system-ui\b/);
  expect(family).not.toMatch(/manrope/i);
  expect(webFonts.filter((name) => /manrope/i.test(name))).toEqual([]);
});
