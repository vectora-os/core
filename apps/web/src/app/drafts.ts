// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Drafts of what a user was writing, kept in this tab's sessionStorage so that leaving the page or
 * reloading it loses nothing. They never leave the browser, and every sign-in and sign-out clears
 * them, so the next person in the same tab never sees them.
 */
const PREFIX = 'vectora.draft.';

type View = Pick<Window, 'sessionStorage'> | null | undefined;

/** The stored draft, or `null` when there is none, it is unreadable, or storage is blocked. */
export function readDraft(view: View, name: string): unknown {
  try {
    const raw = view?.sessionStorage.getItem(PREFIX + name);
    return raw === null || raw === undefined ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Keeps the draft, or forgets it with `null`. Storage that is full or blocked is not an error. */
export function writeDraft(view: View, name: string, value: unknown): void {
  try {
    if (value === null) view?.sessionStorage.removeItem(PREFIX + name);
    else view?.sessionStorage.setItem(PREFIX + name, JSON.stringify(value));
  } catch {
    // The draft stays in memory until the page is left.
  }
}

/** Forgets every draft in this tab. */
export function clearDrafts(view: View): void {
  try {
    const storage = view?.sessionStorage;
    if (!storage) return;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Nothing is stored when storage is blocked.
  }
}
