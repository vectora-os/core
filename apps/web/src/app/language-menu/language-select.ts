// SPDX-License-Identifier: AGPL-3.0-only
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiDropdown, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit';
import { LOCALES, LOCALE_NAMES, type Locale } from '@vectora-os/i18n';
import { I18n } from '../i18n/i18n';

/**
 * The language picker of the sign-in and setup screens: a select that shows the current language.
 * Each language is named in itself, so anyone finds theirs whatever the current one is.
 */
@Component({
  selector: 'vec-language-select',
  imports: [
    FormsModule,
    TuiChevron,
    TuiDataListWrapper,
    TuiDropdown,
    TuiSelect,
    TuiTextfield,
  ],
  template: `
    <tui-textfield
      tuiChevron
      tuiTextfieldSize="s"
      [stringify]="nameOf"
      [tuiTextfieldCleaner]="false"
    >
      <input
        tuiSelect
        [attr.aria-label]="t('shell.language')"
        [ngModel]="i18n.locale()"
        (ngModelChange)="choose($event)"
      />
      <tui-data-list-wrapper
        *tuiDropdown
        [itemContent]="option"
        [items]="locales"
      />
    </tui-textfield>
    <ng-template #option let-locale>
      <span [attr.lang]="locale">{{ nameOf(locale) }}</span>
    </ng-template>
  `,
  styles: `
    :host {
      display: block;
      inline-size: 9rem;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LanguageSelect {
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly locales = LOCALES;
  protected readonly nameOf = (locale: Locale) => LOCALE_NAMES[locale];

  protected choose(locale: Locale): void {
    void this.i18n.setLocale(locale);
  }
}
