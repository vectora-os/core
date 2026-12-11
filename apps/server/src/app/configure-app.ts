// SPDX-License-Identifier: AGPL-3.0-only
import { type INestApplication, RequestMethod } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { LocalizedErrorFilter } from './http/localized-error.filter.js';

/**
 * The largest request body. A document has up to 100 000 characters (VX-16), each up to three bytes
 * and some of them escaped in JSON; the default of 100 KB would cut that off.
 */
export const BODY_LIMIT = '1mb';

/** HTTP setup shared by `main.ts` and the integration tests. */
export function configureApp(app: INestApplication): void {
  // REST lives under /api; the MCP endpoint is /mcp (spec §7).
  app.setGlobalPrefix('api', {
    exclude: [{ path: 'mcp', method: RequestMethod.ALL }],
  });
  (app as NestNodeApplication).useBodyParser('json', { limit: BODY_LIMIT });
  app.useGlobalFilters(new LocalizedErrorFilter(app.getHttpAdapter()));
}

/** Loopback by default (spec §7); the container sets HOST=0.0.0.0 and publishes the port on 127.0.0.1. */
export function listenHost(env: NodeJS.ProcessEnv = process.env): string {
  return env['HOST'] || '127.0.0.1';
}
