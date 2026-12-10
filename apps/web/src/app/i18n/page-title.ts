// SPDX-License-Identifier: AGPL-3.0-only
import { inject } from '@angular/core';
import type { ResolveFn } from '@angular/router';
import type { PlainKey } from '@vectora-os/i18n';
import { I18n } from './i18n';

/** The browser title of a route: "Projects · Vectora OS". */
export function pageTitle(key: PlainKey): ResolveFn<string> {
  return () => {
    const { t } = inject(I18n);
    return t('page.title', { page: t(key) });
  };
}
