// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test';
import { measureContrast, settle } from './a11y';
import { pickTheme } from './theme';

/** Opens a menu (a chip or a Taiga select), unless it is open, and clicks the option with this label. */
async function choose(field: Locator, label: string): Promise<void> {
  const option = field.page().getByRole('option', { name: label, exact: true });
  // A shortcut (S, P, A) may have opened the list already; a click would close it.
  if (!(await option.isVisible())) await field.click();
  await option.click();
}

/** A property's chip in the quick create window, by the property's name ("Status"). */
const chip = (dialog: Locator, property: string) =>
  dialog.getByRole('button', { name: new RegExp(`^${property}(:|$)`) });

/** A key no earlier run has taken: the stack keeps its data between runs. */
function freshKey(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let key = 'I';
  for (let i = 0; i < 7; i++) key += letters[Math.floor(Math.random() * 26)];
  return key;
}

/** A project of the admin's, through the API (the project screens have their own spec). */
async function createProject(page: Page, name: string): Promise<string> {
  const key = freshKey();
  await page.goto('/projects');
  const reply = await page.request.post('/api/projects', {
    data: { key, name, description: '' },
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': await xsrf(page),
    },
  });
  expect(reply.status()).toBe(201);
  return key;
}

async function createIssue(
  page: Page,
  key: string,
  issue: {
    title: string;
    description?: string;
    /** A status of the project, by name. */
    status?: string;
    priority?: string;
  },
): Promise<void> {
  const { status, ...rest } = issue;
  const reply = await page.request.post(`/api/projects/${key}/issues`, {
    data: {
      ...rest,
      ...(status && { statusId: await statusId(page, key, status) }),
    },
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': await xsrf(page),
    },
  });
  expect(reply.status()).toBe(201);
}

/** The id of the project's status with this name (VX-130). */
async function statusId(page: Page, key: string, name: string) {
  const reply = await page.request.get(`/api/projects/${key}/issue-statuses`);
  expect(reply.status()).toBe(200);
  const { statuses } = (await reply.json()) as {
    statuses: { id: string; name: string }[];
  };
  const found = statuses.find((s) => s.name === name);
  if (!found) throw new Error(`no status ${name} in ${key}`);
  return found.id;
}

async function xsrf(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === 'XSRF-TOKEN',
  );
  if (!cookie) throw new Error('no XSRF-TOKEN cookie');
  return cookie.value;
}

/** The rows of the list, whichever group they are in. */
const rows = (page: Page) =>
  page.locator('vec-issue-list').getByRole('listitem');

