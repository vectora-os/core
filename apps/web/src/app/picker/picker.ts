// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  booleanAttribute,
  Component,
  Directive,
  ElementRef,
  Injector,
  type TemplateRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { matchesQuery } from '../issues/option-list';

/** One value to choose. `keywords` are more words it is found by. */
export interface PickerOption {
  readonly id: string;
  readonly label: string;
  readonly keywords?: string;
}

/** What an option template gets: the option, or the chosen one on the button. */
export interface PickerContext {
  readonly $implicit: PickerOption;
}

let pickers = 0;

/**
 * The menu's field, rendered in Taiga's portal: it takes focus once it is on screen, and names the
 * portal's dialog (Taiga gives it the role, not a name) after the property.
 */
@Directive({ selector: '[vecPickerField]' })
export class PickerField {
  readonly vecPickerField = input.required<string>();

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      element
        .closest('tui-dropdown')
        ?.setAttribute('aria-label', this.vecPickerField());
      element.focus();
    });
  }
}

/**
 * Choosing one value of a property (docs/ux.md §1, §4), as in Linear: a quiet button shows the value;
 * it, or the property's key, opens a menu with a field ("Change status…") and the options. Typing
 * narrows them by words; ↑ ↓ choose, Enter takes it; with the field empty a digit takes the option
 * numbered so (1–9, and 0 for the "none" option). Escape closes the menu and gives focus back to the
 * button. The field is a combobox and the options a listbox, so a screen reader follows along.
 */
@Component({
  selector: 'vec-picker',
  imports: [NgTemplateOutlet, PickerField, TuiDropdown, TuiIcon],
  template: `
    <button
      #trigger
      class="trigger"
      tuiDropdownRole="dialog"
      type="button"
      [attr.aria-busy]="busy()"
      [attr.aria-describedby]="describedBy()"
      [attr.aria-expanded]="open()"
      [attr.aria-keyshortcuts]="shortcut()?.toLowerCase() ?? null"
      [attr.aria-label]="
        current() ? label() + ': ' + current()?.label : label()
      "
      [disabled]="disabled()"
      [tuiDropdown]="menu"
      [tuiDropdownOpen]="open()"
      (tuiDropdownOpenChange)="setOpen($event)"
    >
      @if (current(); as chosen) {
        <ng-container
          [ngTemplateOutlet]="triggerTemplate() ?? optionTemplate() ?? plain"
          [ngTemplateOutletContext]="{ $implicit: chosen }"
        />
      } @else {
        <span class="label label_empty">{{ label() }}</span>
      }
    </button>
    <ng-template #plain let-option>
      <span class="label">{{ option.label }}</span>
    </ng-template>
    <ng-template #menu>
      <div class="menu">
        <div class="search">
          <input
            autocomplete="off"
            class="field"
            role="combobox"
            [vecPickerField]="label()"
            type="text"
            aria-autocomplete="list"
            [attr.aria-activedescendant]="activeId()"
            [attr.aria-controls]="listId"
            [attr.aria-label]="placeholder()"
            aria-expanded="true"
            [placeholder]="placeholder()"
            [value]="query()"
            (input)="onInput($any($event.target).value)"
            (keydown)="onKey($event)"
          />
          @if (shortcut(); as key) {
            <kbd aria-hidden="true" class="key">{{ key }}</kbd>
          }
        </div>
        <ul
          class="options"
          role="listbox"
          [attr.aria-label]="label()"
          [id]="listId"
        >
          @for (option of shown(); track option.id; let i = $index) {
            <li
              class="option"
              role="option"
              [attr.aria-selected]="option.id === value()"
              [class.option_active]="i === active()"
              tabindex="-1"
              [id]="listId + '-' + i"
              (click)="pick(option)"
              (keydown.enter)="pick(option)"
              (mousedown)="$event.preventDefault()"
              (mousemove)="active.set(i)"
            >
              <span class="content">
                <ng-container
                  [ngTemplateOutlet]="optionTemplate() ?? plain"
                  [ngTemplateOutletContext]="{ $implicit: option }"
                />
              </span>
              @if (option.id === value()) {
                <tui-icon aria-hidden="true" class="check" icon="@tui.check" />
              }
              @if (digitOf(option); as digit) {
                <kbd aria-hidden="true" class="digit">{{ digit }}</kbd>
              }
            </li>
          } @empty {
            <li class="empty" role="presentation">{{ emptyText() }}</li>
          }
        </ul>
      </div>
    </ng-template>
  `,
  styleUrl: './picker.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.chip]': 'chip()' },
})
export class VecPicker {
  private readonly injector = inject(Injector);
  private readonly trigger =
    viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly document = inject(DOCUMENT);

