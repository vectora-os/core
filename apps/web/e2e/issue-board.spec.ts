// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test';
import { measureContrast, settle } from './a11y';

/** A key no earlier run has taken: the stack keeps its data between runs. */
function freshKey(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let key = 'B';
  for (let i = 0; i < 7; i++) key += letters[Math.floor(Math.random() * 26)];
  return key;
}

async function api(
  page: Page,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  data: object,
) {
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === 'XSRF-TOKEN',
  );
  const reply = await page.request.fetch(`/api${path}`, {
    method,
    data: method === 'GET' ? undefined : data,
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': cookie?.value ?? '',
    },
  });
  expect(reply.ok(), `${method} ${path}`).toBe(true);
  return reply.json();
}

/** The id of the project's status with this name (VX-130). */
async function statusId(page: Page, key: string, name: string) {
  const { statuses } = (await api(
    page,
    'GET',
    `/projects/${key}/issue-statuses`,
    {},
  )) as { statuses: { id: string; name: string }[] };
  const found = statuses.find((s) => s.name === name);
  if (!found) throw new Error(`no status ${name} in ${key}`);
  return found.id;
}

/** A project with issues `<KEY>-1` … in the given statuses (by name), through the API. */
async function projectWith(
  page: Page,
  issues: { title: string; status?: string; priority?: string }[],
): Promise<string> {
  const key = freshKey();
  await page.goto('/projects');
  await api(page, 'POST', '/projects', { key, name: 'Board', description: '' });
  for (const { status, ...issue } of issues) {
    await api(page, 'POST', `/projects/${key}/issues`, {
      ...issue,
      ...(status && { statusId: await statusId(page, key, status) }),
    });
  }
  return key;
}

