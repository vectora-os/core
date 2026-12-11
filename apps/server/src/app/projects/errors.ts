// SPDX-License-Identifier: AGPL-3.0-only
import { type HttpException, HttpStatus } from '@nestjs/common';
import type { AuthorizeDecision } from '@vectora-os/authz';
import { apiError } from '../http/api-error.js';
import { ensureAllowed as ensure } from '../http/ensure-allowed.js';

export function ensureAllowed(
  decision: AuthorizeDecision,
  what: 'Project' | 'Department',
): void {
  ensure(
    decision,
    what === 'Project' ? 'PROJECT_NOT_FOUND' : 'DEPARTMENT_NOT_FOUND',
  );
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
