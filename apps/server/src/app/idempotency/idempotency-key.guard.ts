// SPDX-License-Identifier: AGPL-3.0-only
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { IDEMPOTENCY_KEY_HEADER } from '@vectora-os/contracts';
import type { IncomingMessage } from 'node:http';
import { header } from '../identity/session.guard.js';
import { assertIdempotencyKey } from './idempotency.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses a mutation without a usable `Idempotency-Key` before its handler looks anything up. If
 * the handler did it after finding the target, the answer (400 rather than 404) would tell someone
 * without a role that the target exists. Goes after `SessionGuard`.
 */
@Injectable()
export class IdempotencyKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<IncomingMessage>();
    if (!SAFE_METHODS.has(req.method ?? 'GET')) {
      assertIdempotencyKey(header(req, IDEMPOTENCY_KEY_HEADER));
    }
    return true;
  }
}