test('a member creates issues from the keyboard, the button and the palette', async ({
  page,
}) => {
  const key = await createProject(page, 'Create flow');
  await page.goto(`/projects/${key}`);
  await page
    .locator('main')
    .getByRole('link', { name: 'Issues', exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/projects/${key}/issues$`));
  await expect(page).toHaveTitle(`${key} issues · Vectora OS`);
  await expect(
    page.getByRole('heading', { name: 'No issues yet' }),
  ).toBeVisible();
  // The sidebar files the page under Issues.
  await expect(
    page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Issues' }),
  ).toHaveAttribute('aria-current', 'page');

  // C opens the dialog with the title focused; Ctrl+Enter creates.
  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('c');
  const dialog = page.getByRole('dialog', { name: 'New issue' });
  const title = dialog.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  await title.fill('Write the onboarding guide');
  await choose(chip(dialog, 'Status'), 'Todo');
  await choose(chip(dialog, 'Priority'), 'High');
  await title.press('Control+Enter');
  await expect(dialog).toBeHidden();

  const first = rows(page).filter({ hasText: `${key}-1` });
  await expect(first).toContainText('Todo');
  await expect(first).toContainText('High');
  await expect(first).toContainText('Unassigned');
  // Focus lands on the new issue, so the list keys act on it at once.
  await expect(
    first.getByRole('link', { name: 'Write the onboarding guide' }),
  ).toBeFocused();

  // An empty title is refused in place, with the message tied to the field.
  const button = page.getByRole('button', { name: /^New issue( C)?$/ });
  await button.click();
  await dialog.getByRole('button', { name: 'Create issue' }).click();
  await expect(title).toBeFocused();
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(title).toHaveAccessibleDescription(/Required/);
  // Escape closes it and focus goes back to the button.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();

  // The palette offers the same action, with its key.
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByLabel('Type a command').fill('new issue');
  await expect(palette.getByRole('option').first()).toContainText(
    `New issue in ${key}`,
  );
  await page.keyboard.press('Enter');
  await expect(title).toBeFocused();
  await title.fill('Second issue');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText(`${key}-2`);
  await expect(rows(page).first()).toContainText('Backlog');
});

test('a draft outlives the page, and "Create more" makes a run of issues', async ({
  page,
}) => {
  const key = await createProject(page, 'Drafts');
  /** C on the list, once the page is ready for it. */
  async function openNewIssue(page: Page): Promise<void> {
    await expect(
      page.getByRole('heading', { name: /^Issues$/ }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /^New issue( C)?$/ }).first(),
    ).toBeEnabled();
    await page.getByRole('main').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('c');
    await expect(page.getByRole('dialog', { name: 'New issue' })).toBeVisible();
  }
  await page.goto(`/projects/${key}/issues`);
  await openNewIssue(page);
  const dialog = page.getByRole('dialog', { name: 'New issue' });
  const title = dialog.getByRole('textbox', { name: 'Title' });
  await title.fill('Half written');
  await choose(chip(dialog, 'Priority'), 'High');
  await expect(dialog.getByText('Draft restored.')).toHaveCount(0);

  // Another page and a reload lose nothing, and the dialog says it brought the draft back.
  await page.keyboard.press('Escape');
  await page.goto('/documents');
  await page.goto(`/projects/${key}/issues`);
  await page.reload();
  await openNewIssue(page);
  await expect(title).toHaveValue('Half written');
  await expect(chip(dialog, 'Priority')).toHaveAccessibleName('Priority: High');
  await expect(dialog.getByText('Draft restored.')).toBeVisible();

  // Discard starts over, with the title focused.
  await dialog.getByRole('button', { name: 'Discard draft' }).click();
  await expect(title).toHaveValue('');
  await expect(title).toBeFocused();
  await expect(dialog.getByText('Draft restored.')).toHaveCount(0);

  // "Create more": each issue is created and the dialog stays, empty, for the next.
  await dialog.getByRole('switch', { name: 'Create more' }).check();
  for (const name of ['First of a run', 'Second of a run']) {
    await title.fill(name);
    await title.press('Control+Enter');
    await expect(title).toHaveValue('');
    await expect(title).toBeFocused();
  }
  await expect(
    dialog.locator('.visually-hidden[aria-live="polite"]'),
  ).toHaveText(`${key}-2 created`);
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(2);

  // Nothing is kept once created: the next dialog opens empty.
  await page.reload();
  await openNewIssue(page);
  await expect(title).toHaveValue('');
  await expect(dialog.getByText('Draft restored.')).toHaveCount(0);
});

test('the status filter lives in the URL and survives a reload', async ({
  page,
}) => {
  const key = await createProject(page, 'Filter');
  await createIssue(page, key, { title: 'Planned', status: 'Todo' });
  await createIssue(page, key, { title: 'Shipped', status: 'Done' });
  const todo = await statusId(page, key, 'Todo');
  const done = await statusId(page, key, 'Done');
  await createIssue(page, key, { title: 'Someday' });
  await page.goto(`/projects/${key}/issues`);
  await expect(rows(page)).toHaveCount(3);

  const filters = page.getByRole('group', { name: 'Filter by status' });
  await filters.getByRole('button', { name: 'Todo' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${key}/issues\\?status=${todo}$`),
  );
  await expect(rows(page)).toHaveCount(1);
  await filters.getByRole('button', { name: 'Done' }).click();
  await expect(page).toHaveURL(new RegExp(`status=${todo}(%2C|,)${done}$`));
  await expect(rows(page)).toHaveCount(2);
  await expect(filters.getByRole('button', { name: 'Done' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.reload();
  await expect(rows(page)).toHaveCount(2);
  // In the project's order of statuses.
  await expect(rows(page)).toContainText(['Planned', 'Shipped']);

  await page.goBack();
  await expect(rows(page)).toHaveCount(1);

  await filters.getByRole('button', { name: 'Canceled' }).click();
  await filters.getByRole('button', { name: 'Todo' }).click();
  await expect(
    page.getByRole('heading', { name: 'No issues match the filters' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).first().click();
  await expect(page).toHaveURL(new RegExp(`/projects/${key}/issues$`));
  await expect(rows(page)).toHaveCount(3);
});

test('the issues list works from the keyboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const key = await createProject(page, 'Keyboard list');
  for (const title of ['One', 'Two', 'Three']) {
    await createIssue(page, key, { title });
  }
  await page.goto(`/projects/${key}/issues`);

  const links = rows(page).getByRole('link');
  await links.first().focus();
  await page.keyboard.press('j');
  await expect(links.nth(1)).toBeFocused();
  await page.keyboard.press('x');
  await page.keyboard.press('Shift+j');
  const bar = page.getByRole('region', { name: 'Selection' });
  await expect(bar).toContainText('2 selected');
  await bar.getByRole('button', { name: 'Copy keys' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${key}-2, ${key}-1`,
  );
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
});

test('the list is grouped by status; groups fold, and new issues are written in them', async ({
  page,
}) => {
  const key = await createProject(page, 'Groups');
  await createIssue(page, key, { title: 'Later' });
  await createIssue(page, key, { title: 'Now', status: 'In progress' });
  await page.goto(`/projects/${key}/issues`);
  const list = page.locator('vec-issue-list');
  await expect(list.getByRole('heading', { level: 2 })).toHaveText([
    /Backlog\s*1/,
    /Todo\s*0/,
    /In progress\s*1/,
    /In review\s*0/,
    /Done\s*0/,
    /Canceled\s*0/,
  ]);

  // j goes from the last row of a group to the first of the next.
  await rows(page).getByRole('link', { name: 'Later' }).focus();
  await page.keyboard.press('j');
  await expect(rows(page).getByRole('link', { name: 'Now' })).toBeFocused();

  await list.getByRole('button', { name: 'New issue in Todo' }).click();
  const line = list.getByRole('textbox', { name: 'New issue in Todo' });
  await expect(line).toBeFocused();
  await line.fill('Next');
  await line.press('Enter');
  const todo = page.getByRole('list', { name: 'Todo' });
  await expect(todo).toContainText('Next');
  await expect(line).toBeFocused();
  await page.keyboard.press('Escape');

  // Folds from the keyboard, and says so.
  const heading = list.getByRole('button', { name: /^Todo/ });
  await heading.focus();
  await page.keyboard.press('Enter');
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await expect(todo).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(todo).toContainText('Next');
});

test('F filters by any value, with counts; the filters live in the URL and on the board', async ({
  page,
}) => {
  const key = await createProject(page, 'Finder');
  await createIssue(page, key, { title: 'Fire', priority: 'urgent' });
  await createIssue(page, key, {
    title: 'Smoke',
    priority: 'urgent',
    status: 'Todo',
  });
  await createIssue(page, key, { title: 'Later', priority: 'low' });
  await page.goto(`/projects/${key}/issues`);
  await expect(rows(page)).toHaveCount(3);

  await page.keyboard.press('f');
  const field = page.getByRole('combobox', { name: 'Filter by…' });
  await expect(field).toBeFocused();
  await page.keyboard.type('urg');
  const options = page.getByRole('option');
  await expect(options).toHaveCount(1);
  await expect(options).toHaveText(/Priority\s*›\s*Urgent\s*2/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/issues\?priority=urgent$/);
  await expect(rows(page)).toHaveCount(2);
  await expect(options).toHaveAttribute('aria-selected', 'true');

  // It stays open: another filter narrows further, and the counts follow.
  await field.fill('todo');
  await expect(options).toHaveText(/Status\s*›\s*Todo\s*1/);
  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Filter/ })).toBeFocused();

  await page.reload();
  await expect(rows(page)).toHaveText([/Smoke/]);
  await page.getByRole('button', { name: 'Board' }).click();
  await expect(page).toHaveURL(/view=board/);
  await expect(page.locator('.card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('.card')).toHaveCount(3);
});

test('S, P and A change all the selected issues; one changed meanwhile stays selected', async ({
  page,
}) => {
  const key = await createProject(page, 'Bulk');
  for (const title of ['One', 'Two', 'Three']) {
    await createIssue(page, key, { title });
  }
  await page.goto(`/projects/${key}/issues`);
  const link = (title: string) => rows(page).getByRole('link', { name: title });
  await link('Three').focus();
  await page.keyboard.press('x');
  await page.keyboard.press('Shift+j');
  await page.keyboard.press('Shift+j');
  const bar = page.getByRole('region', { name: 'Selection' });
  await expect(bar).toContainText('3 selected');

  // Someone else changes one of them while the list shows its first version.
  const other = await page.request.patch(`/api/issues/${key}-2`, {
    data: { title: 'Two, renamed', expectedVersion: 1 },
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': await xsrf(page),
    },
  });
  expect(other.status()).toBe(200);

  await page.keyboard.press('s');
  await expect(
    page.getByRole('combobox', { name: 'Change status…' }),
  ).toBeFocused();
  await page.keyboard.type('todo');
  await page.keyboard.press('Enter');
  await expect(bar).toContainText('2 changed, 1 conflict');
  await expect(bar).toContainText('1 selected');
  const todo = page.getByRole('list', { name: 'Todo' });
  await expect(todo.getByRole('listitem')).toHaveCount(2);
  // The one left shows its latest state; the same choice again changes it.
  await expect(link('Two, renamed')).toBeVisible();
  // The first menu has finished closing.
  await expect(page.getByRole('option')).toHaveCount(0);
  await bar.getByRole('button', { name: /^Status/ }).click();
  await page.getByRole('option', { name: /^Todo/ }).click();
  await expect(todo.getByRole('listitem')).toHaveCount(3);
  await expect(bar).toBeHidden();

  // With nothing selected the key is about the issue in focus.
  await link('One').focus();
  await page.keyboard.press('p');
  await expect(
    page.getByRole('combobox', { name: 'Set priority…' }),
  ).toBeFocused();
  await page.keyboard.type('urg');
  await page.keyboard.press('Enter');
  await expect(
    rows(page).filter({ hasText: 'One' }).getByText('Urgent'),
  ).toBeVisible();
  await expect(bar).toBeHidden();
  await expect(link('One')).toBeFocused();
});

test('the palette is about the issue in focus, on the list and on its page', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const key = await createProject(page, 'Palette');
  await createIssue(page, key, { title: 'Other' });
  await createIssue(page, key, { title: 'Mine' });
  await page.goto(`/projects/${key}/issues`);
  await rows(page).getByRole('link', { name: 'Mine' }).focus();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.locator('.subject')).toHaveText(
    new RegExp(`${key}-2\\s*Mine`),
  );
  await expect(palette.getByLabel('Type a command')).toBeFocused();
  await page.keyboard.type('prio');
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: 'Urgent' }).click();
  await expect(
    rows(page).filter({ hasText: 'Mine' }).getByText('Urgent'),
  ).toBeVisible();

  await page.goto(`/issues/${key}-1`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Other');
  await page.keyboard.press('Control+k');
  await expect(palette.locator('.subject')).toContainText(`${key}-1`);
  await palette.getByRole('option', { name: 'Copy key' }).click();
  await expect(palette).toBeHidden();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${key}-1`,
  );
  // Backspace lets the issue go: what is left is not about it.
  await page.keyboard.press('Control+k');
  await expect(palette.getByLabel('Type a command')).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(palette.locator('.subject')).toHaveCount(0);
  await expect(palette.getByRole('option', { name: 'Copy key' })).toHaveCount(
    0,
  );
});

for (const mode of ['light', 'dark'] as const) {
  test(`the palette finds issues and documents, ${mode} theme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: mode });
    const key = await createProject(page, 'Search');
    const word = `w${key.toLowerCase()}`;
    await createIssue(page, key, { title: `Fix ${word} now` });
    const reply = await page.request.post(`/api/projects/${key}/documents`, {
      data: { title: `Guide to ${word}`, body: '' },
      headers: {
        'Idempotency-Key': crypto.randomUUID(),
        'X-XSRF-TOKEN': await xsrf(page),
      },
    });
    expect(reply.status()).toBe(201);

    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    const field = palette.getByLabel('Search or type a command');
    await expect(field).toBeFocused();
    await field.fill(word);
    await expect(palette.getByRole('option')).toHaveText([
      new RegExp(`${key}-1\\s*Fix ${word} now`),
      new RegExp(`Guide to ${word}`),
    ]);
    await expect(
      palette.getByRole('group', { name: 'Documents' }).getByRole('option'),
    ).toHaveCount(1);
    await settle(page);
    for (const part of ['.command-key', '.command-label']) {
      expect(
        await palette.locator(part).first().evaluate(measureContrast),
        part,
      ).toBeGreaterThanOrEqual(4.5);
    }
    await page.setViewportSize({ width: 320, height: 640 });
    expect(
      await palette.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(0);

    await field.fill(`no${word}`);
    await expect(palette.getByRole('status')).toContainText(
      `Nothing found for “no${word}”`,
    );
    // By key, with Enter right after typing.
    await field.fill(`${key}-1`);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/issues/${key}-1$`));
  });
}

test('the issues screen switches between projects without leaving it', async ({
  page,
}) => {
  const first = await createProject(page, 'Switch one');
  const second = await createProject(page, 'Switch two');
  await createIssue(page, second, { title: 'In the second' });
  await page.goto(`/projects/${first}/issues`);
  const trigger = page.getByRole('button', { name: /^Project: / });
  await expect(trigger).toHaveText(new RegExp(`${first}\\s*Switch one`));

  // From the keyboard: open, choose, and focus is back on the button.
  await trigger.focus();
  await page.keyboard.press('Enter');
  const option = page.getByRole('menuitemradio', { name: second });
  await expect(
    page.getByRole('menuitemradio', { name: first }),
  ).toHaveAttribute('aria-checked', 'true');
  await option.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/projects/${second}/issues$`));
  await expect(rows(page)).toHaveCount(1);
  await expect(trigger).toHaveText(new RegExp(`${second}\\s*Switch two`));
  await expect(trigger).toBeFocused();

  await page.getByRole('link', { name: `Open project ${second}` }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${second}$`));
});

