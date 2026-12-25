// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test';
import { measureContrast, settle } from './a11y';
import { ADMIN } from './global-setup';

/** A key no earlier run has taken: the stack keeps its data between runs. */
function freshKey(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let key = 'E';
  for (let i = 0; i < 7; i++) key += letters[Math.floor(Math.random() * 26)];
  return key;
}

async function createProject(page: Page, key: string, name: string) {
  await page.goto('/projects');
  await page.getByRole('link', { name: 'New project' }).click();
  await expect(page).toHaveURL(/\/projects\/new$/);
  await expect(page).toHaveTitle('New project · Vectora OS');
  await page.getByRole('textbox', { name: 'Key' }).fill(key.toLowerCase());
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page
    .getByRole('textbox', { name: /^Description/ })
    .fill('Created by the e2e smoke');
  await page.getByRole('button', { name: 'Create project' }).click();
}

test('an admin creates a project, finds it in the list, opens and renames it', async ({
  page,
}) => {
  const key = freshKey();
  await createProject(page, key, 'Smoke project');

  // The admin owns it, so the project page opens, addressed by its key (VX-ADR-34).
  await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
  await expect(
    page.getByRole('heading', { level: 1, name: 'Smoke project' }),
  ).toBeVisible();
  await expect(page).toHaveTitle(`${key} Smoke project · Vectora OS`);
  await expect(page.locator('main .eyebrow')).toHaveText(`Project key ${key}`);
  const members = page.getByRole('region', { name: 'Members' });
  await expect(members.getByText(ADMIN.email)).toBeVisible();
  await expect(members.getByText('Owner')).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Projects', exact: true })
    .click();
  await page.getByRole('link', { name: 'Smoke project' }).first().waitFor();
  const item = page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ hasText: key });
  await expect(item).toContainText('Created by the e2e smoke');
  await item.getByRole('link', { name: 'Smoke project' }).click();

  // The name changes in place (VX-173): a click turns it into a field, Enter saves.
  await page
    .getByRole('heading', { level: 1 })
    .getByRole('button', { name: 'Smoke project' })
    .click();
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  await name.fill('Renamed smoke project');
  await name.press('Enter');
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Renamed smoke project',
    }),
  ).toBeVisible();
  await expect(name).toBeHidden();
  // So does the description: leaving the field saves it.
  await page.getByRole('button', { name: 'Created by the e2e smoke' }).click();
  const description = page.getByRole('textbox', { name: 'Description' });
  await expect(description).toBeFocused();
  await description.fill('Changed in place');
  await page.keyboard.press('Control+Enter');
  await expect(description).toBeHidden();
  await expect(page.getByText('Changed in place')).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Renamed smoke project',
    }),
  ).toBeVisible();
});

test('a taken key is said while it is typed, and refused at the key', async ({
  page,
}) => {
  const key = freshKey();
  await createProject(page, key, 'First');
  await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
  await createProject(page, key, 'Second');
  const field = page.getByRole('textbox', { name: 'Key' });
  await expect(field).toHaveAccessibleDescription(
    new RegExp(`^${key} is taken by another project or department`),
  );
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(page).toHaveURL(/\/projects\/new$/);
});

test('the key comes from the name, and the next free one when it is taken', async ({
  page,
}) => {
  // Two random initials: runs on one stack rarely meet, and each meeting leaves eight more keys.
  const [first, second] = freshKey().slice(1, 3);
  const name = `${first}uick ${second}ast`;
  const key = `${first}${second}`;
  await page.goto('/projects/new');
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
  const field = dialog.getByRole('textbox', { name: 'Key' });
  await expect(field).toHaveValue(new RegExp(`^${key}\\d?$`));
  await expect(dialog.locator('.key-state')).toContainText('is free');
  const suggested = await field.inputValue();
  await page.keyboard.press('Control+Enter');
  await expect(page).toHaveURL(new RegExp(`/projects/${suggested}$`));

  // The same name again: its key is taken now, so the next one is offered.
  await page.goto('/projects/new');
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
  await expect(dialog.locator('.key-state')).toContainText('is free');
  await expect(field).not.toHaveValue(suggested);
  await expect(field).toHaveValue(new RegExp(`^${key}\\d$`));

  // Escape closes the window and leaves the list.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/projects$/);
});

