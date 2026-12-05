// SPDX-License-Identifier: AGPL-3.0-only
import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { UserPrincipal } from '@vectora-os/authz';
import {
  CreateIssueRequest,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  IssueListQuery,
  type IssueListResponse,
  type IssueResponse,
} from '@vectora-os/contracts';
import type { ServerResponse } from 'node:http';
import { parseRequest } from '../http/parse-request.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { NoStoreInterceptor } from '../identity/no-store.interceptor.js';
import {
  header,
  SessionGuard,
  type SessionRequest,
} from '../identity/session.guard.js';
import { ProjectsService } from '../projects/projects.service.js';
import { IssuesService } from './issues.service.js';

/**
 * Issues over REST (VX-121). `:projectId` is the project's key or UUID; `:issueRef` the issue's key
 * (`VX-12`), UUID or old key (VX-ADR-34). Sessions only; creation needs `Idempotency-Key`.
 */
@Controller()
@UseGuards(SessionGuard)
@UseInterceptors(NoStoreInterceptor)
export class IssuesController {
  constructor(
    @Inject(IssuesService) private readonly issues: IssuesService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post('projects/:projectId/issues')
  async create(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<IssueResponse> {
    const input = parseRequest(CreateIssueRequest, body);
    const projectId = await this.projectId(projectRef);
    const principal = await this.principal(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${principal.userId}`,
        // The resolved id: the same request through the key and through the UUID is one operation.
        operation: `issues.create:${projectId}`,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request: input,
      },
      async (tx) => ({
        status: HttpStatus.CREATED,
        body: {
          issue: await this.issues.create(tx, principal, projectId, input),
        },
      }),
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return result.body;
  }

  @Get('projects/:projectId/issues')
  async list(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Query() query: unknown,
  ): Promise<IssueListResponse> {
    const parsed = parseRequest(IssueListQuery, query);
    const projectId = await this.projectId(projectRef);
    return this.issues.list(await this.principal(req), projectId, parsed);
  }

  @Get('issues/:issueRef')
  async get(
    @Req() req: SessionRequest,
    @Param('issueRef') issueRef: string,
  ): Promise<IssueResponse> {
    return {
      issue: await this.issues.get(await this.principal(req), issueRef),
    };
  }

  private async projectId(ref: string): Promise<string> {
    const projectId = await this.projects.resolveId(ref);
    if (!projectId) throw new NotFoundException('Project not found');
    return projectId;
  }

  private async principal(req: SessionRequest): Promise<UserPrincipal> {
    const active = req.vectoraSession;
    if (!active) throw new Error('SessionGuard did not run');
    return this.projects.principalFor(active.user);
  }
}