test('Issues shows all projects at once; filters narrow it down and live in the URL', async ({
  page,
}) => {
  const first = await createProject(page, 'All one');
  const second = await createProject(page, 'All two');
  await createIssue(page, first, { title: 'Urgent one', priority: 'urgent' });
  await createIssue(page, second, { title: 'Calm two', status: 'Done' });
  // Having just opened a project changes nothing.
  await page.goto(`/projects/${first}/issues`);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Issues' })
    .click();
  await expect(page).toHaveURL(/\/issues$/);
  const one = rows(page).filter({ hasText: `${first}-1` });
  const two = rows(page).filter({ hasText: `${second}-1` });
  await expect(one).toBeVisible();
  await expect(two).toBeVisible();

  const filters = page.getByRole('group', { name: 'Filters' });
  const option = (name: string) =>
    page.getByRole('menuitemcheckbox', { name, exact: true });
  await filters.getByRole('button', { name: 'Project' }).click();
  await option(`${first} · All one`).click();
  await expect(two).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`project=${first}$`));
  // The menu stays open for another value.
  await option(`${second} · All two`).click();
  await expect(rows(page)).toHaveCount(2);
  await page.keyboard.press('Escape');

  await filters.getByRole('button', { name: 'Status' }).click();
  // Values carry the icons and colours they have in the rows.
  const colourOf = (locator: Locator) =>
    locator.evaluate((el) => getComputedStyle(el).color);
  const doneIcon = option('Done').locator('.option-icon');
  await expect(doneIcon).toHaveClass(/status_success/);
  expect(await colourOf(doneIcon)).not.toBe(
    await colourOf(option('Backlog').locator('.option-icon')),
  );
  await option('Done').click();
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(1);
  await expect(two).toBeVisible();
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(two).toBeVisible();

  await filters.getByRole('button', { name: 'Priority' }).click();
  const urgent = option('Urgent').locator('vec-priority-icon');
  await expect(urgent).toHaveClass(/priority_urgent/);
  expect(await colourOf(urgent)).not.toBe(
    await colourOf(option('High').locator('vec-priority-icon')),
  );
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\/issues$/);
  await expect(one).toBeVisible();
});

