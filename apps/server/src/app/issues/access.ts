// SPDX-License-Identifier: AGPL-3.0-only
import {
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { type AuthorizeDecision, denialStatus } from '@vectora-os/authz';

/** One place that turns a denial into the HTTP answer: 404 hides what the caller cannot see. */
export function ensureAllowed(decision: AuthorizeDecision, what: string): void {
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
