// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test';
import { measureContrast, settle } from './a11y';

/** A key no earlier run has taken: the stack keeps its data between runs. */
function freshKey(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let key = 'R';
  for (let i = 0; i < 7; i++) key += letters[Math.floor(Math.random() * 26)];
  return key;
}

async function post(page: Page, path: string, data: object) {
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === 'XSRF-TOKEN',
  );
  const reply = await page.request.post(`/api${path}`, {
    data,
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': cookie?.value ?? '',
    },
  });
  expect(reply.ok(), path).toBe(true);
  return reply.json();
}

/** A project with issues `<KEY>-1` … `<KEY>-n`, through the API. */
async function projectWith(page: Page, titles: string[]): Promise<string> {
  const key = freshKey();
  await page.goto('/projects');
  await post(page, '/projects', { key, name: 'Relations', description: '' });
  for (const title of titles) {
    await post(page, `/projects/${key}/issues`, { title });
  }
  return key;
}

const relations = (page: Page) =>
  page.getByRole('region', { name: 'Relations' });

/** The link popover's field, in Taiga's portal. */
const field = (page: Page) =>
  page.getByRole('combobox', { name: /^Title, or a key/ });

test('relations are added by key from the keyboard, shown from both issues and removed', async ({
  page,
}) => {
  const key = await projectWith(page, ['Login', 'Session', 'Cookies']);
  await page.goto(`/issues/${key}-1`);
  await expect(relations(page)).toContainText('No relations.');

  // M and X open the popover marked "Blocks" (Blocking), at its field.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('m');
  await page.keyboard.press('x');
  await expect(field(page)).toBeFocused();
  await expect(page.locator('.kind-button')).toHaveText('Blocks');
  await field(page).fill(`${key.toLowerCase()}-2`);
  await field(page).press('Enter');
  await expect(
    relations(page).getByRole('heading', { name: 'Blocks' }),
  ).toBeVisible();
  await expect(
    relations(page).getByRole('link', { name: `${key}-2 Session` }),
  ).toBeVisible();
  // Linked: the popover closes and focus is back on "+".
  await expect(field(page)).toHaveCount(0);
  const add = relations(page).getByRole('button', { name: 'Add a relation' });
  await expect(add).toBeFocused();

  // A cycle is refused with a plain sentence tied to the field; the kind is marked in "Mark as".
  await page.goto(`/issues/${key}-2`);
  await expect(
    relations(page).getByRole('heading', { name: 'Blocked by' }),
  ).toBeVisible();
  await add.click();
  await page.locator('.kind-button').click();
  await page.getByRole('menuitemradio', { name: /^Blocks/ }).click();
  await expect(field(page)).toBeFocused();
  await field(page).fill(`${key}-1`);
  await field(page).press('Enter');
  await expect(field(page)).toHaveAccessibleDescription(/block each other/);
  await expect(field(page)).toHaveAttribute('aria-invalid', 'true');

  // A key with no issue behind it.
  await field(page).fill(`${key}-99`);
  await field(page).press('Enter');
  await expect(field(page)).toHaveAccessibleDescription(
    `No issue ${key}-99 in this project.`,
  );
  await page.keyboard.press('Escape');

  // The link opens the other issue; removing there removes it from both.
  await relations(page)
    .getByRole('link', { name: `${key}-1 Login` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/issues/${key}-1$`));
  await relations(page)
    .getByRole('button', { name: `Remove: Blocks ${key}-2` })
    .click();
  await expect(relations(page)).toContainText('No relations.');
  await page.goto(`/issues/${key}-2`);
  await expect(relations(page)).toContainText('No relations.');
});

test('an issue to relate is found by words of its title, and its kind from the keyboard', async ({
  page,
}) => {
  const key = await projectWith(page, ['Login', 'Session cookies', 'Other']);
  await page.goto(`/issues/${key}-1`);
  await expect(relations(page)).toContainText('No relations.');
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press('r');
  await expect(field(page)).toBeFocused();
  await expect(page.locator('.kind-button')).toHaveText('Related to');
  await field(page).pressSequentially('cook');
  await expect(page.getByRole('option')).toHaveCount(1);
  await expect(field(page)).toHaveAttribute('aria-activedescendant', /-0$/);
  await page.keyboard.press('Enter');
  await expect(
    relations(page).getByRole('link', { name: `${key}-2 Session cookies` }),
  ).toBeVisible();

  // "Mark as" from the keyboard: Shift+Tab to it, Enter opens it, the arrows and Enter mark.
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press('r');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.kind-button')).toBeFocused();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Mark as' });
  await expect(
    menu.getByRole('menuitemradio', { checked: true }),
  ).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(page.locator('.kind-button')).toHaveText('Blocked by');
  await field(page).fill('ot');
  await expect(page.getByRole('option')).toHaveCount(1);
  await field(page).press('Enter');
  await expect(
    relations(page).getByRole('heading', { name: 'Blocked by' }),
  ).toBeVisible();
  await expect(relations(page).getByRole('link')).toHaveCount(2);

  // Escape closes "Mark as" first, then the popover, and focus goes back to "+".
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press('r');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(field(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  await expect(
    relations(page).getByRole('button', { name: 'Add a relation' }),
  ).toBeFocused();
});

test('the palette offers "Add a relation" on an issue', async ({ page }) => {
  const key = await projectWith(page, ['One']);
  await page.goto(`/issues/${key}-1`);
  await expect(relations(page)).toBeVisible();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByLabel('Type a command').fill('relation');
  await expect(palette.getByRole('option').first()).toContainText(
    `Add a relation to ${key}-1`,
  );
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();
});

for (const mode of ['light', 'dark'] as const) {
  test(`the relations block meets WCAG AA in the ${mode} theme`, async ({
    page,
  }) => {
    const key = await projectWith(page, ['First', 'Second', 'Third']);
    await post(page, `/issues/${key}-1/relations`, {
      type: 'relates',
      target: `${key}-2`,
    });
    await page.evaluate((dark) => {
      localStorage.setItem('tuiDark', String(dark));
    }, mode === 'dark');
    await page.goto(`/issues/${key}-1`);
    const block = relations(page);
    await expect(block.getByRole('link')).toBeVisible();
    await page.keyboard.press('r');
    await expect(page.locator('.popover .option')).toHaveCount(1);
    await page.mouse.move(5, 600);
    await settle(page);
    for (const [what, target] of [
      ['group title', block.locator('h3')],
      ['key', block.locator('.relation .key')],
      ['title', block.locator('.relation-title')],
      ['mark as', page.locator('.popover .kind-label')],
      ['kind', page.locator('.popover .kind-button')],
      ['option key', page.locator('.popover .option .key')],
      ['option title', page.locator('.popover .option .title')],
      ['hints', page.locator('.popover .hints')],
    ] as const) {
      const ratio = await target.evaluate(measureContrast);
      expect(ratio, what).toBeGreaterThanOrEqual(4.5);
    }
  });
}
