// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test';
import { measureContrast, settle } from './a11y';
import { ADMIN } from './global-setup';

/** Opens a Taiga select and clicks the option with this label. */
async function choose(field: Locator, label: string): Promise<void> {
  await field.click();
  await field.page().getByRole('option', { name: label, exact: true }).click();
}

/** A key no earlier run has taken: the stack keeps its data between runs. */
function freshKey(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let key = 'P';
  for (let i = 0; i < 7; i++) key += letters[Math.floor(Math.random() * 26)];
  return key;
}

async function xsrf(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === 'XSRF-TOKEN',
  );
  if (!cookie) throw new Error('no XSRF-TOKEN cookie');
  return cookie.value;
}

async function api(
  page: Page,
  method: 'POST' | 'PATCH',
  path: string,
  data: object,
) {
  const reply = await page.request.fetch(`/api${path}`, {
    method,
    data,
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': await xsrf(page),
    },
  });
  expect(reply.ok(), `${method} ${path}`).toBe(true);
  return reply.json();
}

/** A project of the admin's with one issue, through the API; returns the issue's key. */
async function issueWith(
  page: Page,
  issue: { title: string; description?: string },
): Promise<string> {
  const key = freshKey();
  await page.goto('/projects');
  await api(page, 'POST', '/projects', {
    key,
    name: 'Issue page',
    description: '',
  });
  const { issue: created } = await api(
    page,
    'POST',
    `/projects/${key}/issues`,
    issue,
  );
  return created.key as string;
}

const properties = (page: Page) =>
  page.getByRole('region', { name: 'Properties' });

