// SPDX-License-Identifier: AGPL-3.0-only
import { expect, type Page, test } from '@playwright/test';
import { measureContrast, settle } from './a11y';
import { ADMIN } from './global-setup';
import { pickTheme } from './theme';

/** A key no earlier run has taken: the stack keeps its data between runs. */
function freshKey(prefix: string): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let key = prefix;
  for (let i = 0; i < 7; i++) key += letters[Math.floor(Math.random() * 26)];
  return key;
}

async function createDepartment(page: Page, key: string, name: string) {
  await page.goto('/departments/new');
  await page.getByRole('textbox', { name: 'Key' }).fill(key.toLowerCase());
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Create department' }).click();
  await expect(page).toHaveURL(new RegExp(`/departments/${key}$`));
  // The window closes as the department opens; the page's keys wait for it to be gone.
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

const tree = (page: Page) =>
  page.getByRole('navigation', { name: 'Projects by department' });

test('an admin creates a department, a project in it, and moves the project', async ({
  page,
}) => {
  const first = freshKey('D');
  const second = freshKey('D');
  const project = freshKey('P');
  await createDepartment(page, second, 'Second department');

  // The other one from the keyboard: C on the list opens the form.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Departments' })
    .click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Departments' }),
  ).toBeVisible();
  await page.keyboard.press('c');
  await expect(page).toHaveURL(/\/departments\/new$/);
  await createDepartment(page, first, 'First department');
  await expect(page).toHaveTitle(`${first} First department · Vectora OS`);
  await expect(
    page.getByText('No projects in this department yet.'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Members' })).toContainText(
    ADMIN.email,
  );

  // C again: a project in this department.
  await page.keyboard.press('c');
  await expect(page).toHaveURL(
    new RegExp(`/departments/${first}/projects/new$`),
  );
  await page.getByRole('textbox', { name: 'Key' }).fill(project);
  await page.getByRole('textbox', { name: 'Name' }).fill('Grouped project');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${project}$`));
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The sidebar has it under its department at once.
  const group = (key: string) =>
    tree(page).locator('details').filter({ hasText: key });
  await expect(group(first).getByRole('link', { name: project })).toBeVisible();

  // Move it from the palette: the dialog says who gains and loses access.
  await page.keyboard.press('Control+K');
  await page.getByRole('textbox', { name: 'Type a command' }).fill('move');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: `Move ${project}` });
  await expect(dialog.getByRole('button', { name: 'Move' })).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Department' }).click();
  await page.getByRole('option', { name: new RegExp(second) }).click();
  await expect(dialog).toContainText(`Everyone in ${second}`);
  await expect(dialog).toContainText('lose access');
  await dialog.getByRole('button', { name: 'Move' }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .getByRole('main')
      .getByRole('link', { name: `${second} Second department` }),
  ).toBeVisible();
  await expect(
    group(second).getByRole('link', { name: project }),
  ).toBeVisible();
  await expect(group(first).getByRole('link', { name: project })).toHaveCount(
    0,
  );

  // The key stayed, and the new department lists it.
  await page.goto(`/departments/${second.toLowerCase()}`);
  await expect(page).toHaveURL(new RegExp(`/departments/${second}$`));
  await expect(page.locator(`[data-project="${project}"]`)).toContainText(
    'No issues yet',
  );
});

test('a key is a department or a project, never both', async ({ page }) => {
  const key = freshKey('D');
  await createDepartment(page, key, 'Takes the key');
  await page.goto('/projects/new');
  await page.getByRole('textbox', { name: 'Key' }).fill(key);
  await page.getByRole('textbox', { name: 'Name' }).fill('Too late');
  // Said at the key while it is typed; creating anyway is refused there too.
  const field = page.getByRole('textbox', { name: 'Key' });
  await expect(field).toHaveAccessibleDescription(
    new RegExp(`^${key} is taken by another project or department`),
  );
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(field).toBeFocused();
  await expect(page).toHaveURL(/\/projects\/new$/);
});

test('a department nobody has answers like one the user cannot see', async ({
  page,
}) => {
  await page.goto('/departments/NOPENOPE');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Department not found' }),
  ).toBeVisible();
});

test('the logo and the account stay in place whatever scrolls', async ({
  page,
}) => {
  await createDepartment(page, freshKey('D'), 'One more');
  await page.setViewportSize({ width: 1280, height: 480 });
  const signOut = page.getByRole('button', { name: 'Sign out' });
  const logo = page.getByRole('img', { name: 'Vectora OS' });
  await expect(signOut).toBeInViewport({ ratio: 1 });
  await expect(logo).toBeInViewport({ ratio: 1 });
  const places = async () => [
    await logo.boundingBox(),
    await signOut.boundingBox(),
  ];
  const before = await places();

  // Scrolling the sidebar moves only its middle…
  const middle = page.locator('.sidebar-scroll');
  await middle.hover();
  await page.mouse.wheel(0, 2000);
  await expect
    .poll(() => middle.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
  expect(await places()).toEqual(before);
  expect(await page.evaluate(() => scrollY)).toBe(0);

  // …and scrolling a long page moves none of it.
  await page.evaluate(() => {
    const tall = document.createElement('div');
    tall.style.blockSize = '3000px';
    document.querySelector('main')?.append(tall);
    scrollTo(0, 1500);
  });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect(await places()).toEqual(before);
});

test('the department page reflows at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await createDepartment(page, freshKey('D'), 'A department with a long name');
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

for (const mode of ['Light', 'Dark'] as const) {
  test(`the department screens meet WCAG AA (4.5:1), ${mode}`, async ({
    page,
  }) => {
    const key = freshKey('D');
    await createDepartment(page, key, 'Contrast');
    await pickTheme(page, { mode });
    await settle(page);
    const group = tree(page).locator('details').filter({ hasText: key });
    for (const [what, target] of [
      ['title', page.getByRole('heading', { level: 1 })],
      ['empty text', page.getByText('No projects in this department yet.')],
      ['members hint', page.getByText('A role here counts')],
      ['tree group', group.locator('.group-name')],
      ['tree link', group.getByRole('link').first()],
    ] as const) {
      const ratio = await target.evaluate(measureContrast);
      expect(ratio, what).toBeGreaterThanOrEqual(4.5);
    }
  });
}
