// SPDX-License-Identifier: AGPL-3.0-only
import { inject } from '@angular/core';
import { I18n } from '../i18n/i18n';
import { tuiValidationErrorsProvider } from '@taiga-ui/core';

/**
 * Messages under the sign-in and setup fields. Each `tui-error` is a polite live region with an id
 * the field points at (`aria-describedby`), so the message is read with the field it belongs to.
 */
export const validationErrors = tuiValidationErrorsProvider(() => {
  const { t } = inject(I18n);
  return {
    required: () => t('validation.REQUIRED'),
    email: () => t('validation.INVALID_EMAIL'),
    minlength: ({ requiredLength: count }: { requiredLength: number }) =>
      t('validation.TOO_SHORT', { count }),
    maxlength: ({ requiredLength: count }: { requiredLength: number }) =>
      t('validation.TOO_LONG', { count }),
  };
});
