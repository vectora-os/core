// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus, InternalServerErrorException } from '@nestjs/common';
import { apiError } from '../http/api-error.js';
import { type AuthorizeDecision, denialStatus } from '@vectora-os/authz';

/** One place that turns a denial into the HTTP answer: 404 hides what the caller cannot see. */
export function ensureAllowed(
  decision: AuthorizeDecision,
  what: 'Issue' | 'Project',
): void {
  if (decision.allowed) return;
  switch (denialStatus(decision.reason)) {
    case 'not_found':
      throw apiError(
        HttpStatus.NOT_FOUND,
        what === 'Issue' ? 'ISSUE_NOT_FOUND' : 'PROJECT_NOT_FOUND',
      );
    case 'forbidden':
      throw apiError(HttpStatus.FORBIDDEN, 'NOT_ALLOWED');
    case 'invalid':
      throw new InternalServerErrorException();
  }
}
