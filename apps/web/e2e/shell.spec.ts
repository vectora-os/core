// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator } from '@playwright/test';
import { measureContrast, settle } from './a11y';
import { pickTheme } from './theme';

const SECTIONS = [
  'Projects',
  'Issues',
  'Departments',
  'Documents',
  'Decisions',
  'Knowledge',
  'Agents',
  'Approvals',
  'Settings',
];

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  // The shell renders once the session check (GET /api/auth/me) lets the route in.
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test('the root lands on Projects inside the shell', async ({ page }) => {
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page).toHaveTitle('Projects · Vectora OS');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Projects' }),
  ).toBeVisible();
});

test('the header shows the Vectora logo, linking home', async ({ page }) => {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Issues' })
    .click();
  const home = page.getByRole('link', { name: 'Vectora OS' });
  const logo = home.getByRole('img', { name: 'Vectora OS' });
  await expect(logo).toBeVisible();
  // The mask image exists (the build copies it from docs/assets).
  const mask = await logo.evaluate((el) => getComputedStyle(el).maskImage);
  const src = /url\("?([^")]+)"?\)/.exec(mask)?.[1] ?? '';
  expect(src).toContain('assets/brand/vectora-mark.svg');
  expect((await page.request.get(src)).status()).toBe(200);

  await home.click();
  await expect(page).toHaveURL(/\/projects$/);
});

test('the mark takes the sidebar colour of every theme', async ({ page }) => {
  const logo = page
    .getByRole('link', { name: 'Vectora OS' })
    .getByRole('img', { name: 'Vectora OS' });
  const colours = () =>
    logo.evaluate((el) => [
      getComputedStyle(el).backgroundColor,
      getComputedStyle(el.closest('aside') ?? el).color,
    ]);
  for (const choice of [
    { family: 'Meadow', mode: 'Light' },
    { family: 'Luminous', mode: 'Dark' },
  ] as const) {
    await pickTheme(page, choice);
    const [mark, sidebar] = await colours();
    expect(mark).toBe(sidebar);
  }
});

test('the sidebar reaches every module and marks the current one', async ({
  page,
}) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText(SECTIONS);

  await nav.getByRole('link', { name: 'Decisions' }).click();
  await expect(page).toHaveURL(/\/decisions$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Decisions' }),
  ).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Decisions' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(nav.getByRole('link', { name: 'Projects' })).not.toHaveAttribute(
    'aria-current',
  );
});

test('keyboard: skip link, then the sidebar in order', async ({ page }) => {
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();

  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();

  // Header controls come before the sidebar; Tab reaches the sections in their visual order.
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Projects' }).focus();
  await page.keyboard.press('Tab');
  await expect(nav.getByRole('link', { name: 'Issues' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/issues$/);
});

test('the theme picker sets colours and mode, kept across reloads', async ({
  page,
}) => {
  const html = page.locator('html');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'aqua-light');

  await pickTheme(page, { family: 'Meadow', mode: 'Dark' });
  await expect(html).toHaveAttribute('data-theme', 'meadow-dark');
  await expect(page.locator('body')).toHaveAttribute('tuiTheme', 'dark');

  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'meadow-dark');
  await page.getByRole('button', { name: 'Theme' }).click();
  const menu = page.getByRole('dialog', { name: 'Theme' });
  await expect(menu.getByRole('radio', { name: 'Meadow' })).toBeChecked();
  await expect(menu.getByRole('radio', { name: 'Dark' })).toBeChecked();
});

