// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject } from '@angular/core';
import { isTypingTarget } from '@vectora-os/ui';

/**
 * Runs `action` on a bare letter key of the page (docs/ux.md §1), by its place on the keyboard
 * (`KeyC`), so it works on a Cyrillic layout; never while typing or under a dialog.
 */
export function pageShortcut(code: string, action: () => void): void {
  const document = inject(DOCUMENT);
  const onKeydown = (event: KeyboardEvent) => {
    if (
      event.code !== code ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      event.defaultPrevented ||
      isTypingTarget(event.target) ||
      document.querySelector('tui-dialog')
    ) {
      return;
    }
    event.preventDefault();
    action();
  };
  document.addEventListener('keydown', onKeydown);
  inject(DestroyRef).onDestroy(() =>
    document.removeEventListener('keydown', onKeydown),
  );
}
