// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from '@nestjs/common';
import {
  DatabaseModule,
  databaseConfigFromEnv,
} from './database/database.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { HealthController } from './health/health.controller.js';
import { IdempotencyModule } from './idempotency/idempotency.module.js';
import { IssuesModule } from './issues/issues.module.js';
import { ObjectKeysModule } from './object-keys/object-keys.module.js';
import { identityConfigFromEnv } from './identity/identity.config.js';
import { IdentityModule } from './identity/identity.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { parseRole, queueConfigFromEnv } from './queue/queue.config.js';
import { QueueModule } from './queue/queue.module.js';

const database = databaseConfigFromEnv();
const worker = parseRole(process.env['ROLE']) === 'worker';
/** The HTTP modules that keep data: they need a database and serve no requests in a worker. */
const httpData = database !== null && !worker;

@Module({
  imports: [
    DatabaseModule.forRoot(database),
    // Workers serve no HTTP: no sign-in and no setup code there.
    IdentityModule.forRoot({
      config: identityConfigFromEnv(),
      disabled: !database ? 'no-database' : worker ? 'worker' : null,
    }),
    IdempotencyModule.forRoot(httpData),
    ObjectKeysModule.forRoot(httpData),
    ProjectsModule.forRoot(httpData),
    IssuesModule.forRoot(httpData),
    DocumentsModule.forRoot(httpData),
    McpModule,
    QueueModule.forRoot(queueConfigFromEnv()),
  ],
  controllers: [HealthController],
})
export class AppModule {}
