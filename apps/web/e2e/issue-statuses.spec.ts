// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test';
import { measureContrast, settle } from './a11y';

/** A key no earlier run has taken: the stack keeps its data between runs. */
function freshKey(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let key = 'S';
  for (let i = 0; i < 7; i++) key += letters[Math.floor(Math.random() * 26)];
  return key;
}

async function api(
  page: Page,
  method: 'GET' | 'POST',
  path: string,
  data: object = {},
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

async function statusId(page: Page, key: string, name: string) {
  const { statuses } = (await api(
    page,
    'GET',
    `/projects/${key}/issue-statuses`,
  )) as { statuses: { id: string; name: string }[] };
  const found = statuses.find((s) => s.name === name);
  if (!found) throw new Error(`no status ${name} in ${key}`);
  return found.id;
}

/** A new project (the admin owns it), with issues in the given statuses, through the API. */
async function projectWith(
  page: Page,
  issues: { title: string; status: string }[] = [],
): Promise<string> {
  const key = freshKey();
  await page.goto('/projects');
  await api(page, 'POST', '/projects', {
    key,
    name: 'Statuses',
    description: '',
  });
  for (const { title, status } of issues) {
    await api(page, 'POST', `/projects/${key}/issues`, {
      title,
      statusId: await statusId(page, key, status),
    });
  }
  return key;
}

/** Opens a Taiga select and clicks the option with this label. */
async function choose(field: Locator, label: string): Promise<void> {
  await field.click();
  await field.page().getByRole('option', { name: label, exact: true }).click();
}

const panel = (page: Page) =>
  page.getByRole('region', { name: 'Issue statuses' });
const order = (page: Page) =>
  panel(page)
    .locator('.status-row')
    .evaluateAll((rows) =>
      rows.map((r) => (r as HTMLElement).dataset['status']),
    );

test('an owner adds, reorders from the keyboard, renames and deletes statuses; the board follows', async ({
  page,
}) => {
  const key = await projectWith(page, [
    { title: 'Under review', status: 'In review' },
  ]);
  await page.goto(`/projects/${key}`);
  await expect(panel(page).locator('.status-row')).toHaveCount(6);

  // Add "QA", a started status in the accent colour; it goes last.
  await panel(page).getByRole('button', { name: 'Add status' }).click();
  const dialog = page.getByRole('dialog', { name: 'New status' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('QA');
  await choose(dialog.getByRole('combobox', { name: 'Type' }), 'Started');
  await choose(dialog.getByRole('combobox', { name: 'Colour' }), 'Accent');
  await dialog.getByRole('button', { name: 'Add status' }).click();
  await expect(dialog).toBeHidden();
  expect((await order(page)).at(-1)).toBe('QA');

  // Two presses of Enter on "Move QA up" put it before Canceled and Done; focus stays on the button.
  const up = panel(page).getByRole('button', { name: 'Move QA up' });
  await up.focus();
  await page.keyboard.press('Enter');
  await expect(panel(page).locator('[aria-live]')).toHaveText(
    'QA moved to 6 of 7',
  );
  await expect(up).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page).locator('[aria-live]')).toHaveText(
    'QA moved to 5 of 7',
  );
  expect(await order(page)).toEqual([
    'Backlog',
    'Todo',
    'In progress',
    'In review',
    'QA',
    'Done',
    'Canceled',
  ]);

  // Rename Todo.
  await panel(page).getByRole('button', { name: 'Edit Todo' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit status' });
  await edit.getByRole('textbox', { name: 'Name' }).fill('Ready');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();

  // Delete In review: its issue moves to QA.
  await panel(page).getByRole('button', { name: 'Delete In review' }).click();
  const remove = page.getByRole('dialog', { name: 'Delete In review' });
  await choose(
    remove.getByRole('combobox', { name: 'Move its issues to' }),
    'QA',
  );
  await remove.getByRole('button', { name: 'Delete status' }).click();
  await expect(remove).toBeHidden();
  expect(await order(page)).toEqual([
    'Backlog',
    'Ready',
    'In progress',
    'QA',
    'Done',
    'Canceled',
  ]);

  // The board has a column per status in the project's order; the issue is in QA.
  await page.goto(`/projects/${key}/issues?view=board`);
  await expect(page.locator('.cards')).toHaveCount(6);
  const titles = await page
    .locator('.cards')
    .evaluateAll((lists) => lists.map((l) => l.getAttribute('aria-label')));
  expect(titles).toEqual([
    'Backlog',
    'Ready',
    'In progress',
    'QA',
    'Done',
    'Canceled',
  ]);
  const card = page.locator(`[data-issue="${key}-1"]`);
  await expect(
    page
      .getByRole('region', { name: /^QA/ })
      .locator(`[data-issue="${key}-1"]`),
  ).toBeVisible();
  // The card's picker shows the status with the icon of its type, not only its name.
  await expect(card.locator('.card-status vec-status-label')).toHaveText('QA');
  await expect(
    card.locator('.card-status vec-status-label tui-icon'),
  ).toBeVisible();

  // The issue's history keeps the deleted status's name.
  await page.goto(`/issues/${key}-1`);
  await expect(
    page.getByRole('region', { name: 'Status history' }),
  ).toContainText('In review → QA');
});

test('the status picker of the new issue dialog shows the icon and the name of each status', async ({
  page,
}) => {
  const key = await projectWith(page);
  await page.goto(`/projects/${key}/issues`);
  // An empty project offers it twice: in the header and in the empty state.
  await page.getByRole('button', { name: 'New issue' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New issue' });
  const status = dialog.getByRole('button', { name: /^Status: / });
  await expect(dialog.locator('vec-status-label').first()).toHaveText(
    'Backlog',
  );
  await status.click();
  const option = page.getByRole('option', { name: 'In progress', exact: true });
  await expect(option.locator('tui-icon')).toBeVisible();
  await option.click();
  await expect(dialog.locator('vec-status-label').first()).toHaveText(
    'In progress',
  );
});

/** Theme families of packages/ui (`THEME_FAMILIES`), each checked in both modes. */
const THEME_FAMILIES = ['aqua', 'luminous', 'meadow', 'orchid'] as const;
const COLORS = ['Grey', 'Blue', 'Amber', 'Green', 'Red', 'Accent'] as const;

test.describe('status colours', () => {
  /** A project with one status per colour, so every token is on screen. */
  async function colourful(page: Page): Promise<string> {
    const key = await projectWith(page);
    for (const [i, colour] of COLORS.entries()) {
      await api(page, 'POST', `/projects/${key}/issue-statuses`, {
        name: `Colour ${colour}`,
        type: 'started',
        color: ['neutral', 'info', 'warning', 'success', 'danger', 'accent'][i],
      });
    }
    return key;
  }

  for (const family of THEME_FAMILIES) {
    for (const mode of ['light', 'dark'] as const) {
      test(`status icons keep 3:1 and names 4.5:1 in the ${family}-${mode} theme`, async ({
        page,
      }) => {
        const key = await colourful(page);
        await page.evaluate(
          ([f, dark]) => {
            localStorage.setItem('vecThemeFamily', f);
            localStorage.setItem('tuiDark', String(dark));
          },
          [family, mode === 'dark'] as const,
        );
        await page.goto(`/projects/${key}`);
        await expect(page.locator('html')).toHaveAttribute(
          'data-theme',
          `${family}-${mode}`,
        );
        await expect(panel(page).locator('.status-row')).toHaveCount(12);
        await page.mouse.move(5, 600);
        await settle(page);
        for (const colour of COLORS) {
          const row = panel(page).locator(`[data-status="Colour ${colour}"]`);
          const icon = await row.locator('tui-icon').evaluate(measureContrast);
          expect(icon, `${colour} icon`).toBeGreaterThanOrEqual(3);
          const name = await row
            .locator('.status-label-name')
            .evaluate(measureContrast);
          expect(name, `${colour} name`).toBeGreaterThanOrEqual(4.5);
        }
        const type = await panel(page)
          .locator('.status-type')
          .first()
          .evaluate(measureContrast);
        expect(type, 'type').toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
