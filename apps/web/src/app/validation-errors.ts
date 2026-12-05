// SPDX-License-Identifier: AGPL-3.0-only
import { tuiValidationErrorsProvider } from '@taiga-ui/core';

/**
 * Messages under form fields for the whole app. Dialogs render through Taiga's portal, outside the
 * providers of the component that opens them, so the common messages live at the root; a screen
 * adds its own (`projectValidationErrors`) where it needs more.
 */
export const appValidationErrors = tuiValidationErrorsProvider({
  required: 'Required',
  maxlength: ({ requiredLength }: { requiredLength: number }) =>
    `At most ${requiredLength} characters`,
});