  /** The property's name ("Status"), for the button and the list. */
  readonly label = input.required<string>();
  /** The field's text ("Change status…"). */
  readonly placeholder = input.required<string>();
  /** Said when typing matches nothing. */
  readonly emptyText = input.required<string>();
  readonly options = input.required<readonly PickerOption[]>();
  /** The id of the chosen option. */
  readonly value = input.required<string>();
  /** The key that opens the menu from the page, shown in the field. */
  readonly shortcut = input<string | null>(null);
  /** The option that 0 takes ("No assignee", "No priority"); the others are numbered from 1. */
  readonly zeroId = input<string | null>(null);
  readonly busy = input(false);
  readonly disabled = input(false);
  /** A chip with a frame at rest, as in a row of properties (the quick create window); quiet without. */
  /** The id of a message about the value (an error), read with the button. */
  readonly describedBy = input<string | null>(null);
  readonly chip = input(false, { transform: booleanAttribute });
  /** How an option looks, on the button and in the list; the label alone without it. */
  readonly optionTemplate = input<TemplateRef<PickerContext> | null>(null);
  /** How the chosen option looks on the button, when it is not as in the list (an icon alone). */
  readonly triggerTemplate = input<TemplateRef<PickerContext> | null>(null);
  readonly picked = output<string>();

  protected readonly listId = `picker-${++pickers}`;
  protected readonly open = signal(false);
  protected readonly query = signal('');
  protected readonly active = signal(0);

  protected readonly current = computed(() =>
    this.options().find((o) => o.id === this.value()),
  );
  protected readonly shown = computed(() => {
    const query = this.query().trim();
    return query
      ? this.options().filter((o) =>
          matchesQuery(`${o.label} ${o.keywords ?? ''}`, query),
        )
      : this.options();
  });
  protected readonly activeId = computed(() =>
    this.shown().length > 0 ? `${this.listId}-${this.active()}` : null,
  );

  /** Digits of the options, as shown and as typed: 0 for `zeroId`, then 1–9 in order. */
  private readonly digits = computed(() => {
    const digits = new Map<string, number>();
    let next = 1;
    for (const option of this.options()) {
      if (option.id === this.zeroId()) digits.set(option.id, 0);
      else if (next <= 9) digits.set(option.id, next++);
    }
    return digits;
  });

  /** The digit shown beside an option, as text (so 0 shows too); none while searching. */
  protected digitOf(option: PickerOption): string | null {
    if (this.query()) return null;
    const digit = this.digits().get(option.id);
    return digit === undefined ? null : String(digit);
  }

  /** Opens the menu with the field focused, as the property's key does. */
  openMenu(): void {
    if (this.disabled()) return;
    this.setOpen(true);
  }

  protected setOpen(open: boolean): void {
    this.open.set(open);
    if (!open) return;
    this.query.set('');
    const chosen = this.options().findIndex((o) => o.id === this.value());
    this.active.set(Math.max(0, chosen));
  }

  protected onInput(text: string): void {
    this.query.set(text);
    this.active.set(0);
  }

  protected onKey(event: KeyboardEvent): void {
    const count = this.shown().length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (count === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.active.update((i) => (i + step + count) % count);
      this.scrollToActive();
    } else if (event.key === 'Home' || event.key === 'End') {
      if (this.query() || count === 0) return;
      event.preventDefault();
      this.active.set(event.key === 'Home' ? 0 : count - 1);
      this.scrollToActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = this.shown()[this.active()];
      if (option) this.pick(option);
    } else if (event.key === 'Escape') {
      // Only the menu closes, not a dialog or the page around it.
      event.preventDefault();
      event.stopPropagation();
      this.close();
    } else if (event.key === 'Tab') {
      this.open.set(false);
    } else if (/^[0-9]$/.test(event.key) && !this.query()) {
      const digit = Number(event.key);
      const option = this.options().find(
        (o) => this.digits().get(o.id) === digit,
      );
      if (!option) return;
      event.preventDefault();
      this.pick(option);
    }
  }

  protected pick(option: PickerOption): void {
    if (option.id !== this.value()) this.picked.emit(option.id);
    this.close();
  }

  private close(): void {
    this.open.set(false);
    afterNextRender(() => this.trigger().nativeElement.focus(), {
      injector: this.injector,
    });
  }

  private scrollToActive(): void {
    afterNextRender(
      () =>
        this.document
          .getElementById(`${this.listId}-${this.active()}`)
          // Not in every environment (tests): scrolling is a nicety.
          ?.scrollIntoView?.({ block: 'nearest' }),
      { injector: this.injector },
    );
  }
}
