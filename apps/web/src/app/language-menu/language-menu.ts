// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { TuiButton, TuiDataList, TuiDropdown } from '@taiga-ui/core';
import { LOCALES, LOCALE_NAMES, type Locale } from '@vectora-os/i18n';
import { VecTooltip } from '@vectora-os/ui';
import { I18n } from '../i18n/i18n';

/**
 * The language picker, in the sidebar and on the sign-in screens: an icon that opens a list. Each
 * language is named in itself, so anyone finds theirs whatever the current one is.
 */
@Component({
  selector: 'vec-language-menu',
  imports: [TuiButton, TuiDataList, TuiDropdown, VecTooltip],
  templateUrl: './language-menu.html',
  styleUrl: './language-menu.less',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LanguageMenu {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly locales = LOCALES;
  protected readonly names = LOCALE_NAMES;
  protected readonly open = signal(false);

  /** Picks a language and closes the list; focus goes back to the icon. */
  protected choose(locale: Locale): void {
    this.open.set(false);
    this.host.nativeElement.querySelector('button')?.focus();
    void this.i18n.setLocale(locale);
  }
}
