// SPDX-License-Identifier: AGPL-3.0-only
import { HttpErrorResponse } from '@angular/common/http';
import type { ApiError } from '@vectora-os/contracts';
import {
  type MessageKey,
  type Params,
  type Translate,
  hasMessage,
} from '@vectora-os/i18n';

/** The machine-readable `code` of a refused request (`VERSION_CONFLICT`, …), if the body has one. */
export function errorCode(error: unknown): string | undefined {
  if (!(error instanceof HttpErrorResponse)) return undefined;
  const code = (error.error as Partial<ApiError> | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * A message for the person at the screen: the first invalid field, as the server said it in the
 * language on screen; else the catalog's text for the code; else the server's message or `fallback`.
 */
export function errorMessage(
  t: Translate,
  error: unknown,
  fallback: string,
): string {
  if (!(error instanceof HttpErrorResponse)) return fallback;
  if (error.status === 0) return t('error.OFFLINE');
  if (error.status === 429) return t('error.TOO_MANY_ATTEMPTS');
  const body = error.error as Partial<ApiError> | null;
  const issue = Array.isArray(body?.issues) ? body.issues[0]?.message : null;
  if (typeof issue === 'string' && issue) return issue;
  const key = `error.${errorCode(error)}`;
  if (hasMessage(key)) {
    // A code read at run time: its parameters are checked by the server, not the compiler.
    const translate = t as (key: MessageKey, params?: Params) => string;
    const text = translate(key, body?.params);
    // A parameter the server did not send: its own message is better than a bare `{key}`.
    if (!/\{\w+\}/.test(text)) return text;
  }
  if (typeof body?.message === 'string' && body.message) return body.message;
  return fallback;
}
