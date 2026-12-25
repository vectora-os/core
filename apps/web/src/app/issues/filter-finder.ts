// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { I18n } from '../i18n/i18n';
import { PickerField } from '../picker/picker';
import type { FilterOption } from './filter-menu';
import { matchesQuery } from './option-list';
import { PriorityIcon } from './priority-icon';

/** One filter and its values; `count` is how many issues a value would show, when it is known. */
export interface FilterGroup {
  readonly id: string;
  readonly name: string;
  readonly options: readonly (FilterOption & { readonly count?: number })[];
}

/** A value chosen or given up. */
export interface FilterToggle {
  readonly filter: string;
  readonly value: string;
}

interface Row extends FilterToggle {
  readonly name: string;
  readonly option: FilterGroup['options'][number];
  readonly on: boolean;
}

let finders = 0;

/**
 * Every value of every filter in one searchable list (VX-164): `F`, "urg", Enter filters by
 * "Priority › Urgent". It stays open for the next value; Enter or a press on a chosen one gives it
 * up. A value that would show nothing is left out until it is typed.
 */
@Component({
  selector: 'vec-filter-finder',
  imports: [PickerField, PriorityIcon, TuiDropdown, TuiIcon],
  template: `
    <button
      aria-keyshortcuts="f"
      class="trigger"
      tuiDropdownRole="dialog"
      type="button"
      [attr.aria-expanded]="open()"
      [tuiDropdown]="menu"
      [tuiDropdownOpen]="open()"
      (tuiDropdownOpenChange)="setOpen($event)"
    >
      <tui-icon aria-hidden="true" class="icon" icon="@tui.list-filter" />
      {{ t('issues.filter') }}
      <kbd aria-hidden="true" class="key">F</kbd>
    </button>
    <ng-template #menu>
      <div class="menu">
        <div class="search">
          <input
            aria-autocomplete="list"
            aria-expanded="true"
            autocomplete="off"
            class="field"
            role="combobox"
            type="text"
            [attr.aria-activedescendant]="activeId()"
            [attr.aria-controls]="listId"
            [attr.aria-label]="t('issues.filterBy')"
            [placeholder]="t('issues.filterBy')"
            [value]="query()"
            [vecPickerField]="t('issues.filters')"
            (input)="onInput($any($event.target).value)"
            (keydown)="onKey($event)"
          />
        </div>
        <ul
          aria-multiselectable="true"
          class="options"
          role="listbox"
          [attr.aria-label]="t('issues.filters')"
          [id]="listId"
        >
          @for (
            row of rows();
            track row.filter + ':' + row.value;
            let i = $index
          ) {
            <li
              class="option"
              role="option"
              tabindex="-1"
              [attr.aria-selected]="row.on"
              [class.option_active]="i === active()"
              [id]="listId + '-' + i"
              (click)="toggle(row)"
              (keydown.enter)="toggle(row)"
              (mousedown)="$event.preventDefault()"
              (mousemove)="active.set(i)"
            >
              <span class="content">
                <span class="group">{{ row.name }}</span>
                <span aria-hidden="true" class="group">›</span>
                @if (row.option.priority) {
                  <vec-priority-icon
                    class="icon"
                    [priority]="row.option.priority"
                  />
                } @else if (row.option.icon) {
                  <tui-icon
                    aria-hidden="true"
                    [class]="'icon status_' + (row.option.color ?? 'neutral')"
                    [icon]="row.option.icon"
                  />
                }
                <span class="label">{{ row.option.label }}</span>
              </span>
              @if (row.on) {
                <tui-icon aria-hidden="true" class="check" icon="@tui.check" />
              }
              @if (row.option.count !== undefined) {
                <span class="count">{{ row.option.count }}</span>
              }
            </li>
          } @empty {
            <li class="empty" role="presentation">
              {{ t('common.nothingFound') }}
            </li>
          }
        </ul>
      </div>
    </ng-template>
  `,
  styleUrls: ['../picker/picker.css', './filter-finder.less'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FilterFinder {
  protected readonly t = inject(I18n).t;

  readonly groups = input.required<readonly FilterGroup[]>();
  /** The chosen values by filter. */
  readonly selected = input.required<Record<string, readonly string[]>>();
  readonly toggled = output<FilterToggle>();

  protected readonly listId = `filter-finder-${++finders}`;
  protected readonly open = signal(false);
  protected readonly query = signal('');
  protected readonly active = signal(0);

  protected readonly rows = computed<Row[]>(() => {
    const query = this.query().trim();
    return this.groups().flatMap((group) =>
      group.options.flatMap((option) => {
        const on = this.selected()[group.id]?.includes(option.id) ?? false;
        const shown = query
          ? matchesQuery(`${group.name} ${option.label}`, query)
          : on || option.count !== 0;
        return shown
          ? [
              {
                filter: group.id,
                value: option.id,
                name: group.name,
                option,
                on,
              },
            ]
          : [];
      }),
    );
  });
  protected readonly activeId = computed(() =>
    this.rows().length > 0 ? `${this.listId}-${this.active()}` : null,
  );

  /** Opens the list with its field focused, as `F` does. */
  openMenu(): void {
    this.setOpen(true);
  }

  protected setOpen(open: boolean): void {
    this.open.set(open);
    if (!open) return;
    this.query.set('');
    this.active.set(0);
  }

  protected onInput(text: string): void {
    this.query.set(text);
    this.active.set(0);
  }

  protected onKey(event: KeyboardEvent): void {
    const rows = this.rows();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.active.update((i) => (i + step + rows.length) % rows.length);
      (event.target as HTMLElement).ownerDocument
        .getElementById(`${this.listId}-${this.active()}`)
        // Not in every environment (tests): scrolling is a nicety.
        ?.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const row = rows[this.active()];
      if (row) this.toggle(row);
    } else if (event.key === 'Tab') {
      this.open.set(false);
    }
  }

  protected toggle({ filter, value }: FilterToggle): void {
    this.toggled.emit({ filter, value });
  }
}
