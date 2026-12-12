// SPDX-License-Identifier: AGPL-3.0-only
import { expect, type Page, test } from '@playwright/test';
import { measureContrast, settle } from './a11y';
import { pasteText, replaceWith } from './editor';
import { pickTheme } from './theme';

/** A key no earlier run has taken: the stack keeps its data between runs. */
function freshKey(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let key = 'W';
  for (let i = 0; i < 7; i++) key += letters[Math.floor(Math.random() * 26)];
  return key;
}

async function api(
  page: Page,
  method: 'post' | 'patch',
  url: string,
  data: object,
) {
  const cookies = await page.context().cookies();
  const token = cookies.find((c) => c.name === 'XSRF-TOKEN')?.value ?? '';
  return page.request[method](url, {
    data,
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-XSRF-TOKEN': token,
    },
  });
}

async function createProject(page: Page, name: string): Promise<string> {
  const key = freshKey();
  await page.goto('/projects');
  const reply = await api(page, 'post', '/api/projects', { key, name });
  expect(reply.status()).toBe(201);
  return key;
}

async function createDocument(
  page: Page,
  project: string,
  title: string,
  body = '',
): Promise<string> {
  const reply = await api(page, 'post', `/api/projects/${project}/documents`, {
    title,
    body,
  });
  expect(reply.status()).toBe(201);
  return (await reply.json()).document.key;
}

const editor = (page: Page) =>
  page.getByRole('textbox', { name: 'Text', exact: true });
const row = (page: Page, key: string) =>
  page.locator(`[data-document="${key}"]`);