test('an issue opens from the list and shows its description as safe Markdown', async ({
  page,
}) => {
  const key = await issueWith(page, {
    title: 'Render the description',
    description: [
      '**Bold** and a [link](https://example.com/docs).',
      '',
      '<img src=x onerror="window.pwned = 1"> <script>window.pwned = 1</script>',
      '',
      '[bad](javascript:window.pwned=1) ![pixel](https://tracker.example/p.png)',
      '',
      '- [x] done',
    ].join('\n'),
  });
  const projectKey = key.split('-')[0];
  await page.goto(`/projects/${projectKey}/issues`);
  await page.getByRole('link', { name: 'Render the description' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/issues/${key}$`));
  await expect(page).toHaveTitle(`${key} Render the description · Vectora OS`);
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: `${key} Render the description`,
    }),
  ).toBeVisible();

  const description = page.getByRole('region', { name: 'Description' });
  await expect(description.locator('strong')).toHaveText('Bold');
  const link = description.getByRole('link', { name: 'link' });
  await expect(link).toHaveAttribute('href', 'https://example.com/docs');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
  await expect(link).toHaveAttribute('title', 'https://example.com/docs');
  // Raw HTML stays text; no image is loaded; the dangerous link has no target.
  await expect(description).toContainText('<script>');
  await expect(description.locator('img, script')).toHaveCount(0);
  await expect(description.locator('a[href^="javascript:" i]')).toHaveCount(0);
  await expect(description.getByRole('img', { name: 'Done' })).toBeVisible();
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);

  await expect(
    page.getByRole('region', { name: 'Status history' }),
  ).toContainText('Created in Backlog');
});

test('status, priority and assignee change from the keyboard and stay after a reload', async ({
  page,
}) => {
  const key = await issueWith(page, { title: 'Keyboard properties' });
  await page.goto(`/issues/${key}`);
  // A property is a quiet button named "<property>: <value>".
  const picker = (name: string) =>
    properties(page).getByRole('button', { name: new RegExp(`^${name}: `) });
  await expect(picker('Status')).toBeVisible();
  const saved = () =>
    page.waitForResponse(
      (r) =>
        r.request().method() === 'PATCH' && r.url().includes('/api/issues/'),
    );

  // Each key opens its menu with the field focused; a value is taken by words and Enter, or by its
  // digit, and focus comes back to the property.
  for (const [shortcut, name, field, words, key] of [
    ['s', 'Status', 'Change status…', 'progress', 'Enter'],
    ['p', 'Priority', 'Set priority…', '', '1'],
    ['a', 'Assignee', 'Assign to…', ADMIN.email, 'Enter'],
  ] as const) {
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press(shortcut);
    const menuField = page.getByRole('combobox', { name: field });
    await expect(menuField).toBeFocused();
    // A dialog named after the property, holding the field and the list.
    await expect(page.getByRole('dialog', { name })).toBeVisible();
    await expect(page.getByRole('listbox', { name })).toBeVisible();
    const reply = saved();
    await page.keyboard.type(words);
    await page.keyboard.press(key);
    expect((await reply).status(), name).toBe(200);
    await expect(picker(name)).toBeFocused();
  }
  // Escape closes a menu without changing anything.
  await page.keyboard.press('s');
  await expect(
    page.getByRole('combobox', { name: 'Change status…' }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox', { name: 'Status' })).toBeHidden();
  await expect(picker('Status')).toBeFocused();
  await expect(
    page.getByRole('region', { name: 'Status history' }),
  ).toContainText('Backlog → In progress');

  await page.reload();
  await expect(picker('Status')).toHaveAccessibleName('Status: In progress');
  await expect(picker('Priority')).toHaveAccessibleName('Priority: Urgent');
  await expect(picker('Assignee')).toHaveAccessibleName(
    `Assignee: ${ADMIN.email}`,
  );
});

test('the title is edited where it is read: E or F2, Enter saves, Escape cancels', async ({
  page,
}) => {
  const key = await issueWith(page, { title: 'Before' });
  await page.goto(`/issues/${key}`);
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText('Before');
  // No edit mode any more.
  await expect(page.getByRole('button', { name: /^Edit$/ })).toHaveCount(0);

  const layout = page.locator('.project-layout');
  const top = (await layout.boundingBox())?.y;
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('e');
  const title = page.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  // The page below the title does not move.
  expect((await layout.boundingBox())?.y).toBe(top);
  // A field of the same size as the heading it replaces.
  const sizes = await page.evaluate(() => {
    const field = document.querySelector('input[data-title]');
    const h1 = document.querySelector('main h1');
    return [field, h1].map((el) => el && getComputedStyle(el).fontSize);
  });
  expect(sizes[0]).toBe(sizes[1]);
  await title.fill('After');
  await title.press('Enter');
  await expect(
    page.getByRole('heading', { level: 1, name: `${key} After` }),
  ).toBeVisible();
  const text = heading.getByRole('button', { name: 'After' });
  await expect(text).toBeFocused();

  await page.keyboard.press('F2');
  await title.fill('Not saved');
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('heading', { level: 1, name: `${key} After` }),
  ).toBeVisible();
  await expect(text).toBeFocused();

  // A click works the same; leaving the field saves.
  await text.click();
  await title.fill('Saved on leaving');
  await page.getByRole('region', { name: 'Properties' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: `${key} Saved on leaving` }),
  ).toBeVisible();
  await page.reload();
  await expect(heading).toContainText('Saved on leaving');
});

test('the description is edited where it is read: Ctrl+Enter or leaving saves, Escape cancels', async ({
  page,
}) => {
  const key = await issueWith(page, { title: 'Click me' });
  await page.goto(`/issues/${key}`);
  const description = page.getByRole('region', { name: 'Description' });
  await page.getByRole('button', { name: 'Add a description…' }).click();
  const editor = page.getByRole('textbox', { name: /^Description/ });
  await expect(editor).toBeFocused();
  await page.keyboard.type('Written at once');
  await page.keyboard.press('Control+Enter');
  await expect(editor).toHaveCount(0);
  await expect(description).toContainText('Written at once');

  // A click on the text opens the editor in its place; Escape puts the text back.
  const before = await description.boundingBox();
  await description.getByText('Written at once').click();
  await expect(editor).toBeFocused();
  const during = await description.boundingBox();
  expect(Math.abs((during?.x ?? 0) - (before?.x ?? 0))).toBeLessThan(2);
  await page.keyboard.press('End');
  await page.keyboard.type(' and more');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(description.locator('vec-markdown')).toHaveText(
    'Written at once',
  );

  // Leaving the editor saves.
  await description.getByRole('button', { name: 'Edit description' }).click();
  await expect(editor).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type(', then left');
  await page.getByRole('region', { name: 'Properties' }).click();
  await expect(editor).toHaveCount(0);
  await expect(description).toContainText('Written at once, then left');
  await page.reload();
  await expect(description).toContainText('Written at once, then left');
});

test('"Blocked by" stands above the description, as an icon and a word', async ({
  page,
}) => {
  const key = await issueWith(page, {
    title: 'Waits',
    description: 'Some text.',
  });
  const project = key.split('-')[0];
  const { issue: other } = await api(
    page,
    'POST',
    `/projects/${project}/issues`,
    {
      title: 'Comes first',
    },
  );
  await api(page, 'POST', `/issues/${key}/relations`, {
    type: 'blocked_by',
    target: other.key,
  });
  await page.goto(`/issues/${key}`);
  const blocked = page.locator('.blocked');
  await expect(blocked).toHaveText(`Blocked by ${other.key} Comes first`);
  await expect(blocked.locator('tui-icon')).toBeVisible();
  const [above, below] = await Promise.all([
    blocked.boundingBox(),
    page.getByRole('region', { name: 'Description' }).boundingBox(),
  ]);
  expect(above?.y ?? 0).toBeLessThan(below?.y ?? 0);
  await blocked.getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/issues/${other.key}$`));
});

