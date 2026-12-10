// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus } from '@nestjs/common';
import { VALIDATION_CODES, type ValidationCode } from '@vectora-os/contracts';
import { en, formatMessage, type Params } from '@vectora-os/i18n';
import { apiError } from './api-error.js';

/** What of a zod issue is needed to say what is wrong, without the value that was sent. */
interface Issue {
  path: PropertyKey[];
  message: string;
  code?: string;
  origin?: string;
  format?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
}

/** A zod schema, or anything with the same `safeParse`. */
export interface Schema<T> {
  safeParse(
    input: unknown,
  ):
    { success: true; data: T } | { success: false; error: { issues: Issue[] } };
}

function reason(issue: Issue): { code: ValidationCode; params?: Params } {
  // A schema's own check names its code as the message.
  const own = VALIDATION_CODES.find((code) => code === issue.message);
  if (own) return { code: own };
  const isText = issue.origin === 'string';
  if (issue.code === 'too_small' && issue.minimum !== undefined) {
    const min = Number(issue.minimum);
    if (!isText) return { code: 'TOO_SMALL', params: { min } };
    return min <= 1
      ? { code: 'REQUIRED' }
      : { code: 'TOO_SHORT', params: { count: min } };
  }
  if (issue.code === 'too_big' && issue.maximum !== undefined) {
    const max = Number(issue.maximum);
    return isText
      ? { code: 'TOO_LONG', params: { count: max } }
      : { code: 'TOO_LARGE', params: { max } };
  }
  if (issue.format === 'email') return { code: 'INVALID_EMAIL' };
  return { code: 'INVALID' };
}

/** Parses a request body or query; a failure answers 400 with field paths, codes and messages. */
export function parseRequest<T>(schema: Schema<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw apiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', {
      extra: {
        // Request values never come back: they may hold anything the client sent.
        issues: result.error.issues.map((issue) => {
          const { code, params } = reason(issue);
          return {
            path: issue.path.map(String).join('.'),
            code,
            message: formatMessage('en', en, `validation.${code}`, params),
            ...(params && { params }),
          };
        }),
      },
    });
  }
  return result.data;
}
