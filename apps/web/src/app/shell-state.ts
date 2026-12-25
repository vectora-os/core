// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';

/** localStorage key: `true` while the sidebar is put away. */
export const SIDEBAR_KEY = 'vecSidebarCollapsed';

/** What of the shell is open: the sidebar, kept in this browser, and the shortcuts panel. */
@Injectable({ providedIn: 'root' })
export class ShellState {
  private readonly document = inject(DOCUMENT);
  private readonly view = this.document.defaultView;

  private readonly collapsed = signal(this.stored());
  readonly sidebarCollapsed = this.collapsed.asReadonly();
  private readonly shortcuts = signal(false);
  readonly shortcutsOpen = this.shortcuts.asReadonly();
  /** Where focus was before the shortcuts opened. */
  private before: Element | null = null;

  openShortcuts(): void {
    if (this.shortcuts()) return;
    this.before = this.document.activeElement;
    this.shortcuts.set(true);
  }

  /** Closes the shortcuts; the answer is where focus was before, if that is still there. */
  closeShortcuts(): HTMLElement | null {
    const { before } = this;
    this.before = null;
    this.shortcuts.set(false);
    return before instanceof HTMLElement &&
      before.isConnected &&
      before !== this.document.body
      ? before
      : null;
  }

  toggleSidebar(): void {
    const collapsed = !this.collapsed();
    this.collapsed.set(collapsed);
    try {
      this.view?.localStorage.setItem(SIDEBAR_KEY, String(collapsed));
    } catch {
      // Not kept across reloads when storage is blocked; still applied now.
    }
  }

  private stored(): boolean {
    try {
      // Reading `localStorage` itself throws when the browser blocks storage.
      return this.view?.localStorage.getItem(SIDEBAR_KEY) === 'true';
    } catch {
      return false;
    }
  }
}
