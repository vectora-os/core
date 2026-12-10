// SPDX-License-Identifier: AGPL-3.0-only
import { type INestApplication, RequestMethod } from '@nestjs/common';
import { LocalizedErrorFilter } from './http/localized-error.filter.js';

/** HTTP setup shared by `main.ts` and the integration tests. */
export function configureApp(app: INestApplication): void {
  // REST lives under /api; the MCP endpoint is /mcp (spec §7).
  app.setGlobalPrefix('api', {
    exclude: [{ path: 'mcp', method: RequestMethod.ALL }],
  });
  app.useGlobalFilters(new LocalizedErrorFilter(app.getHttpAdapter()));
}

/** Loopback by default (spec §7); the container sets HOST=0.0.0.0 and publishes the port on 127.0.0.1. */
export function listenHost(env: NodeJS.ProcessEnv = process.env): string {
  return env['HOST'] || '127.0.0.1';
}
