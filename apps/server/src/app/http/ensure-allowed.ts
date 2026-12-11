// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus, InternalServerErrorException } from '@nestjs/common';
import { type AuthorizeDecision, denialStatus } from '@vectora-os/authz';
import type { ErrorCode } from '@vectora-os/contracts';
import { apiError } from './api-error.js';

/**
 * The one place that turns a denial into the HTTP answer. Without a role the answer is 404 with the
 * code of a missing object, which hides what the caller cannot see.
 */
export function ensureAllowed(
  decision: AuthorizeDecision,
  notFound: ErrorCode,
): void {
  if (decision.allowed) return;
  switch (denialStatus(decision.reason)) {
    case 'not_found':
      throw apiError(HttpStatus.NOT_FOUND, notFound);
    case 'forbidden':
      throw apiError(HttpStatus.FORBIDDEN, 'NOT_ALLOWED');
    case 'invalid':
      throw new InternalServerErrorException();
  }
}
