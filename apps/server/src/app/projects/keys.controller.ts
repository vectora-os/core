// SPDX-License-Identifier: AGPL-3.0-only
import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  type KeyAvailabilityResponse,
  ProjectKey,
} from '@vectora-os/contracts';
import type { ServerResponse } from 'node:http';
import { apiError } from '../http/api-error.js';
import { parseRequest } from '../http/parse-request.js';
import {
  LoginThrottle,
  type ThrottleRule,
} from '../identity/login-throttle.js';
import { NoStoreInterceptor } from '../identity/no-store.interceptor.js';
import {
  SessionGuard,
  type SessionRequest,
} from '../identity/session.guard.js';
import { ProjectsService } from './projects.service.js';

/** Checks per person: enough to type a key at a time, too few to list the keys of the instance. */
export const KEY_CHECK_RULE: ThrottleRule = {
  maxFailures: 60,
  windowMs: 60 * 1000,
};

/**
 * `GET /api/keys/:key` (VX-ADR-37): whether a new project or department could take a key, while it
 * is typed. Only for someone who can create one, and a limited number of times a minute.
 */
@Controller('keys')
@UseGuards(SessionGuard)
@UseInterceptors(NoStoreInterceptor)
export class KeysController {
  /** Counts every check, not only failures; in process memory, as for sign-in. */
  private readonly checks = new LoginThrottle(() => new Date());

  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  @Get(':key')
  async check(
    @Req() req: SessionRequest,
    @Param('key') raw: string,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<KeyAvailabilityResponse> {
    const key = parseRequest(ProjectKey, raw);
    const user = req.vectoraSession?.user;
    if (!user) throw new Error('SessionGuard did not run');
    const principal = await this.projects.principalFor(user);
    const counted = `keys:${user.id}`;
    const wait = this.checks.retryAfter(counted, KEY_CHECK_RULE);
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait));
      throw apiError(HttpStatus.TOO_MANY_REQUESTS, 'TOO_MANY_ATTEMPTS');
    }
    // Counted before the answer, so parallel checks cannot all slip under the limit.
    this.checks.recordFailure(counted, KEY_CHECK_RULE);
    return { key, available: await this.projects.keyAvailable(principal, key) };
  }
}
