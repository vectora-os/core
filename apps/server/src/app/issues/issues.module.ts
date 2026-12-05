// SPDX-License-Identifier: AGPL-3.0-only
import { type DynamicModule, Module } from '@nestjs/common';
import { IssuesController } from './issues.controller.js';
import { IssuesService } from './issues.service.js';
import { IssueRelationsService } from './relations.service.js';

/**
 * Issues (spec §4, VX-23): owns `issue`, `issue_status_history` and `issue_relation`. Needs the database, Identity
 * (sessions), Projects (roles, keys), object keys (numbers) and idempotency.
 */
@Module({})
export class IssuesModule {
  static forRoot(enabled: boolean): DynamicModule {
    if (!enabled) return { module: IssuesModule };
    return {
      module: IssuesModule,
      global: true,
      controllers: [IssuesController],
      providers: [IssuesService, IssueRelationsService],
      exports: [IssuesService],
    };
  }
}
