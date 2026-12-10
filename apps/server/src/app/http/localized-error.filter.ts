// SPDX-License-Identifier: AGPL-3.0-only
import { type ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import {
  acceptedLocale,
  formatMessage,
  hasMessage,
  type Locale,
  type Params,
} from '@vectora-os/i18n';
import { CATALOGS } from '@vectora-os/i18n/catalogs';
import type { IncomingMessage } from 'node:http';

interface Coded {
  code?: unknown;
  params?: Params;
}

function text(
  locale: Locale,
  kind: 'error' | 'validation',
  { code, params }: Coded,
): string | null {
  const key = `${kind}.${String(code)}`;
  return hasMessage(key)
    ? formatMessage(locale, CATALOGS[locale], key, params)
    : null;
}

/** The error with the texts of its codes in `locale`; what has no code stays as it is. */
export function localizeError(
  error: HttpException,
  locale: Locale,
): HttpException {
  const body: unknown = error.getResponse();
  // Errors are made in English.
  if (locale === 'en' || typeof body !== 'object' || body === null)
    return error;
  const message = text(locale, 'error', body);
  if (message === null) return error;
  const { issues } = body as { issues?: unknown };
  return new HttpException(
    {
      ...body,
      message,
      ...(Array.isArray(issues) && {
        issues: (issues as Coded[]).map((issue) => ({
          ...issue,
          message:
            text(locale, 'validation', issue) ??
            text(locale, 'validation', { code: 'INVALID' }),
        })),
      }),
    },
    error.getStatus(),
    { cause: error },
  );
}

/**
 * Answers refusals in the language the request asks for (`Accept-Language`, VX-151). Only errors
 * made by `apiError()` and `parseRequest()` carry a code, so `/mcp` keeps its English texts.
 */
@Catch(HttpException)
export class LocalizedErrorFilter extends BaseExceptionFilter<HttpException> {
  override catch(error: HttpException, host: ArgumentsHost): void {
    const { headers } = host.switchToHttp().getRequest<IncomingMessage>();
    super.catch(
      localizeError(error, acceptedLocale(headers['accept-language'])),
      host,
    );
  }
}
