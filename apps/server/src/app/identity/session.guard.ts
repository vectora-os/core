// SPDX-License-Identifier: AGPL-3.0-only
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { UserPrincipal } from '@vectora-os/authz';
import {
  CSRF_HEADER,
  SECURE_SESSION_COOKIE,
  SESSION_COOKIE,
} from '@vectora-os/contracts';
import type { IncomingMessage } from 'node:http';
import { originAllowed } from '../http/origin.js';
import { parseCookies } from './cookies.js';
import {
  IDENTITY_CONFIG,
  type IdentityConfig,
  isSecureRequest,
} from './identity.config.js';
import { type ActiveSession, SessionsService } from './sessions.service.js';

export type SessionRequest = IncomingMessage & {
  body?: unknown;
  vectoraSession?: ActiveSession;
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Name of the session cookie for this request: `__Host-vectora_session` over HTTPS, so only a
 * cookie the browser guarantees came from this origin is accepted there (VX-ADR-32).
 */
export function sessionCookieName(
  req: IncomingMessage,
  config: IdentityConfig,
): string {
  return isSecureRequest(req, config.secureCookies)
    ? SECURE_SESSION_COOKIE
    : SESSION_COOKIE;
}

export function sessionToken(
  req: IncomingMessage,
  config: IdentityConfig,
): string | undefined {
  return parseCookies(header(req, 'cookie')).get(
    sessionCookieName(req, config),
  );
}

/**
 * Cross-site request checks for every state-changing browser request (VX-ADR-32): an `Origin`,
 * when sent, must be one of the instance's; the body must be JSON, which a plain HTML form cannot
 * send without a CORS preflight.
 */
export function assertSameSiteMutation(
  req: IncomingMessage,
  config: IdentityConfig,
): void {
  if (SAFE_METHODS.has(req.method ?? 'GET')) return;
  if (!originAllowed(header(req, 'origin'), config.allowedOrigins)) {
    throw new ForbiddenException('Origin not allowed');
  }
  const type = header(req, 'content-type')?.split(';')[0]?.trim().toLowerCase();
  const hasBody =
    Number(header(req, 'content-length') ?? 0) > 0 ||
    header(req, 'transfer-encoding') !== undefined;
  if (hasBody && type !== 'application/json') {
    throw new UnsupportedMediaTypeException('Expected application/json');
  }
}

/** Same-site checks plus the session's CSRF token, for a state-changing request with a session. */
export function assertSessionMutation(
  req: IncomingMessage,
  active: ActiveSession,
  sessions: SessionsService,
  config: IdentityConfig,
): void {
  assertSameSiteMutation(req, config);
  if (!sessions.csrfMatches(active, header(req, CSRF_HEADER))) {
    new Logger('Session').warn(
      `rejected: CSRF token mismatch (user ${active.user.id})`,
    );
    throw new ForbiddenException('CSRF token missing or invalid');
  }
}

/** Origin and content-type checks for login and setup, which run before there is a session. */
@Injectable()
export class SameSiteGuard implements CanActivate {
  constructor(
    @Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    assertSameSiteMutation(
      context.switchToHttp().getRequest<IncomingMessage>(),
      this.config,
    );
    return true;
  }
}

/**
 * Requires a live session cookie; for state-changing methods also the CSRF token
 * (`X-XSRF-TOKEN` = the session's `XSRF-TOKEN` cookie) and the same-site checks.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<SessionRequest>();
    const active = await this.sessions.resolve(sessionToken(req, this.config));
    if (!active) throw new UnauthorizedException('Sign in required');
    if (!SAFE_METHODS.has(req.method ?? 'GET')) {
      assertSessionMutation(req, active, this.sessions, this.config);
    }
    req.vectoraSession = active;
    return true;
  }
}

/** The signed-in user as an authorization principal. Project roles arrive with the Projects module. */
export function userPrincipal(active: ActiveSession): UserPrincipal {
  return {
    kind: 'user',
    userId: active.user.id,
    instanceAdmin: active.user.instanceAdmin,
    projectRoles: {},
    departmentRoles: {},
    projectDepartments: {},
  };
}
