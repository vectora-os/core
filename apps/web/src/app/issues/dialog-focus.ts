// SPDX-License-Identifier: AGPL-3.0-only

/** Longest a closing dialog stays in the DOM (Taiga's leave animation) before we stop waiting. */
const CLOSE_TIMEOUT_MS = 2000;

/**
 * Resolves once no Taiga dialog is left in the document. Taiga restores focus when a dialog leaves
 * the DOM, after its animation; focus set before that is taken back.
 */
export function dialogsClosed(document: Document): Promise<void> {
  const deadline = Date.now() + CLOSE_TIMEOUT_MS;
  return new Promise((resolve) => {
    const check = () => {
      if (document.querySelector('tui-dialog') && Date.now() < deadline) {
        setTimeout(check, 50);
      } else {
        resolve();
      }
    };
    setTimeout(check, 0);
  });
}
