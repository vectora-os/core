// SPDX-License-Identifier: AGPL-3.0-only
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
} from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { LOCALES, LOCALE_NAMES, type Locale } from '@vectora-os/i18n';
import { I18n } from '../i18n/i18n';

/**
 * The language picker, in the sidebar and on the sign-in screens: a native popover with a radio per
 * language, each named in itself, so anyone finds theirs whatever the current one is.
 */
@Component({
  selector: 'vec-language-menu',
  imports: [TuiButton],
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

  protected choose(locale: Locale): void {
    void this.i18n.setLocale(locale);
  }

  /** On open, focus goes to the current language, so the arrow keys work at once. */
  protected onToggle(event: Event): void {
    if ((event as ToggleEvent).newState === 'open') {
      this.host.nativeElement
        .querySelector<HTMLInputElement>('input:checked')
        ?.focus();
    }
  }
}
