// SPDX-License-Identifier: AGPL-3.0-only
import {
  Directive,
  ElementRef,
  afterRenderEffect,
  computed,
  contentChildren,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { keepPresent, pick, step } from './list-model';

/** The element of a row that takes focus, usually its link. Without one the row itself does. */
@Directive({ selector: '[vecListPrimary]' })
export class VecListPrimary {}

/** One row of a `vecList`, identified by the id of what it shows. */
@Directive({ selector: '[vecListRow]' })
export class VecListRow {
  /** Not `required`: the list reads ids while rows are still being created; empty ones are skipped. */
  readonly id = input('', { alias: 'vecListRow' });
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  focusTarget(): HTMLElement {
    return (
      this.element.querySelector<HTMLElement>('[vecListPrimary]') ??
      this.element
    );
  }
}

/** Focus is inside a field the user types into: single-key shortcuts must not fire there. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  return (
    target instanceof HTMLInputElement &&
    !['checkbox', 'radio', 'button', 'submit'].includes(target.type)
  );
}

/**
 * A keyboard-driven list (docs/ux.md §4): ↑/↓ or j/k move between rows, Home/End jump, Enter follows
 * the row's link, x selects the row, Shift+x or Shift+↑/↓ extend the selection, Escape clears it.
 * One row is in the tab order at a time (roving tabindex), so Tab leaves the list in one step.
 * Keys are matched by physical key (`KeyboardEvent.code`), so they work on any layout.
 */
@Directive({
  selector: '[vecList]',
  exportAs: 'vecList',
  host: {
    '(keydown)': 'onKeydown($event)',
    '(focusin)': 'onFocusIn($event)',
  },
})
export class VecList {
  private readonly rows = contentChildren(VecListRow, { descendants: true });
  private readonly ids = computed(() =>
    this.rows()
      .map((row) => row.id())
      .filter(Boolean),
  );

  /** The row that holds the tab stop. */
  readonly active = signal<string | null>(null);
  private readonly selection = signal<ReadonlySet<string>>(new Set());
  /** Selected ids in list order. */
  readonly selected = computed(() =>
    this.ids().filter((id) => this.selection().has(id)),
  );
  private anchor: string | null = null;

  constructor() {
    // Rows come and go with data: keep the selection and the tab stop on rows that exist.
    effect(() => {
      const ids = this.ids();
      untracked(() => {
        this.selection.set(keepPresent(ids, this.selection()));
        const active = this.active();
        if (active === null || !ids.includes(active)) {
          this.active.set(ids[0] ?? null);
        }
      });
    });
    afterRenderEffect(() => {
      const active = this.active();
      for (const row of this.rows()) {
        row.focusTarget().tabIndex = row.id() === active ? 0 : -1;
      }
    });
  }

  isSelected(id: string): boolean {
    return this.selection().has(id);
  }

  /** Selects or deselects a row; `extend` selects from the last picked row up to this one. */
  toggle(id: string, extend = false): void {
    this.selection.set(
      pick(this.ids(), this.selection(), id, this.anchor, extend),
    );
    if (!extend || this.anchor === null) this.anchor = id;
  }

  /** Selects exactly these rows. */
  select(ids: readonly string[]): void {
    this.selection.set(keepPresent(this.ids(), new Set(ids)));
    this.anchor = ids.at(-1) ?? null;
  }

  clear(): void {
    this.selection.set(new Set());
    this.anchor = null;
  }

  /** Puts focus back on the active row, e.g. after the selection bar it was in disappears. */
  focusActive(): void {
    const active = this.active();
    this.rows()
      .find((row) => row.id() === active)
      ?.focusTarget()
      .focus();
  }

  protected onFocusIn(event: FocusEvent): void {
    const row = this.rowOf(event.target);
    if (row) this.active.set(row.id());
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      isTypingTarget(event.target)
    ) {
      return;
    }
    const handled = this.handle(event.code, event.shiftKey);
    if (handled) event.preventDefault();
  }

  private handle(code: string, shift: boolean): boolean {
    switch (code) {
      case 'ArrowDown':
      case 'KeyJ':
        this.move(1, shift);
        return true;
      case 'ArrowUp':
      case 'KeyK':
        this.move(-1, shift);
        return true;
      case 'Home':
        this.move(-Infinity, false);
        return true;
      case 'End':
        this.move(Infinity, false);
        return true;
      case 'KeyX': {
        const active = this.active();
        if (active === null) return false;
        this.toggle(active, shift);
        return true;
      }
      case 'Escape':
        if (this.selection().size === 0) return false;
        this.clear();
        return true;
      default:
        return false;
    }
  }

  private move(delta: number, extend: boolean): void {
    const from = this.active();
    const to = step(this.ids(), from, delta);
    if (to === null) return;
    if (extend) {
      if (this.anchor === null && from !== null) this.anchor = from;
      this.toggle(to, true);
    }
    this.active.set(to);
    this.rows()
      .find((row) => row.id() === to)
      ?.focusTarget()
      .focus();
  }

  private rowOf(target: EventTarget | null): VecListRow | undefined {
    if (!(target instanceof Node)) return undefined;
    return this.rows().find((row) => row.element.contains(target));
  }
}