test('the theme picker works from the keyboard and gives focus back', async ({
  page,
}) => {
  const button = page.getByRole('button', { name: 'Theme' });
  await button.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('dialog', { name: 'Theme' });
  // Focus lands on the chosen family; the arrow keys move between families.
  await expect(menu.getByRole('radio', { name: 'Aqua' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(menu.getByRole('radio', { name: 'Luminous' })).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute(
    'data-theme',
    /^luminous-/,
  );
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
});

test('in System mode the theme follows the operating system', async ({
  page,
}) => {
  await pickTheme(page, { family: 'Orchid', mode: 'System' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute(
    'data-theme',
    'orchid-dark',
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute(
    'data-theme',
    'orchid-light',
  );
});

test('the palette switches the theme', async ({ page }) => {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await dialog.getByLabel('Type a command').fill('theme orchid');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', /^orchid-/);
});

test('the stored theme applies before the app loads (no flash)', async ({
  page,
}) => {
  await page.evaluate(() => {
    localStorage.setItem('vecThemeFamily', 'luminous');
    localStorage.setItem('tuiDark', 'true');
  });
  // Without the app's code, only public/theme-boot.js can set the theme.
  await page.route(/\/main[^/]*\.js$/, (route) => route.abort());
  await page.goto('/projects', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute(
    'data-theme',
    'luminous-dark',
  );
});

test('the command palette works from the keyboard', async ({ page }) => {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  const query = dialog.getByLabel('Type a command');
  await expect(query).toBeFocused();

  expect(
    (await dialog.getByRole('option').first().boundingBox())?.height,
  ).toBeGreaterThanOrEqual(36);

  await query.fill('knowledge');
  await expect(dialog.getByRole('option').first()).toHaveText(
    'Go to Knowledge',
  );
  await page.keyboard.press('Enter');
  // The closing dialog restores focus when it leaves the DOM: let it go before reopening.
  await expect(page.locator('tui-dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/knowledge$/);

  await page.keyboard.press('Control+k');
  await query.fill('go to');
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('option').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('option').nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('tui-dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/issues$/);

  await page.keyboard.press('Control+k');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

for (const mode of ['light', 'dark'] as const) {
  test(`? lists the shortcuts beside the page, ${mode} theme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: mode });
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto('/issues');
    const link = page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Issues' });
    await link.focus();
    await page.keyboard.press('?');
    const panel = page.getByRole('region', { name: 'Keyboard shortcuts' });
    await expect(panel.getByLabel('Search shortcuts')).toBeFocused();
    // Beside the page, not over it.
    const [main, side] = await Promise.all([
      page.locator('main').boundingBox(),
      panel.boundingBox(),
    ]);
    expect(side?.width).toBe(360);
    expect((main?.x ?? 0) + (main?.width ?? 0)).toBeLessThanOrEqual(
      side?.x ?? 0,
    );
    await settle(page);
    for (const part of ['.section-title', '.row > span', '.key']) {
      expect(
        await panel.locator(part).first().evaluate(measureContrast),
        part,
      ).toBeGreaterThanOrEqual(4.5);
    }
    await page.keyboard.type('sidebar');
    await expect(panel.getByRole('listitem')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(link).toBeFocused();

    await page.setViewportSize({ width: 320, height: 640 });
    await page.keyboard.press('?');
    await expect(panel.getByLabel('Search shortcuts')).toBeFocused();
    expect((await panel.boundingBox())?.width).toBe(320);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  });
}

test('[ puts the sidebar away, also after a reload', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  const toggle = page.getByRole('button', { name: 'Sidebar', exact: true });
  await expect(nav).toBeVisible();
  await page.keyboard.press('[');
  await expect(nav).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(nav).toBeHidden();
  // From the palette it comes back.
  await page.keyboard.press('Control+k');
  await expect(page.getByLabel('Search or type a command')).toBeFocused();
  await page.keyboard.type('hide the sidebar');
  await page.keyboard.press('Enter');
  await expect(nav).toBeVisible();
});

test('the shell is dense: sidebar entries of 32 px, a top bar of 52 px', async ({
  page,
}) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  const height = async (locator: Locator) =>
    (await locator.boundingBox())?.height;
  expect(await height(nav.getByRole('link', { name: 'Issues' }))).toBe(32);
  expect(await height(page.getByRole('banner'))).toBe(52);
  // WCAG 2.5.8: nothing to press in the shell is under 24 px.
  const small = await page
    .locator('aside, header')
    .locator('a:visible, button:visible, summary:visible')
    .evaluateAll((all) =>
      all
        .filter((e) => {
          const { width, height } = e.getBoundingClientRect();
          return width < 24 || height < 24;
        })
        .map((e) => e.outerHTML.slice(0, 120)),
    );
  expect(small).toEqual([]);
  // 200 % zoom of a 1280 px window.
  await page.setViewportSize({ width: 640, height: 360 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

for (const mode of ['light', 'dark'] as const) {
  test(`the buttons of the shell say their name and key, ${mode} theme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: mode });
    const toggle = page.getByRole('button', { name: 'Sidebar', exact: true });
    const tooltip = page.getByRole('tooltip');
    await toggle.hover();
    await expect(tooltip).toHaveText(/Show or hide the sidebar\s*\[/);
    expect(await tooltip.evaluate(measureContrast)).toBeGreaterThanOrEqual(4.5);
    // The pointer can move onto it.
    await tooltip.hover();
    await page.waitForTimeout(300);
    await expect(tooltip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);

    // By keyboard, at the bottom of the window and at 320 px it stays inside.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole('button', { name: 'Theme' }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeFocused();
    await expect(tooltip).toHaveText('Sign out');
    const box = await tooltip.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(320);
  });
}

test('an unknown address shows the not-found page in the shell', async ({
  page,
}) => {
  await page.goto('/decisions/1');
  await expect(page).toHaveTitle('Not found · Vectora OS');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Page not found' }),
  ).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test('Ctrl+K reopened mid-close still returns focus where it was', async ({
  page,
}) => {
  const issues = page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Issues' });
  await issues.focus();

  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await page.keyboard.press('Control+k');
  await expect(dialog.getByLabel('Type a command')).toBeFocused();
  // Close and reopen at once, while the first dialog is still animating out.
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Control+k');
  // The closing dialog keeps its field focused until it leaves the DOM: wait for the new one,
  // or Escape lands on the old dialog and the new one stays open.
  await expect(
    page.locator('tui-dialog:not(.tui-leave)').getByLabel('Type a command'),
  ).toBeFocused();
  await page.keyboard.press('Escape');

  await expect(page.locator('tui-dialog')).toHaveCount(0);
  await expect(issues).toBeFocused();
});

test('the shell reflows at 320 px without horizontal scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(
    page.getByRole('button', { name: 'Search or run a command' }),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('query strings do not bind to page inputs', async ({ page }) => {
  await page.goto('/projects?section=Injected');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Projects' }),
  ).toBeVisible();
});

/** Theme families of packages/ui (`THEME_FAMILIES`), each checked in both modes. */
const THEME_FAMILIES = ['aqua', 'luminous', 'meadow', 'orchid'] as const;
const THEME_ATTRIBUTE = { light: null, dark: 'dark' } as const;

for (const family of THEME_FAMILIES) {
  for (const mode of ['light', 'dark'] as const) {
    const theme = `${family}-${mode}`;

    test(`text the shell renders meets WCAG AA (4.5:1) in the ${theme} theme`, async ({
      page,
    }) => {
      await page.evaluate(
        ([f, dark]) => {
          localStorage.setItem('vecThemeFamily', f);
          localStorage.setItem('tuiDark', String(dark));
        },
        [family, mode === 'dark'] as const,
      );
      await page.reload();
      await expect
        .poll(() => page.locator('body').getAttribute('tuiTheme'))
        .toBe(THEME_ATTRIBUTE[mode]);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      const nav = page.getByRole('navigation', { name: 'Main' });
      const paletteButton = page.getByRole('button', {
        name: 'Search or run a command',
      });
      const results: { what: string; ratio: number }[] = [];
      const check = async (what: string, target: Locator) => {
        results.push({ what, ratio: await target.evaluate(measureContrast) });
      };

      await page.mouse.move(700, 500);
      await settle(page);
      await check('palette button', paletteButton.locator('.palette-label'));
      await check('shortcut hint', paletteButton.locator('kbd'));
      await check('nav link', nav.getByRole('link', { name: 'Issues' }));
      await check(
        'active nav link',
        nav.getByRole('link', { name: 'Projects' }),
      );
      await check('page heading', page.locator('main h1'));
      await check(
        'nav group title',
        nav.getByRole('heading', { name: 'Work' }),
      );
      await check('signed-in email', page.locator('.account .user'));
      await check(
        'breadcrumb',
        page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link'),
      );
      await check('page text', page.locator('main p').first());

      await paletteButton.hover();
      await settle(page);
      await check(
        'palette button, hover',
        paletteButton.locator('.palette-label'),
      );
      await nav.getByRole('link', { name: 'Issues' }).hover();
      await settle(page);
      await check('nav link, hover', nav.getByRole('link', { name: 'Issues' }));
      await page.mouse.move(700, 500);

      await page.keyboard.press('Tab');
      await settle(page);
      await check(
        'skip link, focused',
        page.getByRole('link', { name: 'Skip to content' }),
      );

      await page.getByRole('button', { name: 'Theme' }).click();

      const themeMenu = page.getByRole('dialog', { name: 'Theme' });

      await expect(themeMenu).toBeVisible();

      await settle(page);

      await check('theme menu legend', themeMenu.locator('legend').first());

      await check('theme family', themeMenu.locator('.family-name').first());

      await check('theme mode', themeMenu.locator('label.mode').first());

      await page.keyboard.press('Escape');

      await expect(themeMenu).toBeHidden();

      await page.keyboard.press('Control+k');
      const dialog = page.getByRole('dialog', { name: 'Command palette' });
      await expect(dialog.getByLabel('Type a command')).toBeFocused();
      await settle(page);
      await check(
        'palette option icon',
        dialog.locator('.command-icon').first(),
      );
      await check('option', dialog.getByRole('option').first());
      await page.keyboard.press('ArrowDown');
      await settle(page);
      await check('option, focused', dialog.getByRole('option').first());
      await dialog.getByLabel('Type a command').fill('zzzz');
      await check('no matches, hint', dialog.locator('.note-hint'));
      await check('no matches', dialog.getByText('Nothing found for “zzzz”'));

      const failing = results.filter((r) => r.ratio < 4.5);
      expect(failing, JSON.stringify(results)).toEqual([]);
    });
  }
}

test('the "+" menu, the palette and N with a letter create from any page', async ({
  page,
}) => {
  await page.goto('/decisions');
  await page.getByRole('button', { name: 'New…' }).click();
  await page.getByRole('menuitem', { name: 'New project' }).click();
  await expect(page).toHaveURL(/\/projects\/new$/);
  const window = page.getByRole('dialog');
  await expect(window.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(window).toHaveCount(0);

  await page.goto('/decisions');
  await expect(page.getByRole('button', { name: 'New…' })).toBeVisible();
  await page.keyboard.press('n');
  await page.keyboard.press('t');
  await expect(page).toHaveURL(/\/departments\/new$/);

  await page.goto('/decisions');
  await expect(page.getByRole('button', { name: 'New…' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox', { name: 'Type a command' }).fill('new proj');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/projects\/new$/);
});

test('a new issue from a project page starts in that project', async ({
  page,
}) => {
  await page.goto('/projects');
  const token = (await page.context().cookies()).find(
    (c) => c.name === 'XSRF-TOKEN',
  )?.value;
  const key = `N${Date.now().toString(36).toUpperCase().slice(-7)}`;
  const reply = await page.request.post('/api/projects', {
    data: { key, name: 'From the menu', description: '' },
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': token ?? '',
    },
  });
  expect(reply.status()).toBe(201);
  await page.goto(`/projects/${key}`);
  // What the user may create is known once the projects of the sidebar are.
  await expect(page.locator('vec-project-tree a').first()).toBeVisible();
  await page.keyboard.press('n');
  await page.keyboard.press('i');
  await expect(page).toHaveURL(new RegExp(`/issues\\?project=${key}$`));
  const dialog = page.getByRole('dialog', { name: 'New issue' });
  await expect(
    dialog.getByRole('button', { name: new RegExp(`^Project: ${key}`) }),
  ).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Written here');
  await page.keyboard.press('Control+Enter');
  await expect(
    page.locator(`[data-issue="${key}-1"]`).getByRole('link'),
  ).toBeFocused();
});

test('at 320 px the "+" menu fits, in the longest language too', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('vecLocale', 'ru'));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/decisions');
  const button = page.getByRole('button', { name: 'Создать…' });
  // One line with the mark and the account.
  const account = page.getByRole('button', { name: 'Выйти' });
  const [a, b] = await Promise.all([
    button.boundingBox(),
    account.boundingBox(),
  ]);
  if (!a || !b) throw new Error('not on screen');
  expect(Math.abs(a.y + a.height / 2 - b.y - b.height / 2)).toBeLessThan(8);
  await button.click();
  const items = page.getByRole('menuitem');
  await expect(items).toHaveCount(4);
  for (const item of await items.all()) {
    await expect(item).toBeInViewport({ ratio: 1 });
    // One line each.
    expect((await item.boundingBox())?.height ?? 99).toBeLessThan(56);
  }
});
