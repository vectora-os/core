// SPDX-License-Identifier: AGPL-3.0-only
import { inject } from '@angular/core';
import { I18n } from './i18n/i18n';
import { tuiValidationErrorsProvider } from '@taiga-ui/core';

/**
 * Messages under form fields for the whole app. Dialogs render through Taiga's portal, outside the
 * providers of the component that opens them, so the common messages live at the root; a screen
 * adds its own (`projectValidationErrors`) where it needs more.
 */
export const appValidationErrors = tuiValidationErrorsProvider(() => {
  const { t } = inject(I18n);
  return {
    required: () => t('validation.REQUIRED'),
    maxlength: ({ requiredLength: count }: { requiredLength: number }) =>
      t('validation.TOO_LONG', { count }),
  };
});