test('an empty create focuses the name and ties its message to it', async ({
  page,
}) => {
  await page.goto('/projects/new');
  await page.getByRole('button', { name: 'Create project' }).click();
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription(/Required/);
  const key = page.getByRole('textbox', { name: 'Key' });
  await expect(key).toHaveAttribute('aria-invalid', 'true');
});

test('an unknown project says "not found" inside the shell', async ({
  page,
}) => {
  await page.goto('/projects/00000000-0000-4000-8000-000000000000');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Project not found' }),
  ).toBeVisible();
  await expect(page).toHaveTitle('Project not found · Vectora OS');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test('the project screens reflow at 320 px without horizontal scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ['/projects', '/projects/new']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`the project list meets WCAG AA (4.5:1) in the ${theme} theme`, async ({
    page,
  }) => {
    const key = freshKey();
    await createProject(page, key, 'Contrast check');
    await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
    await page.evaluate((dark) => {
      localStorage.setItem('tuiDark', String(dark));
    }, theme === 'dark');
    await page.goto('/projects');
    const item = page
      .getByRole('main')
      .getByRole('listitem')
      .filter({ hasText: key });
    await expect(item).toBeVisible();
    await page.mouse.move(700, 500);
    await settle(page);
    for (const [what, target] of [
      ['key', item.locator('.key')],
      ['name link', item.getByRole('link')],
      ['description', item.locator('.description')],
    ] as const) {
      const ratio = await target.evaluate(measureContrast);
      expect(ratio, what).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test('the project list works from the keyboard: move, select, copy, clear', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const first = freshKey();
  const second = freshKey();
  for (const key of [first, second]) {
    await createProject(page, key, `Keyboard ${key}`);
    // Created, so leaving the page cannot cut the request off.
    await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
  }
  await page.goto('/projects');
  const list = page.getByRole('main').getByRole('list').first();
  const links = list.getByRole('link');
  await expect(links.first()).toBeVisible();

  // One tab stop for the whole list; j/k move between rows.
  await links.first().focus();
  await page.keyboard.press('j');
  await expect(links.nth(1)).toBeFocused();
  await page.keyboard.press('k');
  await expect(links.first()).toBeFocused();

  // Select the two new projects with x and copy their keys.
  for (const key of [first, second]) {
    const link = list
      .getByRole('listitem')
      .filter({ hasText: key })
      .getByRole('link');
    await link.focus();
    await page.keyboard.press('x');
  }
  const bar = page.getByRole('region', { name: 'Selection' });
  await expect(bar).toContainText('2 selected');
  await bar.getByRole('button', { name: 'Copy keys' }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split(', ').sort()).toEqual([first, second].sort());

  // Escape on the bar's button clears too, and focus goes back to the list.
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  await expect(
    list.getByRole('listitem').filter({ hasText: second }).getByRole('link'),
  ).toBeFocused();
});

test('an old link with the project UUID opens the project under its key', async ({
  page,
}) => {
  const key = freshKey();
  await createProject(page, key, 'Old link');
  await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
  const reply = await page.request.get(`/api/projects/${key.toLowerCase()}`);
  expect(reply.status()).toBe(200);
  const { project } = (await reply.json()) as { project: { id: string } };

  await page.goto(`/projects/${project.id}`);
  await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
  await expect(
    page.getByRole('heading', { level: 1, name: 'Old link' }),
  ).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`the new project window meets WCAG AA (4.5:1) in the ${theme} theme`, async ({
    page,
  }) => {
    await page.goto('/projects');
    await page.evaluate(
      (dark) => localStorage.setItem('tuiDark', String(dark)),
      theme === 'dark',
    );
    await page.goto('/projects/new');
    const dialog = page.getByRole('dialog', { name: 'New project' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Contrast check');
    await expect(dialog.locator('.key-state')).not.toHaveText('');
    await settle(page);
    for (const [what, target] of [
      ['crumb', dialog.locator('.crumbs span').first()],
      ['heading', dialog.locator('.heading')],
      ['name', dialog.getByRole('textbox', { name: 'Name' })],
      ['label', dialog.locator('.field-label').first()],
      ['key', dialog.getByRole('textbox', { name: 'Key' })],
      ['key state', dialog.locator('.key-state')],
      ['hint', dialog.locator('.hint').first()],
    ] as const) {
      expect(
        await target.evaluate(measureContrast),
        what,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
}
