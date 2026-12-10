// SPDX-License-Identifier: AGPL-3.0-only
import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { I18n } from './i18n';

/** The server answers refusals in the language on screen, whatever the browser's own is. */
export const languageInterceptor: HttpInterceptorFn = (req, next) =>
  next(
    req.url.startsWith('/api/')
      ? req.clone({ setHeaders: { 'Accept-Language': inject(I18n).locale() } })
      : req,
  );
