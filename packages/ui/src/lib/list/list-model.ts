// SPDX-License-Identifier: AGPL-3.0-only

/** The row `delta` steps from `current` in `ids`, clamped to the ends; the first row when nothing is current. */
export function step(
  ids: readonly string[],
  current: string | null,
  delta: number,
): string | null {
  if (ids.length === 0) return null;
  const index = current === null ? -1 : ids.indexOf(current);
  if (index === -1) return ids[0];
  return ids[Math.min(ids.length - 1, Math.max(0, index + delta))];
}

/** Every id between `from` and `to`, inclusive, in list order. */
export function range(
  ids: readonly string[],
  from: string,
  to: string,
): string[] {
  const a = ids.indexOf(from);
  const b = ids.indexOf(to);
  if (a === -1 || b === -1) return b === -1 ? [] : [to];
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/**
 * Selection after picking `id`. Alone it toggles `id`; with `extend` it selects everything from the
 * anchor (the last row picked alone) to `id`, like Shift+click in a file manager.
 */
export function pick(
  ids: readonly string[],
  selected: ReadonlySet<string>,
  id: string,
  anchor: string | null,
  extend: boolean,
): Set<string> {
  const next = new Set(selected);
  if (extend && anchor !== null) {
    for (const each of range(ids, anchor, id)) next.add(each);
  } else if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

/** Drops ids that are no longer in the list (after a reload or a removal). */
export function keepPresent(
  ids: readonly string[],
  selected: ReadonlySet<string>,
): Set<string> {
  const present = new Set(ids);
  return new Set([...selected].filter((id) => present.has(id)));
}