test('Issues sorts by the column pressed, both ways, and keeps it in the address', async ({
  page,
}) => {
  const key = await createProject(page, 'Sorting');
  await createIssue(page, key, { title: 'Bravo', priority: 'low' });
  await createIssue(page, key, { title: 'alpha', priority: 'urgent' });
  await createIssue(page, key, { title: 'Charlie', priority: 'none' });
  await page.goto(`/issues?project=${key}`);
  const keys = page.locator('li.issue .issue-key');
  await expect(keys).toHaveText([`${key}-3`, `${key}-2`, `${key}-1`]);
  const columns = page.getByRole('group', { name: 'Sort by' });

  await columns.getByRole('button', { name: /^Priority/ }).click();
  await expect(page).toHaveURL(/sort=priority/);
  await expect(keys).toHaveText([`${key}-2`, `${key}-1`, `${key}-3`]);
  await columns.getByRole('button', { name: /^Title/ }).click();
  await expect(keys).toHaveText([`${key}-2`, `${key}-1`, `${key}-3`]);
  await columns.getByRole('button', { name: /^Title/ }).click();
  await expect(page).toHaveURL(/sort=-title/);
  await expect(keys).toHaveText([`${key}-3`, `${key}-1`, `${key}-2`]);
  await expect(
    columns.getByRole('button', { name: /^Title.*sorted descending/ }),
  ).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await expect(keys).toHaveText([`${key}-3`, `${key}-1`, `${key}-2`]);
});

