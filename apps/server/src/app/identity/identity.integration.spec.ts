// SPDX-License-Identifier: AGPL-3.0-only
import type { INestApplication, LoggerService } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import {
  CSRF_COOKIE,
  SECURE_SESSION_COOKIE,
  SESSION_COOKIE,
} from '@vectora-os/contracts';
import { createDatabase, type MigrationLogger } from '@vectora-os/db';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { configureApp } from '../configure-app.js';
import { DatabaseModule } from '../database/database.module.js';
import {
  migrationConfigFromEnv,
  prepareDatabase,
} from '../database/migrations.js';
import { POSTGRES_IMAGE } from '../queue/queue.testing.js';
import {
  identityConfigFromEnv,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
} from './identity.config.js';
import { IdentityModule } from './identity.module.js';
import { THROTTLE_RULES } from './login-throttle.js';
import { UsersService } from './users.service.js';

/** Collects every log line, so the test can check what an operator would see (and what not). */
class CapturingLogger implements LoggerService {
  readonly lines: string[] = [];
  log(message: unknown) {
    this.lines.push(String(message));
  }
  warn(message: unknown) {
    this.lines.push(String(message));
  }
  error(message: unknown) {
    this.lines.push(String(message));
  }
  debug(message: unknown) {
    this.lines.push(String(message));
  }
  verbose(message: unknown) {
    this.lines.push(String(message));
  }
}

const silent: MigrationLogger = { log: () => undefined, warn: () => undefined };
const PASSWORD = 'correct horse battery staple';

let container: StartedPostgreSqlContainer;
let dataDir: string;
let app: INestApplication;
let base: string;
let mainUrl: string;
let now = new Date('2026-12-03T10:00:00.000Z');
const logs = new CapturingLogger();

async function freshDatabase(name: string): Promise<string> {
  const admin = new pg.Pool({ connectionString: container.getConnectionUri() });
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(container.getConnectionUri());
  url.pathname = `/${name}`;
  await prepareDatabase(
    'all',
    migrationConfigFromEnv({
      DATABASE_URL: url.toString(),
      VECTORA_DATA_DIR: dataDir,
      VECTORA_MIGRATE_BACKUP: 'off',
    }),
    silent,
  );
  return url.toString();
}

interface ReplyBody {
  setupRequired?: boolean;
  message?: string;
  user?: { id: string; email: string; instanceAdmin: boolean };
}

interface Reply {
  status: number;
  headers: Headers;
  body: ReplyBody;
  cookies: Map<string, { value: string; attributes: string }>;
}

async function call(
  method: string,
  path: string,
  options: {
    body?: unknown;
    cookies?: Record<string, string>;
    headers?: Record<string, string>;
  } = {},
): Promise<Reply> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body !== undefined) {
    headers['content-type'] ??= 'application/json';
  }
  if (options.cookies) {
    headers['cookie'] = Object.entries(options.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body:
      options.body === undefined
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body),
  });
  const cookies = new Map<string, { value: string; attributes: string }>();
  for (const line of res.headers.getSetCookie()) {
    const [pair = '', ...attrs] = line.split('; ');
    const eq = pair.indexOf('=');
    cookies.set(pair.slice(0, eq), {
      value: pair.slice(eq + 1),
      attributes: attrs.join('; '),
    });
  }
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    body: text ? (JSON.parse(text) as ReplyBody) : {},
    cookies,
  };
}

/** Signed-in browser: session cookie plus the CSRF cookie and header. */
function browser(reply: Reply) {
  const session = reply.cookies.get(SESSION_COOKIE)?.value ?? '';
  const csrf = reply.cookies.get(CSRF_COOKIE)?.value ?? '';
  return {
    session,
    csrf,
    cookies: { [SESSION_COOKIE]: session, [CSRF_COOKIE]: csrf },
    headers: { 'x-xsrf-token': csrf, origin: 'http://localhost:8080' },
  };
}

