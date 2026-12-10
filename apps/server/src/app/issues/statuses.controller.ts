// SPDX-License-Identifier: AGPL-3.0-only
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { apiError } from '../http/api-error.js';
import type { UserPrincipal } from '@vectora-os/authz';
import {
  CreateIssueStatusRequest,
  DeleteIssueStatusQuery,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  type IssueStatusListResponse,
  type IssueStatusResponse,
  isUuid,
  UpdateIssueStatusRequest,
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
import { IssueStatusesService } from './statuses.service.js';

/**
 * A project's issue statuses over REST (VX-130, VX-ADR-37). `:projectId` is the project's key or
 * UUID. Reading needs a role in the project, changes maintainer and above; mutations need
 * `Idempotency-Key`, changes to a status also its `expectedVersion`.
 */
@Controller('projects/:projectId/issue-statuses')
@UseGuards(SessionGuard)
@UseInterceptors(NoStoreInterceptor)
export class IssueStatusesController {
  constructor(
    @Inject(IssueStatusesService)
    private readonly statuses: IssueStatusesService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  async list(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
  ): Promise<IssueStatusListResponse> {
    const projectId = await this.projectId(projectRef);
    return {
      statuses: await this.statuses.list(await this.principal(req), projectId),
    };
  }

  @Post()
  async create(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<IssueStatusResponse> {
    const input = parseRequest(CreateIssueStatusRequest, body);
    const projectId = await this.projectId(projectRef);
    const principal = await this.principal(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${principal.userId}`,
        operation: `issue-statuses.create:${projectId}`,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request: input,
      },
      async (tx) => ({
        status: HttpStatus.CREATED,
        body: {
          status: await this.statuses.create(tx, principal, projectId, input),
        },
      }),
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return result.body;
  }

  @Patch(':statusId')
  async update(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Param('statusId') statusId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<IssueStatusResponse> {
    const input = parseRequest(UpdateIssueStatusRequest, body);
    const projectId = await this.projectId(projectRef);
    const id = this.statusId(statusId);
    const principal = await this.principal(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${principal.userId}`,
        operation: `issue-statuses.update:${id}`,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request: input,
      },
      async (tx) => ({
        status: HttpStatus.OK,
        body: {
          status: await this.statuses.update(
            tx,
            principal,
            projectId,
            id,
            input,
          ),
        },
      }),
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return result.body;
  }

  @Delete(':statusId')
  async remove(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Param('statusId') statusId: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    const input = parseRequest(DeleteIssueStatusQuery, query);
    const projectId = await this.projectId(projectRef);
    const id = this.statusId(statusId);
    const principal = await this.principal(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${principal.userId}`,
        operation: `issue-statuses.remove:${id}`,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request: input,
      },
      async (tx) => {
        await this.statuses.remove(tx, principal, projectId, id, input);
        return { status: HttpStatus.NO_CONTENT, body: undefined };
      },
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
  }

  private statusId(ref: string): string {
    if (!isUuid(ref)) throw apiError(HttpStatus.NOT_FOUND, 'STATUS_NOT_FOUND');
    return ref.toLowerCase();
  }

  private async projectId(ref: string): Promise<string> {
    const projectId = await this.projects.resolveId(ref);
    if (!projectId) throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    return projectId;
  }

  private async principal(req: SessionRequest): Promise<UserPrincipal> {
    const active = req.vectoraSession;
    if (!active) throw new Error('SessionGuard did not run');
    return this.projects.principalFor(active.user);
  }
}
