// SPDX-License-Identifier: AGPL-3.0-only
import { HttpException, type HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@vectora-os/contracts';
import { en, formatMessage, type Params } from '@vectora-os/i18n';
import { STATUS_CODES } from 'node:http';

/**
 * A refusal a person may see: a status, a machine-readable code and the text of `error.<code>` from
 * `packages/i18n`, so every code has a text in every language (the build checks it). The text here is
 * English, for logs and tests; `LocalizedErrorFilter` answers in the language of the request.
 */
export function apiError(
  status: HttpStatus,
  code: ErrorCode,
  { params, extra }: { params?: Params; extra?: Record<string, unknown> } = {},
): HttpException {
  return new HttpException(
    {
      statusCode: status,
      error: STATUS_CODES[status],
      code,
      message: formatMessage('en', en, `error.${code}`, params),
      ...(params && { params }),
      ...extra,
    },
    status,
  );
}
