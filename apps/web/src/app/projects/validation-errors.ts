// SPDX-License-Identifier: AGPL-3.0-only
import { Directive, inject } from '@angular/core';
import { I18n } from '../i18n/i18n';
import { tuiValidationErrorsProvider } from '@taiga-ui/core';

/** Messages under the project form fields; the key's rule comes from contracts. */
export const projectValidationErrors = tuiValidationErrorsProvider(() => {
  const { t } = inject(I18n);
  return {
    required: () => t('validation.REQUIRED'),
    email: () => t('validation.INVALID_EMAIL'),
    pattern: () => t('validation.PROJECT_KEY_FORMAT'),
    maxlength: ({ requiredLength: count }: { requiredLength: number }) =>
      t('validation.TOO_LONG', { count }),
  };
});

/**
 * The same messages on an element, for a form in a dialog: Taiga renders a dialog's template in its
 * portal, where providers of the component that declares it do not reach.
 */
@Directive({
  selector: '[vecProjectValidationErrors]',
  providers: [projectValidationErrors],
})
export class ProjectValidationErrors {}