function setupCodeFromLogs(): string {
  const line = logs.lines.find((l) => l.includes('one-time setup code'));
  const code = line?.match(/([0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4})$/)?.[1];
  if (!code) throw new Error('no setup code in the log');
  return code;
}

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  dataDir = await mkdtemp(join(tmpdir(), 'vectora-identity-'));
  const url = await freshDatabase('identity');
  mainUrl = url;
  const moduleRef = await Test.createTestingModule({
    imports: [
      // One connection: a query beside the open transaction would hang (see DatabaseConfig).
      DatabaseModule.forRoot({ url, poolSize: 1 }),
      IdentityModule.forRoot({
        config: identityConfigFromEnv({}),
        disabled: null,
        clock: () => now,
      }),
    ],
  }).compile();
  app = moduleRef.createNestApplication(new NodeAdapter(), { logger: logs });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}/api/auth`;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
}, 60_000);

describe('/api/auth', () => {
  let admin: ReturnType<typeof browser>;

  it('starts in setup mode and prints a one-time code', async () => {
    expect((await call('GET', '/setup')).body).toEqual({ setupRequired: true });
    expect(setupCodeFromLogs()).toMatch(/^[0-9A-Z]{4}-/);
    expect((await call('GET', '/me')).status).toBe(401);
  });

  it('refuses setup with a wrong code, a foreign origin, a form post or a weak password', async () => {
    const body = {
      setupCode: 'AAAA-BBBB-CCCC',
      email: 'admin@example.test',
      password: PASSWORD,
    };
    expect((await call('POST', '/setup', { body })).status).toBe(403);

    const code = setupCodeFromLogs();
    const crossSite = await call('POST', '/setup', {
      body: { ...body, setupCode: code },
      headers: { origin: 'https://evil.test' },
    });
    expect(crossSite.status).toBe(403);

    const form = await call('POST', '/setup', {
      body: `setupCode=${code}&email=a%40b.test&password=${PASSWORD}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(form.status).toBe(415);

    const weak = await call('POST', '/setup', {
      body: { ...body, setupCode: code, password: 'short-pw' },
    });
    expect(weak.status).toBe(400);
    expect(JSON.stringify(weak.body)).not.toContain('short-pw');

    // Refusals come in the language of the request (VX-151); the code stays the same.
    const uk = await call('POST', '/setup', {
      body,
      headers: { 'accept-language': 'uk-UA,uk;q=0.9,en;q=0.8' },
    });
    expect(uk.body).toMatchObject({
      statusCode: 403,
      code: 'INVALID_SETUP_CODE',
      message: 'Неправильний код налаштування',
    });

    expect((await call('GET', '/setup')).body.setupRequired).toBe(true);
  });

  it('creates the first admin with the code and signs them in', async () => {
    const reply = await call('POST', '/setup', {
      body: {
        setupCode: setupCodeFromLogs().toLowerCase().replace(/-/g, ' '),
        email: 'Admin@Example.test',
        password: PASSWORD,
      },
      headers: { origin: 'http://localhost:8080' },
    });
    expect(reply.status).toBe(201);
    expect(reply.body.user).toMatchObject({
      email: 'Admin@Example.test',
      instanceAdmin: true,
    });
    expect(Object.keys(reply.body.user ?? {}).sort()).toEqual([
      'email',
      'id',
      'instanceAdmin',
    ]);

    const session = reply.cookies.get(SESSION_COOKIE);
    const csrf = reply.cookies.get(CSRF_COOKIE);
    expect(session?.attributes).toContain('HttpOnly');
    expect(session?.attributes).toContain('SameSite=Lax');
    expect(session?.attributes).toContain(
      `Max-Age=${SESSION_ABSOLUTE_MS / 1000}`,
    );
    expect(session?.attributes).not.toContain('Secure'); // plain HTTP in auto mode
    expect(csrf?.attributes).not.toContain('HttpOnly');
    admin = browser(reply);
    expect(admin.session).not.toBe(admin.csrf);

    expect((await call('GET', '/setup')).body).toEqual({
      setupRequired: false,
    });
    const me = await call('GET', '/me', { cookies: admin.cookies });
    expect(me.status).toBe(200);
    expect(me.body.user?.instanceAdmin).toBe(true);
  });

  it('the code is gone after setup: a second setup is a conflict', async () => {
    const again = await call('POST', '/setup', {
      body: {
        setupCode: 'AAAA-BBBB-CCCC',
        email: 'other@example.test',
        password: PASSWORD,
      },
    });
    expect(again.status).toBe(409);
  });

  it('logout needs the CSRF token of the session', async () => {
    const missing = await call('POST', '/logout', { cookies: admin.cookies });
    expect(missing.status).toBe(403);

    const forged = await call('POST', '/logout', {
      cookies: admin.cookies,
      headers: { 'x-xsrf-token': 'A'.repeat(43) },
    });
    expect(forged.status).toBe(403);

    const crossSite = await call('POST', '/logout', {
      cookies: admin.cookies,
      headers: { ...admin.headers, origin: 'https://evil.test' },
    });
    expect(crossSite.status).toBe(403);

    expect((await call('GET', '/me', { cookies: admin.cookies })).status).toBe(
      200,
    );
  });

  it('logs out: the session is revoked and the cookies cleared', async () => {
    const out = await call('POST', '/logout', {
      cookies: admin.cookies,
      headers: admin.headers,
    });
    expect(out.status).toBe(204);
    expect(out.cookies.get(SESSION_COOKIE)?.attributes).toContain('Max-Age=0');
    expect(out.cookies.get(CSRF_COOKIE)?.attributes).toContain('Max-Age=0');
    expect((await call('GET', '/me', { cookies: admin.cookies })).status).toBe(
      401,
    );
  });

  it('login: same answer for an unknown email and a wrong password', async () => {
    const wrong = await call('POST', '/login', {
      body: { email: 'admin@example.test', password: 'not the password' },
    });
    const unknown = await call('POST', '/login', {
      body: { email: 'nobody@example.test', password: 'not the password' },
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(wrong.cookies.size).toBe(0);
  });

  it('login is case-insensitive on the email and issues a fresh session', async () => {
    const reply = await call('POST', '/login', {
      body: { email: '  ADMIN@example.TEST ', password: PASSWORD },
    });
    expect(reply.status).toBe(200);
    const next = browser(reply);
    expect(next.session).not.toBe(admin.session);
    expect(next.csrf).not.toBe(admin.csrf);
    admin = next;
    expect((await call('GET', '/me', { cookies: admin.cookies })).status).toBe(
      200,
    );
  });

  it('a session ends after 7 days without use', async () => {
    now = new Date(now.getTime() + SESSION_IDLE_MS - 1000);
    expect((await call('GET', '/me', { cookies: admin.cookies })).status).toBe(
      200,
    );
    // that request counted as use: the idle window starts again
    now = new Date(now.getTime() + SESSION_IDLE_MS - 1000);
    expect((await call('GET', '/me', { cookies: admin.cookies })).status).toBe(
      200,
    );
    now = new Date(now.getTime() + SESSION_IDLE_MS);
    expect((await call('GET', '/me', { cookies: admin.cookies })).status).toBe(
      401,
    );
  });

  it('a session ends 30 days after sign-in, however active', async () => {
    const reply = await call('POST', '/login', {
      body: { email: 'admin@example.test', password: PASSWORD },
    });
    const user = browser(reply);
    const signedInAt = now.getTime();
    while (
      now.getTime() + 6 * 24 * 3600_000 <
      signedInAt + SESSION_ABSOLUTE_MS
    ) {
      now = new Date(now.getTime() + 6 * 24 * 3600_000);
      expect((await call('GET', '/me', { cookies: user.cookies })).status).toBe(
        200,
      );
    }
    now = new Date(signedInAt + SESSION_ABSOLUTE_MS);
    expect((await call('GET', '/me', { cookies: user.cookies })).status).toBe(
      401,
    );
  });

  it('malformed session cookies are just "signed out"', async () => {
    for (const value of [
      '',
      'x',
      'A'.repeat(43),
      "'; drop table session; --",
    ]) {
      expect(
        (await call('GET', '/me', { cookies: { [SESSION_COOKIE]: value } }))
          .status,
      ).toBe(401);
    }
  });

  it('auth responses are never cached, errors included', async () => {
    const signedIn = await call('POST', '/login', {
      body: { email: 'admin@example.test', password: PASSWORD },
    });
    admin = browser(signedIn);
    const replies = [
      signedIn,
      await call('GET', '/setup'),
      await call('GET', '/me', { cookies: admin.cookies }),
      await call('POST', '/login', {
        body: { email: 'admin@example.test', password: 'wrong password!' },
      }),
    ];
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 401]);
    for (const reply of replies) {
      expect(reply.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('over HTTPS the session cookie is __Host- prefixed and the plain one is ignored', async () => {
    const https = { 'x-forwarded-proto': 'https' };
    const reply = await call('POST', '/login', {
      body: { email: 'admin@example.test', password: PASSWORD },
      headers: https,
    });
    expect(reply.status).toBe(200);
    const secure = reply.cookies.get(SECURE_SESSION_COOKIE);
    expect(secure?.attributes).toContain('Secure');
    expect(secure?.attributes).toContain('Path=/');
    expect(secure?.attributes).not.toContain('Domain');
    expect(reply.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(reply.cookies.get(CSRF_COOKIE)?.attributes).toContain('Secure');
    const token = secure?.value ?? '';

    const withPrefix = await call('GET', '/me', {
      cookies: { [SECURE_SESSION_COOKIE]: token },
      headers: https,
    });
    expect(withPrefix.status).toBe(200);
    // A cookie planted under the unprefixed name (e.g. by another site on the host) does not count.
    const planted = await call('GET', '/me', {
      cookies: { [SESSION_COOKIE]: token },
      headers: https,
    });
    expect(planted.status).toBe(401);
  });

  it('logout without a live session still clears the cookies', async () => {
    const out = await call('POST', '/logout', {
      cookies: { [SESSION_COOKIE]: 'A'.repeat(43) },
      headers: { origin: 'http://localhost:8080' },
    });
    expect(out.status).toBe(204);
    expect(out.cookies.get(SESSION_COOKIE)?.attributes).toContain('Max-Age=0');
    const crossSite = await call('POST', '/logout', {
      headers: { origin: 'https://evil.test' },
    });
    expect(crossSite.status).toBe(403);
  });

  it('an unknown email costs as much as a wrong password', async () => {
    const time = async (email: string) => {
      const started = performance.now();
      const reply = await call('POST', '/login', {
        body: { email, password: 'definitely wrong' },
      });
      expect(reply.status).toBe(401);
      return performance.now() - started;
    };
    const median = (xs: number[]) =>
      xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
    // Interleaved, so a load spike on a shared CI runner hits both series alike.
    const wrongTimes: number[] = [];
    const unknownTimes: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      wrongTimes.push(await time('admin@example.test'));
      unknownTimes.push(await time(`nobody-${i}@example.test`));
    }
    const wrong = median(wrongTimes);
    const unknown = median(unknownTimes);
    // Without the dummy verify an unknown email answers in a few ms, against tens for argon2.
    expect(unknown).toBeGreaterThan(wrong * 0.5);
  });

  it('blocks an account after repeated failures, known or not, with Retry-After', async () => {
    const attempt = (email: string, password = 'wrong password!') =>
      call('POST', '/login', { body: { email, password } });
    for (let i = 0; i < THROTTLE_RULES.account.maxFailures; i += 1) {
      expect((await attempt('target@example.test')).status).toBe(401);
    }
    const blocked = await attempt('Target@Example.test');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    // other accounts are not affected
    expect((await attempt('admin@example.test', PASSWORD)).status).toBe(200);
    // the block lifts after the window
    now = new Date(now.getTime() + THROTTLE_RULES.account.windowMs + 1000);
    expect((await attempt('target@example.test')).status).toBe(401);
  });

  it('a burst of parallel attempts cannot get past the limit', async () => {
    const replies = await Promise.all(
      Array.from({ length: 25 }, () =>
        call('POST', '/login', {
          body: { email: 'burst@example.test', password: 'wrong password!' },
        }),
      ),
    );
    const statuses = replies.map((r) => r.status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(
      THROTTLE_RULES.account.maxFailures,
    );
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(
      25 - THROTTLE_RULES.account.maxFailures,
    );
    expect(statuses.every((s) => s === 401 || s === 429)).toBe(true);
    now = new Date(now.getTime() + THROTTLE_RULES.account.windowMs + 1000);
  });

  it('upgrades a hash with old parameters at sign-in and bumps the version', async () => {
    const { argon2Sync } = await import('node:crypto');
    const salt = Buffer.from('0123456789abcdef');
    const tag = argon2Sync('argon2id', {
      message: 'legacy password!',
      nonce: salt,
      parallelism: 1,
      tagLength: 32,
      memory: 4096,
      passes: 1,
    });
    const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');
    const weak = `$argon2id$v=19$m=4096,t=1,p=1$${b64(salt)}$${b64(tag)}`;
    const pool = new pg.Pool({ connectionString: mainUrl });
    await pool.query(
      "insert into app_user (email, password_hash) values ('legacy@example.test', $1)",
      [weak],
    );
    const reply = await call('POST', '/login', {
      body: { email: 'legacy@example.test', password: 'legacy password!' },
    });
    expect(reply.status).toBe(200);
    const { rows } = await pool.query(
      "select password_hash, version from app_user where email = 'legacy@example.test'",
    );
    expect(rows[0].password_hash).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/,
    );
    expect(rows[0].version).toBe(2);
    await pool.end();
  });

  it('logs no password, session token or CSRF token', async () => {
    const all = logs.lines.join('\n');
    expect(all).not.toContain(PASSWORD);
    expect(all).not.toContain(admin.session);
    expect(all).not.toContain(admin.csrf);
    expect(all).not.toContain('Admin@Example.test');
  });
});

describe('first-admin race', () => {
  it('only one of two concurrent setups creates an admin', async () => {
    const url = await freshDatabase('identity_race');
    const pool = new pg.Pool({ connectionString: url });
    const users = new UsersService(createDatabase(pool), () => new Date());
    const results = await Promise.all([
      users.createFirstAdmin('a@example.test', PASSWORD),
      users.createFirstAdmin('b@example.test', PASSWORD),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const { rows } = await pool.query(
      'select count(*)::int as n from app_user',
    );
    expect(rows[0].n).toBe(1);
    await pool.end();
  }, 60_000);

  it('emails are unique regardless of case', async () => {
    const url = await freshDatabase('identity_unique');
    const pool = new pg.Pool({ connectionString: url });
    await pool.query(
      "insert into app_user (email, password_hash) values ('Same@Example.test', 'x')",
    );
    await expect(
      pool.query(
        "insert into app_user (email, password_hash) values ('same@example.TEST', 'x')",
      ),
    ).rejects.toThrow(/app_user_email_lower_key/);
    await pool.end();
  }, 60_000);
});
