// SPDX-License-Identifier: AGPL-3.0-only
import { BadRequestException, HttpStatus } from '@nestjs/common';

/** A zod schema, or anything with the same `safeParse`. */
export interface Schema<T> {
  safeParse(input: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: { path: PropertyKey[]; message: string }[] };
      };
}

/** Parses a request body or query; a failure answers 400 with field paths and messages only. */
export function parseRequest<T>(schema: Schema<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Invalid request',
      // Request values never come back: they may hold anything the client sent.
      issues: result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    });
  }
  return result.data;
}
