// SPDX-License-Identifier: AGPL-3.0-only
import { expect, type Page, test } from '@playwright/test';
import { measureContrast, settle } from './a11y';
import { ADMIN } from './global-setup';

const LANGUAGE = /^(Language|Мова|Язык)$/;

/** Opens the list under the language icon and picks a language by its own name. */
async function pickLanguage(page: Page, name: string): Promise<void> {
  const icon = page.getByRole('button', { name: LANGUAGE });
  await icon.click();
  await page.getByRole('menuitemradio', { name }).click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(0);
  await expect(icon).toBeFocused();
}

const overflow = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('a visitor signs in in their language; the server answers in it too', async ({
    page,
  }) => {
    await page.goto('/sign-in');
    await pickLanguage(page, 'Українська');
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
    await expect(
      page.getByRole('heading', { name: 'Вхід до Vectora OS' }),
    ).toBeVisible();

    const submit = page.getByRole('button', { name: 'Увійти' });
    await submit.click();
    await expect(page.getByText('Обов’язкове поле')).toHaveCount(2);

    await page
      .getByRole('textbox', { name: 'Email', exact: true })
      .fill(ADMIN.email);
    await page
      .getByRole('textbox', { name: 'Пароль', exact: true })
      .fill('not the password');
    const answer = page.waitForResponse('**/api/auth/login');
    await submit.click();
    const message = 'Неправильний email або пароль';
    expect((await (await answer).json()).message).toBe(message);
    await expect(page.getByRole('alert')).toHaveText(message);
  });

  test.describe('with a Ukrainian browser', () => {
    test.use({ locale: 'uk-UA' });

    test('the app starts in Ukrainian', async ({ page }) => {
      await page.goto('/sign-in');
      await expect(
        page.getByRole('heading', { name: 'Вхід до Vectora OS' }),
      ).toBeVisible();
      await expect(page).toHaveTitle('Вхід · Vectora OS');
    });
  });

  for (const language of ['English', 'Українська', 'Русский']) {
    test(`sign-in reflows at 320 px in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto('/sign-in');
      await pickLanguage(page, language);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    });
  }
});

test('the language changes at once, stays after a reload and changes back', async ({
  page,
}) => {
  await page.goto('/issues');
  await pickLanguage(page, 'Русский');
  const nav = page.getByRole('navigation', { name: 'Главное меню' });
  await expect(nav.getByRole('link', { name: 'Задачи' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

  await page.reload();
  await expect(nav.getByRole('link', { name: 'Проекты' })).toBeVisible();

  // Also from the command palette.
  await page.keyboard.press('Control+K');
  await page.getByRole('textbox', { name: 'Введите команду' }).fill('english');
  await page.keyboard.press('Enter');
  await expect(
    page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Issues' }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('the shell in the longest language fits 320 px and stays readable', async ({
  page,
}) => {
  await page.goto('/projects');
  await pickLanguage(page, 'Русский');
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 1280, height: 720 });
  // From the keyboard: the icon opens the list, the arrows move through it, Escape closes it.
  const icon = page.getByRole('button', { name: 'Язык' });
  await icon.focus();
  await page.keyboard.press('Enter');
  const options = page.getByRole('menuitemradio');
  await expect(options).toHaveCount(3);
  await settle(page);
  for (const option of await options.all()) {
    expect(await option.evaluate(measureContrast)).toBeGreaterThanOrEqual(4.5);
  }
  await page.keyboard.press('ArrowDown');
  await expect(options.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(options).toHaveCount(0);
  await expect(icon).toBeFocused();
});

test('the project screens speak the language and fit 320 px', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('vecLocale', 'ru'));
  await page.goto('/projects/new');
  await expect(page).toHaveTitle('Новый проект · Vectora OS');
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  const key = `RU${Date.now().toString(36).toUpperCase().slice(-6)}`;
  await page.getByRole('textbox', { name: 'Ключ' }).fill(key);
  await page.getByRole('textbox', { name: 'Название' }).fill('Проверка');
  await page.getByRole('button', { name: 'Создать проект' }).click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Проверка' }),
  ).toBeVisible();
  // The window closes as the project opens; its "Владелец" goes with it.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Участники' })).toBeVisible();
  await expect(page.getByText('Владелец')).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // Fonts differ between systems: the page also fits with wider letters (WCAG 1.4.12 text spacing).
  await page.addStyleTag({
    content: '* { letter-spacing: 0.12em !important }',
  });
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // The line for a new status fits as well.
  await page.getByRole('button', { name: 'Добавить статус' }).click();
  await expect(
    page.getByRole('form', { name: 'Добавить статус' }),
  ).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.keyboard.press('Escape');

  // Taiga's own words too: the close button of its dialog.
  await page.getByRole('button', { name: 'Действия со статусом Todo' }).click();
  await page.getByRole('menuitem', { name: 'Удалить статус' }).click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Закрыть' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/projects');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Проекты' }),
  ).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
