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
  method: 'POST' | 'PATCH',
  path: string,
  data: object,
) {
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === 'XSRF-TOKEN',
  );
  const reply = await page.request.fetch(`/api${path}`, {
    method,
    data,
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': cookie?.value ?? '',
    },
  });
  expect(reply.ok(), `${method} ${path}`).toBe(true);
  return reply.json();
}

/** A project with issues `<KEY>-1` … in the given statuses, through the API. */
async function projectWith(
  page: Page,
  issues: { title: string; status?: string; priority?: string }[],
): Promise<string> {
  const key = freshKey();
  await page.goto('/projects');
  await api(page, 'POST', '/projects', { key, name: 'Board', description: '' });
  for (const issue of issues) {
    await api(page, 'POST', `/projects/${key}/issues`, issue);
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
    { title: 'Planned', status: 'todo' },
    { title: 'Doing', status: 'in_progress' },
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
    { title: 'By keyboard', status: 'todo' },
    { title: 'By mouse', status: 'todo' },
    { title: 'By picker', status: 'todo' },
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

  // The picker on the card: one press, no dragging (WCAG 2.5.7).
  const picker = card(page, `${key}-3`).getByRole('combobox', {
    name: `Status of ${key}-3`,
  });
  await picker.click();
  reply = patched(page);
  await page.getByRole('option', { name: 'In review' }).click();
  expect((await reply).status()).toBe(200);
  await expect(column(page, 'In review')).toContainText('By picker');

  await page.reload();
  await expect(column(page, 'In progress')).toContainText('By keyboard');
  await expect(column(page, 'Backlog')).toContainText('By mouse');
  await expect(column(page, 'In review')).toContainText('By picker');
});

test('a move after someone else changed the issue overwrites nothing', async ({
  page,
}) => {
  const key = await projectWith(page, [{ title: 'Shared', status: 'todo' }]);
  await page.goto(`/projects/${key}/issues?view=board`);
  await expect(column(page, 'Todo')).toContainText('Shared');
  // Someone else finishes it while the board still shows version 1.
  await api(page, 'PATCH', `/issues/${key}-1`, {
    status: 'done',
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

test('the board reflows at 320 px: the page does not scroll sideways', async ({
  page,
}) => {
  const key = await projectWith(page, [{ title: 'Narrow', status: 'todo' }]);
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
        { title: 'Contrast', status: 'todo', priority: 'urgent' },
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
