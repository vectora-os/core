// SPDX-License-Identifier: AGPL-3.0-only
import { taigaTexts } from './i18n/taiga-texts';
import { I18n } from './i18n/i18n';
import { languageInterceptor } from './i18n/language.interceptor';
import {
  provideHttpClient,
  withFetch,
  withInterceptors,
  withXsrfConfiguration,
} from '@angular/common/http';
import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';
import { CSRF_COOKIE, CSRF_HEADER } from '@vectora-os/contracts';
import { appRoutes } from './app.routes';
import { sessionInterceptor } from './auth/session.interceptor';
import { appValidationErrors } from './validation-errors';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Route params and data bind to component inputs; query strings do not (they are attacker-controlled).
    provideRouter(appRoutes, withComponentInputBinding({ queryParams: false })),
    // The session's CSRF token (VX-ADR-32): HttpClient copies the XSRF-TOKEN cookie into the
    // X-XSRF-TOKEN header of every same-origin POST/PUT/PATCH/DELETE.
    provideHttpClient(
      withFetch(),
      withXsrfConfiguration({
        cookieName: CSRF_COOKIE,
        headerName: CSRF_HEADER,
      }),
      withInterceptors([languageInterceptor, sessionInterceptor]),
    ), // The language is known before the first render (VX-151).
    provideAppInitializer(() => inject(I18n).init()),
    provideTaiga(),
    taigaTexts,
    appValidationErrors,
  ],
};
