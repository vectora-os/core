// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  type TemplateRef,
  afterNextRender,
  computed,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { TuiInput, TuiTextfield } from '@taiga-ui/core';
import { TuiDataListWrapper } from '@taiga-ui/kit';
import { I18n } from '../i18n/i18n';

/** Longer lists than this get a search field. */
export const SEARCH_ABOVE = 10;

/** Whether `label` has every word of `query`, in any case. */
export function matchesQuery(label: string, query: string): boolean {
  const text = label.toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/**
 * The search field at the top of a long list in a dropdown. It takes focus when the list opens;
 * `↓` goes on to the options.
 */
@Component({
  selector: 'vec-option-search',
  imports: [TuiInput, TuiTextfield],
  template: `
    <tui-textfield iconStart="@tui.search" tuiTextfieldSize="s">
      <input
        autocomplete="off"
        tuiInput
        type="search"
        [attr.aria-label]="t('common.search')"
        [placeholder]="t('common.search')"
        [value]="query()"
        (input)="query.set($any($event.target).value)"
        (keydown.arrowDown)="toOptions($event)"
      />
    </tui-textfield>
  `,
  styles: `
    :host {
      display: block;
      padding: var(--space-1);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OptionSearch {
  protected readonly t = inject(I18n).t;
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly query = model('');

  constructor() {
    afterNextRender(() => this.host.querySelector('input')?.focus());
  }

  protected toOptions(event: Event): void {
    const option = this.host.parentElement?.querySelector<HTMLElement>(
      '[tuiOption]:not([disabled])',
    );
    if (!option) return;
    event.preventDefault();
    option.focus();
  }
}

/**
 * The options of a select, with a search field once there are more than ten. Goes where
 * `<tui-data-list-wrapper *tuiDropdown>` would.
 */
@Component({
  selector: 'vec-option-list',
  imports: [OptionSearch, TuiDataListWrapper],
  template: `
    @if (items().length > searchAbove) {
      <vec-option-search [(query)]="query" />
    }
    @if (itemContent(); as content) {
      <tui-data-list-wrapper
        [emptyContent]="t('common.nothingFound')"
        [itemContent]="content"
        [items]="shown()"
      />
    } @else {
      <tui-data-list-wrapper
        [emptyContent]="t('common.nothingFound')"
        [items]="shown()"
      />
    }
  `,
  styles: `
    :host {
      display: block;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OptionList<T> {
  protected readonly t = inject(I18n).t;
  protected readonly searchAbove = SEARCH_ABOVE;
  readonly items = input.required<readonly T[]>();
  /** The words an option is found by. */
  readonly label = input.required<(item: T) => string>();
  readonly itemContent = input<TemplateRef<unknown>>();
  protected readonly query = signal('');
  protected readonly shown = computed(() => {
    const query = this.query().trim();
    const label = this.label();
    return query
      ? this.items().filter((item) => matchesQuery(label(item), query))
      : this.items();
  });
}
