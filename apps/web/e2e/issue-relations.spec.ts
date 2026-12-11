// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test';
import { measureContrast, settle } from './a11y';

/** Opens a Taiga select, unless it is open, and clicks the option with this label. */
async function choose(field: Locator, label: string): Promise<void> {
  const option = field.page().getByRole('option', { name: label, exact: true });
  // A shortcut (S, P, A) may have opened the list already; a click would close it.
  if (!(await option.isVisible())) await field.click();
  await option.click();
}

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

test('relations are added by key from the keyboard, shown from both issues and removed', async ({
  page,
}) => {
  const key = await projectWith(page, ['Login', 'Session', 'Cookies']);
  await page.goto(`/issues/${key}-1`);
  await expect(relations(page)).toContainText('No relations.');

  // R goes to the key field; the type is picked from the list.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('r');
  const target = relations(page).getByRole('combobox', { name: /^Issue/ });
  await expect(target).toBeFocused();
  await choose(
    relations(page).getByRole('combobox', { name: /^Relation/ }),
    'Blocks',
  );
  await target.fill(`${key.toLowerCase()}-2`);
  await target.press('Enter');
  await expect(
    relations(page).getByRole('heading', { name: 'Blocks' }),
  ).toBeVisible();
  await expect(
    relations(page).getByRole('link', { name: `${key}-2 Session` }),
  ).toBeVisible();
  await expect(target).toBeFocused();

  // A cycle is refused with a plain sentence tied to the field.
  await page.goto(`/issues/${key}-2`);
  await expect(
    relations(page).getByRole('heading', { name: 'Blocked by' }),
  ).toBeVisible();
  await relations(page).getByRole('button', { name: 'Add a relation' }).click();
  await choose(
    relations(page).getByRole('combobox', { name: /^Relation/ }),
    'Blocks',
  );
  const back = relations(page).getByRole('combobox', { name: /^Issue/ });
  await back.fill(`${key}-1`);
  await back.press('Enter');
  await expect(back).toHaveAccessibleDescription(/block each other/);
  await expect(back).toHaveAttribute('aria-invalid', 'true');

  // A key with no issue behind it.
  await back.fill(`${key}-99`);
  await back.press('Enter');
  await expect(back).toHaveAccessibleDescription(
    `No issue ${key}-99 in this project.`,
  );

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

test('an issue to relate is found by words of its title', async ({ page }) => {
  const key = await projectWith(page, ['Login', 'Session cookies', 'Other']);
  await page.goto(`/issues/${key}-1`);
  await expect(relations(page)).toContainText('No relations.');
  await expect(relations(page).getByRole('combobox')).toHaveCount(0);
  await page.keyboard.press('r');
  const target = relations(page).getByRole('combobox', { name: /^Issue/ });
  await expect(target).toBeFocused();
  await target.pressSequentially('cook');
  await expect(page.getByRole('option')).toHaveCount(1);
  // From the keyboard: down to the list, Enter takes it.
  await page.keyboard.press('ArrowDown');
  await expect(
    page.getByRole('option', { name: `${key}-2 Session cookies` }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    relations(page).getByRole('link', { name: `${key}-2 Session cookies` }),
  ).toBeVisible();
  await expect(target).toHaveValue('');

  // Enter links what is typed, not what the list happens to offer.
  await target.fill('ot');
  await expect(page.getByRole('option')).toHaveCount(1);
  await target.press('Enter');
  await expect(target).toHaveAccessibleDescription(
    'No issue OT in this project.',
  );
  await expect(relations(page).getByRole('link')).toHaveCount(1);
  await target.fill('');

  // Escape puts the form away and leaves focus where it was opened from.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(target).toHaveCount(0);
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
  await expect(
    relations(page).getByRole('combobox', { name: /^Issue/ }),
  ).toBeFocused();
});

for (const mode of ['light', 'dark'] as const) {
  test(`the relations block meets WCAG AA in the ${mode} theme`, async ({
    page,
  }) => {
    const key = await projectWith(page, ['First', 'Second']);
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
    await page.mouse.move(5, 600);
    await settle(page);
    for (const [what, target] of [
      ['group title', block.locator('h3')],
      ['key', block.locator('.relation .key')],
      ['title', block.locator('.relation-title')],
      ['label', block.locator('.picker-label').first()],
      ['field', block.getByRole('combobox', { name: /^Issue/ })],
    ] as const) {
      const ratio = await target.evaluate(measureContrast);
      expect(ratio, what).toBeGreaterThanOrEqual(4.5);
    }
  });
}
