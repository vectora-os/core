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
import { TuiDataList, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import type { IssuePriority, IssueStatusColor } from '@vectora-os/contracts';
import { I18n } from '../i18n/i18n';
import { OptionSearch, SEARCH_ABOVE, matchesQuery } from './option-list';
import { PriorityIcon } from './priority-icon';

export interface FilterOption {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  /** Tints the icon, as statuses are tinted everywhere else. */
  readonly color?: IssueStatusColor;
  /** A priority draws its own icon, as in the list. */
  readonly priority?: IssuePriority;
}

/**
 * One filter: a button that says what it lets through and opens the values, several at a time; more
 * than ten of them get a search field.
 */
@Component({
  selector: 'vec-filter-menu',
  imports: [OptionSearch, PriorityIcon, TuiDataList, TuiDropdown, TuiIcon],
  template: `
    <button
      class="chip"
      tuiDropdownRole="menu"
      type="button"
      [class.chip_on]="selected().length > 0"
      [tuiDropdown]="list"
      [tuiDropdownOpen]="open()"
      (tuiDropdownOpenChange)="setOpen($event)"
    >
      <span class="filter-text">{{ text() }}</span>
      <tui-icon class="status-icon" icon="@tui.chevron-down" />
    </button>
    <ng-template #list>
      @if (options().length > searchAbove) {
        <vec-option-search [(query)]="query" />
      }
      <tui-data-list
        [attr.aria-label]="name()"
        [emptyContent]="t('common.nothingFound')"
      >
        @for (option of shown(); track option.id) {
          <button
            role="menuitemcheckbox"
            tuiOption
            type="button"
            [attr.aria-checked]="isSelected(option.id)"
            [iconEnd]="isSelected(option.id) ? '@tui.check' : ''"
            (click)="toggle(option.id)"
          >
            @if (option.priority) {
              <vec-priority-icon
                class="option-icon"
                [priority]="option.priority"
              />
            } @else if (option.icon) {
              <tui-icon
                aria-hidden="true"
                [class]="'option-icon status_' + (option.color ?? 'neutral')"
                [icon]="option.icon"
              />
            }
            {{ option.label }}
          </button>
        }
      </tui-data-list>
    </ng-template>
  `,
  styleUrl: './issues.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FilterMenu {
  protected readonly t = inject(I18n).t;
  protected readonly searchAbove = SEARCH_ABOVE;

  readonly name = input.required<string>();
  readonly options = input.required<readonly FilterOption[]>();
  /** Ids of the chosen options; none lets everything through. */
  readonly selected = input.required<readonly string[]>();
  readonly selectedChange = output<string[]>();

  protected readonly open = signal(false);
  protected readonly query = signal('');
  protected readonly shown = computed(() => {
    const query = this.query().trim();
    return query
      ? this.options().filter((o) => matchesQuery(o.label, query))
      : this.options();
  });

  protected setOpen(open: boolean): void {
    this.open.set(open);
    if (!open) this.query.set('');
  }
  protected readonly text = computed(() => {
    const selected = this.selected();
    if (selected.length === 0) return this.name();
    const value =
      selected.length === 1
        ? (this.options().find((o) => o.id === selected[0])?.label ??
          selected[0])
        : String(selected.length);
    return this.t('issues.filterValue', { name: this.name(), value });
  });

  protected isSelected(id: string): boolean {
    return this.selected().includes(id);
  }

  protected toggle(id: string): void {
    const selected = this.selected();
    this.selectedChange.emit(
      selected.includes(id)
        ? selected.filter((s) => s !== id)
        : [...selected, id],
    );
  }
}