test('a document is written, saved and changed; its versions stay', async ({
  page,
}) => {
  // With one project there would be nothing to choose.
  await createProject(page, 'Another');
  const project = await createProject(page, 'Writing');
  await page.goto('/documents');
  await expect(page.getByRole('link', { name: /^New document/ })).toBeVisible();
  await page.keyboard.press('c');
  await expect(page).toHaveURL(/\/documents\/new$/);

  // Which project comes first; nothing is created without one.
  await page.getByRole('textbox', { name: 'Title' }).fill('Launch plan');
  // Markdown pasted turns into formatting at once.
  await replaceWith(editor(page), '# Steps\n\n- one\n- two');
  await expect(
    editor(page).getByRole('heading', { name: 'Steps' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create document' }).click();
  const field = page.getByRole('combobox', { name: 'Project' });
  await expect(field).toBeFocused();
  await field.click();
  await page.getByRole('option', { name: `${project} · Writing` }).click();

  await page.getByRole('button', { name: 'Create document' }).click();
  const key = `${project}-DOC-1`;
  await expect(page).toHaveURL(new RegExp(`/documents/${key}$`));
  await expect(page.getByRole('article')).toContainText('two');

  // E edits; Ctrl+Enter in the editor saves, and adds no line.
  await page.keyboard.press('e');
  await expect(editor(page)).toBeVisible();
  await replaceWith(editor(page), '# Steps\n\n- three');
  await page.keyboard.press('Control+Enter');
  await expect(editor(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Edit/ })).toBeFocused();
  const versions = page.getByRole('region', { name: 'Versions' });
  await expect(versions.getByRole('link')).toHaveCount(2);

  // The first version is there to read, and to bring back.
  await versions.getByRole('link', { name: /Version 1/ }).click();
  await expect(page).toHaveURL(/version=1$/);
  await expect(page.getByRole('article')).toContainText('two');
  await page.getByRole('button', { name: 'Bring this version back' }).click();
  await expect(page).toHaveURL(new RegExp(`/documents/${key}$`));
  await expect(versions.getByRole('link')).toHaveCount(3);
  await expect(versions).toContainText('from version 1');
  await page.reload();
  await expect(page.getByRole('article')).toContainText('two');
});

test('what is written is not lost by leaving or by someone else saving', async ({
  page,
}) => {
  const project = await createProject(page, 'Careful');
  const key = await createDocument(page, project, 'Shared', 'first');
  await page.goto(`/documents/${key}`);
  await page.getByRole('button', { name: /^Edit/ }).click();
  await editor(page).fill('mine');

  // The browser asks; no keeps the page and the text.
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Projects' })
    .click();
  await expect(page).toHaveURL(new RegExp(`/documents/${key}$`));
  await expect(editor(page)).toHaveText('mine');

  const other = await api(page, 'patch', `/api/documents/${key}`, {
    body: 'theirs',
    expectedVersion: 1,
  });
  expect(other.status()).toBe(200);
  await page.getByRole('button', { name: 'Save' }).click();
  const dialog = page.getByRole('dialog', { name: `Someone changed ${key}` });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(editor(page)).toHaveText('mine');
  await page.getByRole('button', { name: 'Save' }).click();
  await dialog
    .getByRole('button', { name: 'Save mine as the next version' })
    .click();
  await expect(page.getByRole('article')).toHaveText('mine');
  await expect(
    page.getByRole('region', { name: 'Versions' }).getByRole('link'),
  ).toHaveCount(3);
});

test('a deleted document can be brought back at once or later', async ({
  page,
}) => {
  const project = await createProject(page, 'Bin');
  const key = await createDocument(page, project, 'Going', 'text');
  const remove = async () => {
    await page.goto(`/documents/${key}`);
    await page.getByRole('button', { name: 'Delete' }).click();
    const dialog = page.getByRole('dialog', { name: `Delete ${key}?` });
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect(page).toHaveURL(/\/documents$/);
    await expect(page.getByText(`${key} deleted`)).toBeVisible();
    await expect(row(page, key)).toHaveCount(0);
  };
  await remove();
  await page.getByRole('button', { name: 'Bring back' }).click();
  await expect(row(page, key)).toBeVisible();

  await remove();
  await page.goto(`/documents/${key}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Document not found' }),
  ).toBeVisible();
  await page.goto('/documents?deleted=true');
  await page.getByRole('button', { name: `Bring back ${key}` }).click();
  await expect(row(page, key)).toHaveCount(0);
  await page.goto(`/documents/${key}`);
  await expect(page.getByRole('article')).toHaveText('text');
});

test('the list shows every project and filters by one', async ({ page }) => {
  const first = await createProject(page, 'List one');
  const second = await createProject(page, 'List two');
  const one = await createDocument(page, first, 'In one');
  const two = await createDocument(page, second, 'In two');
  await page.goto('/documents');
  await expect(row(page, one)).toBeVisible();
  await expect(row(page, two)).toBeVisible();
  await page
    .getByRole('group', { name: 'Filters' })
    .getByRole('button', { name: 'Project' })
    .click();
  await page
    .getByRole('menuitemcheckbox', { name: `${first} · List one` })
    .click();
  await expect(row(page, two)).toHaveCount(0);
  await expect(row(page, one)).toBeVisible();

  // From the project, too.
  await page.goto(`/projects/${second}`);
  await page
    .locator('main')
    .getByRole('link', { name: 'Documents', exact: true })
    .click();
  await expect(row(page, two)).toBeVisible();
  await expect(row(page, one)).toHaveCount(0);
});

test('a document and an issue are linked from either side', async ({
  page,
}) => {
  const project = await createProject(page, 'Linked');
  const key = await createDocument(page, project, 'Design', 'text');
  for (const title of ['Build it', `Test it ${'and more '.repeat(12)}`]) {
    const reply = await api(page, 'post', `/api/projects/${project}/issues`, {
      title,
    });
    expect(reply.status()).toBe(201);
  }
  await page.goto(`/documents/${key}`);
  const issues = page.getByRole('region', { name: 'Issues' });
  await expect(issues).toContainText('No issues are linked.');
  await page.keyboard.press('l');
  // The link popover, in Taiga's portal: one search for a key or words.
  const field = page.getByRole('combobox', { name: /^Title, or a key/ });
  await expect(field).toBeFocused();
  await field.fill(`${project}-99`);
  await field.press('Enter');
  await expect(field).toHaveAccessibleDescription(
    `No issue ${project}-99 in this project.`,
  );
  await field.fill(`${project.toLowerCase()}-1`);
  await field.press('Enter');
  await issues.getByRole('link', { name: `${project}-1 Build it` }).click();

  // The issue shows the document; another issue is linked from its own side.
  const documents = page.getByRole('region', { name: 'Documents' });
  await expect(
    documents.getByRole('link', { name: `${key} Design` }),
  ).toBeVisible();
  await page.goto(`/issues/${project}-2`);
  await expect(documents).toContainText('No documents are linked.');
  await page.keyboard.press('l');
  await field.fill(key.toLowerCase());
  await field.press('Enter');
  await documents.getByRole('link', { name: `${key} Design` }).click();
  await expect(issues.getByRole('link')).toHaveCount(2);
  // A long title does not push the column off the screen.
  const box = await issues.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );
  await issues.getByRole('button', { name: `Unlink ${project}-1` }).click();
  await expect(issues.getByRole('link')).toHaveCount(1);
});

test('the / menu is never cut off by the card around a short text', async ({
  page,
}) => {
  await page.goto('/documents/new');
  const text = editor(page);
  await text.click();
  await page.keyboard.type('One line.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  const menu = page.getByRole('listbox', { name: 'Insert' });
  await expect(menu).toBeVisible();
  // The card hides what overflows it: the whole menu has to be inside it.
  const card = page.locator('.panel').filter({ has: text });
  const [inner, outer] = await Promise.all([
    menu.boundingBox(),
    card.boundingBox(),
  ]);
  if (!inner || !outer) throw new Error('not on screen');
  expect(inner.y).toBeGreaterThanOrEqual(outer.y);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
  // Every item can still be reached.
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('option', { selected: true })).toBeInViewport();
});

test('the editor formats from the keyboard, as in Linear', async ({ page }) => {
  await page.goto('/documents/new');
  const text = editor(page);
  await text.click();
  // Markdown shortcuts while typing.
  await page.keyboard.type('# Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('[ ] ship it');
  await expect(text.getByRole('heading', { name: 'Plan' })).toBeVisible();
  await expect(text.getByRole('checkbox')).toHaveCount(1);
  // Ctrl+Enter ticks the item instead of saving.
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(text.getByRole('checkbox')).toBeChecked();
  await expect(page).toHaveURL(/\/documents\/new$/);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');

  // Ctrl+B on a selection; the bar over it is reached with Alt+F10.
  await page.keyboard.type('bold me');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(text.locator('strong')).toHaveText('bold me');
  await page.keyboard.press('Alt+F10');
  const bar = page.getByRole('toolbar', { name: 'Formatting' });
  await expect(bar.getByRole('button', { name: 'Bold' })).toBeFocused();
  await expect(bar.getByRole('button', { name: 'Bold' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(text).toBeFocused();

  // Ctrl+K links the selection; a script address is refused.
  await page.keyboard.press('ControlOrMeta+k');
  const address = bar.getByRole('textbox', { name: 'Link address' });
  await expect(address).toBeFocused();
  await address.fill('javascript:alert(1)');
  await address.press('Enter');
  await expect(bar.getByRole('alert')).toBeVisible();
  await address.fill('https://example.com');
  await address.press('Enter');
  await expect(text.getByRole('link', { name: 'bold me' })).toHaveAttribute(
    'href',
    'https://example.com',
  );
  // The command palette did not open over it.
  await expect(
    page.getByRole('dialog', { name: 'Command palette' }),
  ).toHaveCount(0);

  // The / menu: typed words narrow it, arrows choose, Enter takes it.
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  const menu = page.getByRole('listbox', { name: 'Insert' });
  await expect(menu).toBeVisible();
  await expect(text).toHaveAttribute('aria-controls', /^slash-/);
  await page.keyboard.type('tab');
  await expect(menu.getByRole('option')).toHaveText(['Table']);
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(text.locator('table')).toBeVisible();
  // Escape closes the menu, not the page.
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' /');
  await expect(menu).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('option', { selected: true })).toHaveText(
    'Heading 2',
  );
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/\/documents\/new$/);

  // Rows from a spreadsheet become a table.
  await page.keyboard.press('Enter');
  await pasteText(text, 'Step\tOwner\nBuild\tAna\n');
  await expect(text.locator('table')).toHaveCount(2);
  await expect(text.locator('table').last()).toContainText('Ana');

  // Raw HTML pasted as text stays text.
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await pasteText(text, '<img src=x onerror="window.pwned = 1"> **after**');
  await expect(text.locator('img')).toHaveCount(0);
  await expect(text).toContainText('<img src=x');
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});

test('Tab leaves the editor', async ({ page }) => {
  await page.goto('/documents/new');
  await editor(page).focus();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('button', { name: 'Create document' }),
  ).toBeFocused();
});

test('the document screens reflow at 320 px', async ({ page }) => {
  const project = await createProject(page, 'Narrow');
  const key = await createDocument(
    page,
    project,
    'A rather long title that has to wrap on a narrow screen',
    'word '.repeat(50) +
      'x'.repeat(200) +
      '\n\n| a | b |\n|---|---|\n| 1 | 2 |',
  );
  await page.setViewportSize({ width: 320, height: 640 });
  for (const [path, ready] of [
    ['/documents', row(page, key)],
    [`/documents/${key}`, page.getByRole('article')],
    ['/documents/new', editor(page)],
  ] as const) {
    await page.goto(path);
    await expect(ready).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
      path,
    ).toBeLessThanOrEqual(0);
  }
});

for (const mode of ['Light', 'Dark'] as const) {
  test(`the document screens meet WCAG AA (4.5:1), ${mode}`, async ({
    page,
  }) => {
    const project = await createProject(page, 'Contrast');
    const key = await createDocument(
      page,
      project,
      'Contrast',
      '# Head\n\n> quote\n\n[link](https://example.test) `code` **bold**\n\n```ts\n// note\nconst a: number = 1 + "two";\n```',
    );
    await page.goto('/documents');
    await pickTheme(page, { mode });
    const measure = async (what: string, selector: string) => {
      for (const target of await page.locator(selector).all()) {
        expect(
          await target.evaluate(measureContrast),
          what,
        ).toBeGreaterThanOrEqual(4.5);
      }
    };
    await expect(row(page, key)).toBeVisible();
    await settle(page);
    await measure('row', `[data-document="${key}"] > *`);
    await measure('filters', '.filters button');
    await page.goto(`/documents/${key}`);
    await expect(page.getByRole('article')).toBeVisible();
    await settle(page);
    await measure('versions', '.version-name, .version-meta');
    await measure('links', 'vec-document-links .text, vec-document-links h2');
    // Highlighted code: the highlighter loads with the first code block.
    await expect(page.locator('article .hljs-keyword').first()).toBeVisible();
    await measure('code', 'article [class^="hljs-"]');
    await page.getByRole('button', { name: /^Edit/ }).click();
    await expect(editor(page)).toBeVisible();
    await settle(page);
    await measure(
      'editor',
      '.ProseMirror h1, .ProseMirror p, .ProseMirror a, .ProseMirror code, .ProseMirror strong',
    );
    await measure('editor code', '.ProseMirror [class^="hljs-"]');
    // The / menu.
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    await expect(page.getByRole('listbox', { name: 'Insert' })).toBeVisible();
    await measure('menu', '.slash-item');
  });
}
