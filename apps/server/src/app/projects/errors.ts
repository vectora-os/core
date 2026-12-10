// SPDX-License-Identifier: AGPL-3.0-only
import {
  type HttpException,
  HttpStatus,
  InternalServerErrorException,
} from '@nestjs/common';
import { type AuthorizeDecision, denialStatus } from '@vectora-os/authz';
import { apiError } from '../http/api-error.js';

/** One place that turns a denial into the HTTP answer (404 hides what the caller cannot see). */
export function ensureAllowed(
  decision: AuthorizeDecision,
  what: 'Project' | 'Department',
): void {
  if (decision.allowed) return;
  switch (denialStatus(decision.reason)) {
    case 'not_found':
      throw apiError(
        HttpStatus.NOT_FOUND,
        what === 'Project' ? 'PROJECT_NOT_FOUND' : 'DEPARTMENT_NOT_FOUND',
      );
    case 'forbidden':
      throw apiError(HttpStatus.FORBIDDEN, 'NOT_ALLOWED');
    case 'invalid':
      throw new InternalServerErrorException();
  }
}

export const isUniqueViolation = (error: unknown, constraint: string) => {
  const cause = (error as { cause?: { code?: string; constraint?: string } })
    ?.cause;
  const own = error as { code?: string; constraint?: string };
  return [cause, own].some(
    (e) => e?.code === '23505' && e?.constraint === constraint,
  );
};

export function userNotFound(): HttpException {
  return apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'USER_NOT_FOUND');
}