test('a long filter and the project picker are searched by words', async ({
  page,
}) => {
  const keys: string[] = [];
  for (let i = 0; i < 11; i++)
    keys.push(await createProject(page, `Many ${i}`));
  const wanted = keys[7] ?? '';
  await page.goto('/issues');
  await page.getByRole('button', { name: /^Project/ }).click();
  const search = page.getByRole('searchbox', { name: 'Search' });
  await expect(search).toBeFocused();
  await search.fill(wanted.toLowerCase());
  await expect(page.getByRole('menuitemcheckbox')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await expect(
    page.getByRole('menuitemcheckbox', { name: `${wanted} · Many 7` }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`project=${wanted}`));
  await page.keyboard.press('Escape');

  // A new issue asks for its project: the list is long, so it has a search too.
  await page.goto('/issues');
  await page.getByRole('button', { name: /^New issue( C)?$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'New issue' });
  await chip(dialog, 'Project').click();
  await page
    .getByRole('combobox', { name: 'Choose a project…' })
    .fill(`many 7 ${wanted.toLowerCase()}`);
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.getByRole('option').click();
  await expect(chip(dialog, 'Project')).toHaveAccessibleName(
    new RegExp(`^Project: ${wanted}`),
  );
});

test('a new issue from Issues asks which project it goes to', async ({
  page,
}) => {
  const key = await createProject(page, 'Chosen');
  await page.goto('/issues');
  await expect(
    page.getByRole('button', { name: /^New issue( C)?$/ }),
  ).toBeVisible();
  await page.keyboard.press('c');
  const dialog = page.getByRole('dialog', { name: 'New issue' });
  const title = dialog.getByRole('textbox', { name: 'Title' });
  await title.fill('Goes to the chosen one');
  await title.press('Enter');
  // The project's menu opens, and its chip says what is missing.
  await expect(
    page.getByRole('combobox', { name: 'Choose a project…' }),
  ).toBeFocused();
  await expect(chip(dialog, 'Project')).toHaveAccessibleDescription(/Required/);

  await choose(chip(dialog, 'Project'), `${key} · Chosen`);
  await expect(chip(dialog, 'Status')).toHaveAccessibleName('Status: Backlog');
  await dialog.getByRole('button', { name: 'Create issue' }).click();
  await expect(dialog).toBeHidden();
  const row = rows(page).filter({ hasText: `${key}-1` });
  await expect(row).toContainText('Goes to the chosen one');
  await expect(row.getByRole('link')).toBeFocused();
});

test('the issues of all projects fit 320 px and their filters meet WCAG AA', async ({
  page,
}) => {
  const key = await createProject(page, 'Narrow all');
  await createIssue(page, key, { title: 'Narrow' });
  await page.goto(`/issues?project=${key}&status=backlog`);
  await expect(rows(page)).toHaveCount(1);
  await settle(page);
  for (const chip of await page.locator('.filters button').all()) {
    expect(await chip.evaluate(measureContrast)).toBeGreaterThanOrEqual(4.5);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

test('on a wide screen the list uses the whole width, the issue text a readable line', async ({
  page,
}) => {
  const key = await createProject(page, 'Wide');
  await createIssue(page, key, {
    title: 'Wide',
    description: 'word '.repeat(200),
  });
  await page.setViewportSize({ width: 1800, height: 900 });
  await page.goto(`/projects/${key}/issues`);
  const list = page.getByRole('list', { name: 'Backlog' });
  await expect(list).toBeVisible();
  // Wider than the old 64rem (1024 px) cap.
  expect((await list.boundingBox())?.width ?? 0).toBeGreaterThan(1100);

  await page.goto(`/issues/${key}-1`);
  const text = page
    .getByRole('region', { name: 'Description' })
    .locator('vec-markdown');
  await expect(text).toBeVisible();
  const { width, ch } = await text.evaluate((el) => {
    const probe = document.createElement('span');
    probe.style.inlineSize = '1ch';
    probe.style.display = 'inline-block';
    el.append(probe);
    const ch = probe.getBoundingClientRect().width;
    probe.remove();
    return { width: el.getBoundingClientRect().width, ch };
  });
  expect(width).toBeLessThanOrEqual(72 * ch + 1);
});

test('the selection bar fits at 320 px, in the longest language', async ({
  page,
}) => {
  const key = await createProject(page, 'Narrow bar');
  await createIssue(page, key, { title: 'Selected' });
  await page.addInitScript(() => localStorage.setItem('vecLocale', 'ru'));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/projects/${key}/issues`);
  await rows(page).getByRole('link').focus();
  await page.keyboard.press('x');
  const bar = page.getByRole('region', { name: 'Выбранное' });
  await expect(bar).toBeVisible();
  for (const button of await bar.getByRole('button').all()) {
    await expect(button).toBeInViewport({ ratio: 1 });
  }
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

test('the issues screen reflows at 320 px without horizontal scrolling', async ({
  page,
}) => {
  const key = await createProject(page, 'Narrow');
  await createIssue(page, key, {
    title: 'A rather long title that has to wrap on a narrow phone screen',
    priority: 'urgent',
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/projects/${key}/issues`);
  await expect(rows(page)).toHaveCount(1);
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
    test(`the issues list meets WCAG AA in the ${family}-${mode} theme`, async ({
      page,
    }) => {
      const key = await createProject(page, 'Contrast check');
      await createIssue(page, key, {
        title: 'In progress, urgent',
        status: 'In progress',
        priority: 'urgent',
      });
      await page.evaluate(
        ([f, dark]) => {
          localStorage.setItem('vecThemeFamily', f);
          localStorage.setItem('tuiDark', String(dark));
        },
        [family, mode === 'dark'] as const,
      );
      const started = await statusId(page, key, 'In progress');
      await page.goto(`/projects/${key}/issues?status=${started}`);
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        `${family}-${mode}`,
      );
      const row = rows(page).first();
      await expect(row).toBeVisible();
      await page.mouse.move(5, 600);
      await settle(page);

      const filters = page.getByRole('group', { name: 'Filter by status' });
      const text: [string, Locator][] = [
        ['key', row.locator('.issue-key')],
        ['status', row.locator('.status-label')],
        ['title', row.getByRole('link')],
        ['priority', row.locator('.priority-label')],
        ['assignee', row.locator('.assignee')],
        ['updated', row.locator('.updated')],
        ['filter', filters.getByRole('button', { name: 'Todo' })],
        [
          'pressed filter',
          filters.getByRole('button', { name: 'In progress' }),
        ],
        ['project', page.locator('vec-project-switch .name')],
        ['project key', page.locator('vec-project-switch .key')],
      ];
      for (const [what, target] of text) {
        const ratio = await target.evaluate(measureContrast);
        expect(ratio, what).toBeGreaterThanOrEqual(4.5);
      }
      // Icons that carry meaning: 3:1 against the row (WCAG 1.4.11). An icon is a mask painted in
      // its colour, so a text probe in that colour stands in for it.
      for (const [what, icon] of [
        ['status icon', row.locator('.status tui-icon')],
        ['priority icon', row.locator('.priority vec-priority-icon')],
      ] as const) {
        await icon.evaluate((el) => {
          const probe = document.createElement('span');
          probe.className = 'e2e-probe';
          probe.textContent = 'x';
          probe.style.color = getComputedStyle(el).color;
          el.parentElement?.append(probe);
        });
        const probe = row.locator('.e2e-probe');
        const ratio = await probe.evaluate(measureContrast);
        await probe.evaluate((el) => el.remove());
        expect(ratio, what).toBeGreaterThanOrEqual(3);
      }
      // Every priority's colour, not only the one on screen: the same probe, painted by each token.
      for (const priority of ['urgent', 'high', 'medium', 'low']) {
        await row.locator('.priority').evaluate((el, name) => {
          const probe = document.createElement('span');
          probe.className = 'e2e-probe';
          probe.textContent = 'x';
          probe.style.color = `var(--color-priority-${name})`;
          el.append(probe);
        }, priority);
        const probe = row.locator('.e2e-probe');
        const ratio = await probe.evaluate(measureContrast);
        await probe.evaluate((el) => el.remove());
        expect(ratio, `${priority} priority icon`).toBeGreaterThanOrEqual(3);
      }
    });
  }
}

test('the quick create window: near the top, chips with S and P, readable in both themes', async ({
  page,
}) => {
  const key = await createProject(page, 'Quick');
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const mode of ['Light', 'Dark'] as const) {
    await page.goto(`/projects/${key}/issues`);
    await pickTheme(page, { mode });
    await page
      .getByRole('button', { name: /^New issue( C)?$/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: 'New issue' });
    const title = dialog.getByRole('textbox', { name: 'Title' });
    await expect(title).toBeFocused();

    // 640–720 px wide, in the upper part of the screen.
    const box = await page.locator('tui-dialog').boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(640);
    expect(box?.width).toBeLessThanOrEqual(720);
    expect(box?.y).toBeLessThan(900 * 0.2);
    // The title has no frame, and is 20 px / 600.
    const look = await title.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.borderTopWidth, style.fontSize, style.fontWeight];
    });
    expect(look).toEqual(['0px', '20px', '600']);

    // S and P open the chips' menus once focus leaves the text.
    await title.fill(`Quick in ${mode}`);
    await chip(dialog, 'Status').focus();
    await page.keyboard.press('p');
    const priority = page.getByRole('combobox', { name: 'Set priority…' });
    await expect(priority).toBeFocused();
    await page.keyboard.press('2');
    await expect(chip(dialog, 'Priority')).toHaveAccessibleName(
      'Priority: High',
    );
    await expect(chip(dialog, 'Priority')).toBeFocused();
    await page.keyboard.press('s');
    await expect(
      page.getByRole('combobox', { name: 'Change status…' }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(
      page.getByRole('combobox', { name: 'Change status…' }),
    ).toHaveCount(0);
    // A and 1: the first person of the project, here the one who created it.
    await expect(chip(dialog, 'Assignee')).toHaveAccessibleName(
      'Assignee: Unassigned',
    );
    await chip(dialog, 'Assignee').focus();
    await page.keyboard.press('a');
    await expect(
      page.getByRole('combobox', { name: 'Assign to…' }),
    ).toBeFocused();
    await page.keyboard.press('1');
    await expect(chip(dialog, 'Assignee')).toHaveAccessibleName(
      /^Assignee: .+@/,
    );

    // Text and chips meet WCAG AA (4.5:1) against what is painted behind them.
    await settle(page);
    for (const element of [
      dialog.locator('.crumbs .key'),
      dialog.locator('.heading'),
      title,
      chip(dialog, 'Status'),
      chip(dialog, 'Priority'),
      dialog.locator('.hint'),
    ]) {
      expect(await element.evaluate(measureContrast)).toBeGreaterThanOrEqual(
        4.5,
      );
    }

    await title.press('Control+Enter');
    await expect(dialog).toBeHidden();
    const row = rows(page).filter({ hasText: `Quick in ${mode}` });
    await expect(row).toContainText('High');
    // Created assigned.
    await expect(row).not.toContainText('Unassigned');
  }
});
