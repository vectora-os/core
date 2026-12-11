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
import { I18n } from '../i18n/i18n';

export interface FilterOption {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
}

/** One filter: a button that says what it lets through and opens the values, several at a time. */
@Component({
  selector: 'vec-filter-menu',
  imports: [TuiDataList, TuiDropdown, TuiIcon],
  template: `
    <button
      class="chip"
      tuiDropdownRole="menu"
      type="button"
      [class.chip_on]="selected().length > 0"
      [tuiDropdown]="list"
      [tuiDropdownOpen]="open()"
      (tuiDropdownOpenChange)="open.set($event)"
    >
      <span class="filter-text">{{ text() }}</span>
      <tui-icon class="status-icon" icon="@tui.chevron-down" />
    </button>
    <ng-template #list>
      <tui-data-list [attr.aria-label]="name()">
        @for (option of options(); track option.id) {
          <button
            role="menuitemcheckbox"
            tuiOption
            type="button"
            [attr.aria-checked]="isSelected(option.id)"
            [iconEnd]="isSelected(option.id) ? '@tui.check' : ''"
            [iconStart]="option.icon ?? ''"
            (click)="toggle(option.id)"
          >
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
  private readonly t = inject(I18n).t;

  readonly name = input.required<string>();
  readonly options = input.required<readonly FilterOption[]>();
  /** Ids of the chosen options; none lets everything through. */
  readonly selected = input.required<readonly string[]>();
  readonly selectedChange = output<string[]>();

  protected readonly open = signal(false);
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
