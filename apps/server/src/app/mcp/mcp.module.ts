// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from '@nestjs/common';
import { McpAccessGuard } from './mcp-access.guard.js';
import { MCP_CONFIG, type McpConfig, mcpConfigFromEnv } from './mcp.config.js';
import { McpController } from './mcp.controller.js';
import { McpServerFactory } from './mcp-server.factory.js';
import { IssuesService } from '../issues/issues.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ISSUES_READER, type IssuesReader } from './issues.reader.js';
import {
  FixtureProjectsReader,
  PROJECTS_READER,
  type ProjectsReader,
} from './projects.reader.js';
import {
  API_TOKEN_STORE,
  type ApiTokenStore,
  FileApiTokenStore,
} from './tokens/api-token.store.js';
import { ApiTokenService } from './tokens/api-token.service.js';

@Module({
  controllers: [McpController],
  providers: [
    { provide: MCP_CONFIG, useFactory: () => mcpConfigFromEnv() },
    {
      provide: API_TOKEN_STORE,
      inject: [MCP_CONFIG],
      useFactory: (config: McpConfig) =>
        new FileApiTokenStore(config.tokensFile),
    },
    {
      provide: ApiTokenService,
      inject: [API_TOKEN_STORE],
      useFactory: (store: ApiTokenStore) => new ApiTokenService(store),
    },
    {
      provide: PROJECTS_READER,
      inject: [{ token: ProjectsService, optional: true }],
      useFactory: (projects?: ProjectsService): ProjectsReader =>
        projects
          ? { get: (ref) => projects.find(ref) }
          : new FixtureProjectsReader(),
    },
    {
      provide: ISSUES_READER,
      inject: [{ token: IssuesService, optional: true }],
      useFactory: (issues?: IssuesService): IssuesReader | null =>
        issues
          ? {
              search: (scope, query) => issues.search(scope, query),
              find: (ref) => issues.lookup(ref),
            }
          : null,
    },
    McpServerFactory,
    McpAccessGuard,
  ],
})
export class McpModule {}
