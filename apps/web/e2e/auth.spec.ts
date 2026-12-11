// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test';
import { measureContrast, settle } from './a11y';
import { ADMIN } from './global-setup';

// These start signed out.
test.use({ storageState: { cookies: [], origins: [] } });

test('a signed-out visitor lands on sign-in and comes back after signing in', async ({
  page,
}) => {
  await page.goto('/issues');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fissues$/);
  await expect(page).toHaveTitle('Sign in · Vectora OS');
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);

  await page
    .getByRole('textbox', { name: 'Email', exact: true })
    .fill(ADMIN.email);
  await page
    .getByRole('textbox', { name: 'Password', exact: true })
    .fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(/\/issues$/);
  await expect(page.locator('.account .user')).toContainText(ADMIN.email);
});

test('a wrong password shows an alert and keeps the visitor out', async ({
  page,
}) => {
  await page.goto('/sign-in');
  await page
    .getByRole('textbox', { name: 'Email', exact: true })
    .fill(ADMIN.email);
  await page
    .getByRole('textbox', { name: 'Password', exact: true })
    .fill('not the password');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(
    page.getByRole('textbox', { name: 'Password', exact: true }),
  ).toHaveValue('');
});

test('signing out ends the session on the server', async ({ page }) => {
  await page.goto('/sign-in');
  await page
    .getByRole('textbox', { name: 'Email', exact: true })
    .fill(ADMIN.email);
  await page
    .getByRole('textbox', { name: 'Password', exact: true })
    .fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/projects$/);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect((await page.request.get('/api/auth/me')).status()).toBe(401);

  await page.goto('/projects');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fprojects$/);
});

test('setup is closed once the instance has an admin', async ({ page }) => {
  await page.goto('/setup');
  await expect(page).toHaveURL(/\/sign-in$/);
});

test('mutations carry the CSRF token from the cookie', async ({ page }) => {
  await page.goto('/sign-in');
  await page
    .getByRole('textbox', { name: 'Email', exact: true })
    .fill(ADMIN.email);
  await page
    .getByRole('textbox', { name: 'Password', exact: true })
    .fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/projects$/);

  const csrf = (await page.context().cookies()).find(
    (c) => c.name === 'XSRF-TOKEN',
  )?.value;
  expect(csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const logout = page.waitForRequest('**/api/auth/logout');
  await page.getByRole('button', { name: 'Sign out' }).click();
  expect((await logout).headers()['x-xsrf-token']).toBe(csrf);
  await expect(page).toHaveURL(/\/sign-in$/);
});

// a11y of the sign-in screen (TD-1: hand-written checks until axe runs in E2E).
test.describe('sign-in screen accessibility', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`its text meets WCAG AA (4.5:1) in the ${theme} theme`, async ({
      page,
    }) => {
      await page.addInitScript(
        (dark) => localStorage.setItem('tuiDark', String(dark)),
        theme === 'dark',
      );
      await page.goto('/sign-in');
      await page
        .getByRole('textbox', { name: 'Email', exact: true })
        .fill(ADMIN.email);
      await page
        .getByRole('textbox', { name: 'Password', exact: true })
        .fill('not the password');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByRole('alert')).toBeVisible();
      await settle(page);

      const targets = {
        heading: page.getByRole('heading', { level: 1 }),
        lead: page.locator('.lead'),
        'email label': page.locator('label', { hasText: 'Email' }).first(),
        alert: page.getByRole('alert'),
        button: page.getByRole('button', { name: 'Sign in' }),
      };
      for (const [what, target] of Object.entries(targets)) {
        const ratio = await target.evaluate(measureContrast);
        expect(ratio, `${what} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  test('the keyboard reaches the fields and the button in order', async ({
    page,
  }) => {
    await page.goto('/sign-in');
    const email = page.getByRole('textbox', { name: 'Email', exact: true });
    await email.focus();
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('textbox', { name: 'Password', exact: true }),
    ).toBeFocused();
    // Taiga's password reveal is a pointer-only extra and not in the tab order; the field
    // itself works fully from the keyboard.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeFocused();
  });

  test('an empty submit focuses the first field and ties its message to it', async ({
    page,
  }) => {
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const email = page.getByRole('textbox', { name: 'Email', exact: true });
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(email).toHaveAccessibleDescription(/Required/);
  });

  test('it reflows at 320 px without horizontal scrolling', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/sign-in');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
