// SPDX-License-Identifier: AGPL-3.0-only
import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { type AuthorizeDecision, denialStatus } from '@vectora-os/authz';

export function conflict(code: string, message: string, extra: object = {}) {
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code,
    message,
    ...extra,
  });
}

/** One place that turns a denial into the HTTP answer (404 hides what the caller cannot see). */
export function ensureAllowed(
  decision: AuthorizeDecision,
  what: 'Project' | 'Department',
): void {
  if (decision.allowed) return;
  switch (denialStatus(decision.reason)) {
    case 'not_found':
      throw new NotFoundException(`${what} not found`);
    case 'forbidden':
      throw new ForbiddenException('Not allowed');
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

export function userNotFound(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
    error: 'Unprocessable Entity',
    code: 'USER_NOT_FOUND',
    message: 'No account with this email',
  });
}
