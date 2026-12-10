// SPDX-License-Identifier: AGPL-3.0-only
import {
  type InjectionToken,
  type Signal,
  computed,
  inject,
} from '@angular/core';
import {
  TUI_CLEAR_WORD,
  TUI_CLOSE_WORD,
  TUI_DEFAULT_ERROR_MESSAGE,
  TUI_NOTHING_FOUND_MESSAGE,
} from '@taiga-ui/core';
import { TUI_PASSWORD_TEXTS } from '@taiga-ui/kit';
import type { Translate } from '@vectora-os/i18n';
import { I18n } from './i18n';

function text<T>(token: InjectionToken<Signal<T>>, value: (t: Translate) => T) {
  return {
    provide: token,
    useFactory: () => {
      const { t } = inject(I18n);
      return computed(() => value(t));
    },
  };
}

/**
 * The texts Taiga UI says itself (the close button of a dialog, the eye of a password field), from
 * our catalog. A new Taiga component with words of its own adds its token here.
 */
export const taigaTexts = [
  text(TUI_CLOSE_WORD, (t) => t('common.close')),
  text(TUI_CLEAR_WORD, (t) => t('taiga.clear')),
  text(TUI_NOTHING_FOUND_MESSAGE, (t) => t('taiga.nothingFound')),
  text(TUI_DEFAULT_ERROR_MESSAGE, (t) => t('taiga.invalid')),
  text(
    TUI_PASSWORD_TEXTS,
    (t) => [t('taiga.showPassword'), t('taiga.hidePassword')] as const,
  ),
];
