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

/** Opens a property's menu and clicks the option with this label. */
async function pick(button: Locator, label: string): Promise<void> {
  await button.click();
  await button.page().getByRole('option', { name: label, exact: true }).click();
}

const row = (page: Page, name: string) =>
  panel(page).locator(`[data-status="${name}"]`);

/** Drags a status by its handle onto another one. */
async function drag(page: Page, name: string, onto: string): Promise<void> {
  const from = await row(page, name).locator('.handle').boundingBox();
  const to = await row(page, onto).boundingBox();
  if (!from || !to) throw new Error('not on screen');
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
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

  // Add "QA", a started status in the accent colour, in a line that stays for the next one; it goes
  // after the last started status.
  const live = panel(page).locator('p[aria-live]');
  await panel(page).getByRole('button', { name: 'Add status' }).click();
  const line = panel(page).getByRole('form', { name: 'Add status' });
  const name = line.getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  await pick(line.getByRole('button', { name: /^Type: / }), 'Started');
  await pick(line.getByRole('button', { name: /^Colour: / }), 'Accent');
  await name.fill('QA');
  await name.press('Enter');
  await expect(live).toHaveText('QA added');
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(line).toBeHidden();
  const withQa = [
    'Backlog',
    'Todo',
    'In progress',
    'In review',
    'QA',
    'Done',
    'Canceled',
  ];
  expect(await order(page)).toEqual(withQa);

  // Alt+arrows move the row that has focus, and focus stays on it.
  const qa = row(page, 'QA').getByRole('button', { name: 'QA', exact: true });
  await qa.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(live).toHaveText('QA moved to 6 of 7');
  await expect(qa).toBeFocused();
  // One press in the menu does the same, without dragging.
  await row(page, 'QA').getByRole('button', { name: 'Actions for QA' }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(live).toHaveText('QA moved to 5 of 7');
  expect(await order(page)).toEqual(withQa);

  // Dragged by its handle over "Todo", and back in place with the keyboard.
  await drag(page, 'QA', 'Todo');
  await expect(live).toHaveText('QA moved to 2 of 7');
  expect((await order(page))[1]).toBe('QA');
  await page.reload();
  await expect(panel(page).locator('.status-row')).toHaveCount(7);
  expect((await order(page))[1]).toBe('QA');
  await drag(page, 'QA', 'In review');
  await expect(live).toHaveText('QA moved to 5 of 7');

  // Rename Todo where it stands.
  await row(page, 'Todo')
    .getByRole('button', { name: 'Todo', exact: true })
    .click();
  const field = panel(page).getByRole('textbox', { name: 'Name' });
  await expect(field).toBeFocused();
  await field.fill('Ready');
  await field.press('Enter');
  await expect(live).toHaveText('Ready saved');

  // Delete In review: its issue moves to QA.
  await row(page, 'In review')
    .getByRole('button', { name: 'Actions for In review' })
    .click();
  await page.getByRole('menuitem', { name: 'Delete status' }).click();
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
          const icon = await row
            .locator('.status-name tui-icon')
            .evaluate(measureContrast);
          expect(icon, `${colour} icon`).toBeGreaterThanOrEqual(3);
          const name = await row
            .locator('.status-name .status-label-name')
            .evaluate(measureContrast);
          expect(name, `${colour} name`).toBeGreaterThanOrEqual(4.5);
        }
        const type = await panel(page)
          .locator('.status-type .status-label-name')
          .first()
          .evaluate(measureContrast);
        expect(type, 'type').toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