/** Where an element is on screen; fails the test if it is not rendered. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`not on screen: ${locator}`);
  return box;
}

const column = (page: Page, name: string) =>
  page.getByRole('region', { name: new RegExp(`^${name}`) });
const card = (page: Page, key: string) => page.locator(`[data-issue="${key}"]`);
const patched = (page: Page) =>
  page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes('/api/issues/'),
  );

test('the board is a view of the issues in the URL, with a column per status', async ({
  page,
}) => {
  const key = await projectWith(page, [
    { title: 'Planned', status: 'Todo' },
    { title: 'Doing', status: 'In progress' },
  ]);
  await page.goto(`/projects/${key}/issues`);
  await page
    .getByRole('group', { name: 'View' })
    .getByRole('button', { name: 'Board' })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${key}/issues\\?view=board$`),
  );
  for (const name of [
    'Backlog',
    'Todo',
    'In progress',
    'In review',
    'Done',
    'Canceled',
  ]) {
    await expect(column(page, name)).toBeVisible();
  }
  await expect(column(page, 'Todo')).toContainText('Planned');
  await expect(column(page, 'In progress')).toContainText('Doing');

  // The status filter picks the columns; both stay after a reload.
  await page
    .getByRole('group', { name: 'Filter by status' })
    .getByRole('button', { name: 'Todo' })
    .click();
  await page.reload();
  await expect(column(page, 'Todo')).toBeVisible();
  await expect(column(page, 'Done')).toHaveCount(0);
});

test('an issue moves from the keyboard, by dragging and with the picker; it stays after a reload', async ({
  page,
}) => {
  const key = await projectWith(page, [
    { title: 'By keyboard', status: 'Todo' },
    { title: 'By mouse', status: 'Todo' },
    { title: 'By picker', status: 'Todo' },
  ]);
  await page.goto(`/projects/${key}/issues?view=board`);

  // Shift + → moves the focused card one column on; focus stays with it.
  const keyboard = card(page, `${key}-1`).getByRole('link');
  await keyboard.focus();
  let reply = patched(page);
  await page.keyboard.press('Shift+ArrowRight');
  expect((await reply).status()).toBe(200);
  await expect(column(page, 'In progress')).toContainText('By keyboard');
  await expect(keyboard).toBeFocused();

  // Dragging the card onto another column (Backlog: on screen whatever the width).
  const mouse = card(page, `${key}-2`).locator('.card-top');
  const box = await boxOf(mouse);
  const target = await boxOf(column(page, 'Backlog').locator('ul'));
  reply = patched(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + 20, {
    steps: 12,
  });
  await page.mouse.up();
  expect((await reply).status()).toBe(200);
  await expect(column(page, 'Backlog')).toContainText('By mouse');

  // The status icon of the card: a press and a choice, no dragging (WCAG 2.5.7).
  await card(page, `${key}-3`)
    .getByRole('button', { name: `Status of ${key}-3: Todo` })
    .click();
  reply = patched(page);
  await page.getByRole('option', { name: 'In review' }).click();
  expect((await reply).status()).toBe(200);
  await expect(column(page, 'In review')).toContainText('By picker');

  // Undo from the message, then from the keyboard once S moved it again.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(column(page, 'Todo')).toContainText('By picker');
  await expect(card(page, `${key}-3`).getByRole('link')).toBeFocused();
  // The menu before this one has finished closing.
  await expect(page.getByRole('option')).toHaveCount(0);
  await page.keyboard.press('s');
  await page.getByRole('option', { name: 'Canceled' }).click();
  await expect(column(page, 'Canceled')).toContainText('By picker');
  await page.keyboard.press('Control+z');
  await expect(column(page, 'Todo')).toContainText('By picker');
  // The menu before this one has finished closing.
  await expect(page.getByRole('option')).toHaveCount(0);
  await page.keyboard.press('s');
  await page.getByRole('option', { name: 'In review' }).click();
  await expect(column(page, 'In review')).toContainText('By picker');

  await page.reload();
  await expect(column(page, 'In progress')).toContainText('By keyboard');
  await expect(column(page, 'Backlog')).toContainText('By mouse');
  await expect(column(page, 'In review')).toContainText('By picker');
});

test('Escape gives a drag up, and the card goes back', async ({ page }) => {
  const key = await projectWith(page, [{ title: 'Stays', status: 'Todo' }]);
  await page.goto(`/projects/${key}/issues?view=board`);
  let changes = 0;
  page.on('request', (r) => (changes += r.method() === 'PATCH' ? 1 : 0));
  const box = await boxOf(card(page, `${key}-1`).locator('.card-title'));
  const target = await boxOf(column(page, 'Backlog').locator('ul'));
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + 20, {
    steps: 12,
  });
  await expect(page.locator('.cdk-drag-preview')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.cdk-drag-preview')).toHaveCount(0);
  await page.mouse.up();
  await expect(column(page, 'Todo')).toContainText('Stays');
  await expect(page).toHaveURL(/view=board$/);
  expect(changes).toBe(0);
});

test('the columns beyond the edge are in reach, and nobody is cut short', async ({
  page,
}) => {
  const key = await projectWith(page, [
    { title: 'Near', status: 'Backlog' },
    { title: 'Far', status: 'Canceled' },
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/projects/${key}/issues?view=board`);
  const far = card(page, `${key}-2`);
  await expect(far).not.toBeInViewport();
  await card(page, `${key}-1`).getByRole('link').focus();
  await page.keyboard.press('ArrowRight');
  await expect(far.getByRole('link')).toBeFocused();
  await expect(far).toBeInViewport({ ratio: 1 });
  const assignee = far.locator('.assignee');
  await expect(assignee).toHaveText('Unassigned');
  expect(
    await assignee.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test('a move after someone else changed the issue overwrites nothing', async ({
  page,
}) => {
  const key = await projectWith(page, [{ title: 'Shared', status: 'Todo' }]);
  await page.goto(`/projects/${key}/issues?view=board`);
  await expect(column(page, 'Todo')).toContainText('Shared');
  // Someone else finishes it while the board still shows version 1.
  await api(page, 'PATCH', `/issues/${key}-1`, {
    statusId: await statusId(page, key, 'Done'),
    expectedVersion: 1,
  });

  await card(page, `${key}-1`).getByRole('link').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(
    page.getByRole('status').filter({ hasText: 'changed meanwhile' }),
  ).toBeVisible();
  await expect(column(page, 'Done')).toContainText('Shared');
  await expect(column(page, 'In progress')).not.toContainText('Shared');
});

test('new issues are written one after another in the column they belong to', async ({
  page,
}) => {
  const key = await projectWith(page, [{ title: 'First', status: 'Todo' }]);
  await page.goto(`/projects/${key}/issues?view=board`);
  const add = page.getByRole('button', { name: 'New issue in In progress' });
  await add.click();
  const line = page.getByRole('textbox', { name: 'New issue in In progress' });
  await expect(line).toBeFocused();
  for (const [title, issue] of [
    ['Second', `${key}-2`],
    ['Third', `${key}-3`],
  ] as const) {
    await line.fill(title);
    await line.press('Enter');
    await expect(card(page, issue)).toContainText(title);
    await expect(line).toHaveValue('');
    await expect(line).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(line).toHaveCount(0);
  await expect(add).toBeFocused();

  await page.reload();
  await expect(column(page, 'In progress')).toContainText('Second');
  await expect(column(page, 'In progress')).toContainText('Third');
});

test('the board reflows at 320 px: the page does not scroll sideways', async ({
  page,
}) => {
  const key = await projectWith(page, [{ title: 'Narrow', status: 'Todo' }]);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/projects/${key}/issues?view=board`);
  await expect(column(page, 'Todo')).toBeVisible();
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

/** Theme families of packages/ui (`THEME_FAMILIES`), each checked in both modes. */
const THEME_FAMILIES = ['aqua', 'luminous', 'meadow', 'orchid'] as const;

for (const family of THEME_FAMILIES) {
  for (const mode of ['light', 'dark'] as const) {
    test(`the board meets WCAG AA in the ${family}-${mode} theme`, async ({
      page,
    }) => {
      const key = await projectWith(page, [
        { title: 'Contrast', status: 'Todo', priority: 'urgent' },
      ]);
      await page.evaluate(
        ([f, dark]) => {
          localStorage.setItem('vecThemeFamily', f);
          localStorage.setItem('tuiDark', String(dark));
        },
        [family, mode === 'dark'] as const,
      );
      await page.goto(`/projects/${key}/issues?view=board`);
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        `${family}-${mode}`,
      );
      const todo = column(page, 'Todo');
      await expect(todo).toContainText('Contrast');
      await page.mouse.move(5, 600);
      await settle(page);
      const checks: [string, Locator][] = [
        ['column title', todo.locator('h2')],
        ['count', todo.locator('.column-count')],
        ['key', todo.locator('.card .key')],
        ['priority', todo.locator('.priority')],
        ['title', todo.locator('.card-title')],
        ['assignee', todo.locator('.assignee')],
        ['empty column', column(page, 'Done').locator('.column-empty')],
        [
          'view switch',
          page
            .getByRole('group', { name: 'View' })
            .getByRole('button', { name: 'Board' }),
        ],
      ];
      for (const [what, target] of checks) {
        const ratio = await target.evaluate(measureContrast);
        expect(ratio, what).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
}
