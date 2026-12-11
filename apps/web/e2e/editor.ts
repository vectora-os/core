// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator } from '@playwright/test';

/** Pastes plain text into the editor, as a copy from a text file would (no HTML on the clipboard). */
export async function pasteText(editor: Locator, text: string): Promise<void> {
  await editor.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    element.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
}

/** Replaces everything in the editor with Markdown, pasted. */
export async function replaceWith(
  editor: Locator,
  markdown: string,
): Promise<void> {
  await editor.click();
  await editor.press('ControlOrMeta+a');
  await editor.press('Delete');
  await pasteText(editor, markdown);
}