test('a change made meanwhile by someone else is not overwritten silently', async ({
  page,
}) => {
  const key = await issueWith(page, { title: 'Shared issue' });
  await page.goto(`/issues/${key}`);
  const priority = properties(page).getByRole('button', {
    name: /^Priority: /,
  });
  await expect(priority).toBeVisible();

  // Someone else renames it while this page still shows version 1.
  await api(page, 'PATCH', `/issues/${key}`, {
    title: 'Renamed elsewhere',
    expectedVersion: 1,
  });
  await choose(priority, 'High');
  const dialog = page.getByRole('dialog', { name: `Someone changed ${key}` });
  await expect(dialog).toBeVisible();
  const applied = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes('/api/issues/'),
  );
  await dialog.getByRole('button', { name: 'Apply my change' }).click();
  await expect(dialog).toBeHidden();
  // Saved, so the reload below cannot cut the request off.
  expect((await applied).status()).toBe(200);
  // Both changes are kept: their title, my priority.
  await expect(
    page.getByRole('heading', { level: 1, name: `${key} Renamed elsewhere` }),
  ).toBeVisible();
  await page.reload();
  await expect(priority).toHaveAccessibleName('Priority: High');
});

test('an old address of the issue opens it under its key; an unknown one says not found', async ({
  page,
}) => {
  const key = await issueWith(page, { title: 'Address' });
  await page.goto(`/issues/${key.toLowerCase()}`);
  await expect(page).toHaveURL(new RegExp(`/issues/${key}$`));
  await page.goto(`/issues/${key.split('-')[0]}-9999`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Issue not found' }),
  ).toBeVisible();
});

test('the issue page reflows at 320 px without horizontal scrolling', async ({
  page,
}) => {
  const key = await issueWith(page, {
    title: 'A long title that has to wrap on a narrow phone screen somewhere',
    description:
      '| a | b | c |\n|---|---|---|\n| a fairly wide table cell | and another | and one more |',
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/issues/${key}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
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
    test(`the issue page meets WCAG AA in the ${family}-${mode} theme`, async ({
      page,
    }) => {
      const key = await issueWith(page, {
        title: 'Contrast',
        description: 'Text with a [link](https://example.com) and `code`.',
      });
      await page.evaluate(
        ([f, dark]) => {
          localStorage.setItem('vecThemeFamily', f);
          localStorage.setItem('tuiDark', String(dark));
        },
        [family, mode === 'dark'] as const,
      );
      await page.goto(`/issues/${key}`);
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        `${family}-${mode}`,
      );
      const description = page.getByRole('region', { name: 'Description' });
      await expect(description.locator('p')).toBeVisible();
      await page.mouse.move(5, 600);
      await settle(page);

      const checks: [string, Locator][] = [
        ['title', page.locator('main h1')],
        ['project link', page.locator('.eyebrow-link')],
        ['description', description.locator('p')],
        ['description link', description.getByRole('link')],
        ['code', description.locator('code')],
        ['history', page.locator('.history-text').first()],
        ['history meta', page.locator('.history-meta').first()],
        ['picker label', page.locator('.picker-label').first()],
        // The status picker shows its value as the icon and the name (VX-131); the input's own text is hidden.
        [
          'picker value',
          properties(page).locator('.status-label-name').first(),
        ],
        ['meta', page.locator('.facts_meta dd').first()],
      ];
      for (const [what, target] of checks) {
        const ratio = await target.evaluate(measureContrast);
        expect(ratio, what).toBeGreaterThanOrEqual(4.5);
      }
      // The open menu: its options and their digits.
      await page.keyboard.press('p');
      const option = page.getByRole('option').first();
      await expect(option).toBeVisible();
      await settle(page);
      for (const [what, target] of [
        ['menu option', option.locator('.option-label')],
        ['menu digit', option.locator('.digit')],
      ] as const) {
        const ratio = await target.evaluate(measureContrast);
        expect(ratio, what).toBeGreaterThanOrEqual(4.5);
      }
      await page.keyboard.press('Escape');
    });
  }
}
