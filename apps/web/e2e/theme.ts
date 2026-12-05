// SPDX-License-Identifier: AGPL-3.0-only
import { expect, type Page } from '@playwright/test';

/** Opens the theme picker in the sidebar and picks a family and/or a mode by their labels. */
export async function pickTheme(
  page: Page,
  choice: { family?: string; mode?: 'Light' | 'Dark' | 'System' },
): Promise<void> {
  await page.getByRole('button', { name: 'Theme' }).click();
  const menu = page.getByRole('dialog', { name: 'Theme' });
  await expect(menu).toBeVisible();
  for (const label of [choice.family, choice.mode]) {
    if (label) {
      await menu.locator('label').filter({ hasText: label }).click();
      await expect(menu.getByRole('radio', { name: label })).toBeChecked();
    }
  }
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
}
