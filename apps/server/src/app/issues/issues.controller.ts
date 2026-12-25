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
  AllIssuesQuery,
  type AllIssuesResponse,
  CreateIssueRelationRequest,
  isUuid,
  CreateIssueRequest,
  ExpectedVersion,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  IssueCountsQuery,
  type IssueCountsResponse,
  type IssueHistoryResponse,
  type IssueProgressResponse,
  type IssueRelationListResponse,
  type IssueRelationResponse,
  IssueListQuery,
  type IssueListResponse,
  type IssueResponse,
  UpdateIssueRequest,
} from '@vectora-os/contracts';
import type { ServerResponse } from 'node:http';
import { parseRequest } from '../http/parse-request.js';
import { IdempotencyKeyGuard } from '../idempotency/idempotency-key.guard.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { NoStoreInterceptor } from '../identity/no-store.interceptor.js';
import {
  header,
  SessionGuard,
  type SessionRequest,
} from '../identity/session.guard.js';
import {
  ProjectsService,
  type SignedInUser,
} from '../projects/projects.service.js';
import { IssuesService } from './issues.service.js';
import { IssueRelationsService } from './relations.service.js';

/**
 * Issues over REST (VX-121, VX-122). `:projectId` is the project's key or UUID; `:issueRef` the issue's key
 * (`VX-12`), UUID or old key (VX-ADR-34); relations VX-125. Sessions only; mutations need `Idempotency-Key`, changes also `expectedVersion`.
 */
@Controller()
@UseGuards(SessionGuard, IdempotencyKeyGuard)
@UseInterceptors(NoStoreInterceptor)
export class IssuesController {
  constructor(
    @Inject(IssuesService) private readonly issues: IssuesService,
    @Inject(IssueRelationsService)
    private readonly relations: IssueRelationsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('issue-progress')
  async progress(@Req() req: SessionRequest): Promise<IssueProgressResponse> {
    return {
      projects: await this.issues.progress(await this.principal(req)),
    };
  }

  @Post('projects/:projectId/issues')
  async create(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<IssueResponse> {
    const input = parseRequest(CreateIssueRequest, body);
    const projectId = await this.projectId(projectRef);
    const user = this.user(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${user.id}`,
        // The resolved id: the same request through the key and through the UUID is one operation.
        operation: `issues.create:${projectId}`,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request: input,
      },
      async (tx) => {
        const principal = await this.projects.actingAs(tx, user, (p) =>
          this.issues.checkCanCreate(p, projectId),
        );
        return {
          status: HttpStatus.CREATED,
          body: {
            issue: await this.issues.create(tx, principal, projectId, input),
          },
        };
      },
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

  @Get('projects/:projectId/issue-counts')
  async counts(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Query() query: unknown,
  ): Promise<IssueCountsResponse> {
    const parsed = parseRequest(IssueCountsQuery, query);
    const projectId = await this.projectId(projectRef);
    return this.issues.counts(await this.principal(req), projectId, parsed);
  }

  @Get('issues')
  async listAll(
    @Req() req: SessionRequest,
    @Query() query: unknown,
  ): Promise<AllIssuesResponse> {
    const parsed = parseRequest(AllIssuesQuery, query);
    return this.issues.listAll(await this.principal(req), parsed);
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

  @Patch('issues/:issueRef')
  async update(
    @Req() req: SessionRequest,
    @Param('issueRef') issueRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<IssueResponse> {
    const input = parseRequest(UpdateIssueRequest, body);
    // The resolved id scopes the idempotency key, so the key and the UUID path are one operation.
    const issueId = await this.issues.idOf(issueRef);
    if (!issueId) throw apiError(HttpStatus.NOT_FOUND, 'ISSUE_NOT_FOUND');
    const user = this.user(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${user.id}`,
        operation: `issues.update:${issueId}`,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request: input,
      },
      async (tx) => {
        const principal = await this.projects.actingAs(tx, user, async (p) => {
          await this.issues.writable(p, issueId, tx);
        });
        return {
          status: HttpStatus.OK,
          body: {
            issue: await this.issues.update(tx, principal, issueId, input),
          },
        };
      },
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return result.body;
  }

  @Get('issues/:issueRef/history')
  async history(
    @Req() req: SessionRequest,
    @Param('issueRef') issueRef: string,
  ): Promise<IssueHistoryResponse> {
    return {
      history: await this.issues.history(await this.principal(req), issueRef),
    };
  }

  @Get('issues/:issueRef/relations')
  async listRelations(
    @Req() req: SessionRequest,
    @Param('issueRef') issueRef: string,
  ): Promise<IssueRelationListResponse> {
    return {
      relations: await this.relations.list(await this.principal(req), issueRef),
    };
  }

  @Post('issues/:issueRef/relations')
  async addRelation(
    @Req() req: SessionRequest,
    @Param('issueRef') issueRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<IssueRelationResponse> {
    const input = parseRequest(CreateIssueRelationRequest, body);
    const issueId = await this.issues.idOf(issueRef);
    if (!issueId) throw apiError(HttpStatus.NOT_FOUND, 'ISSUE_NOT_FOUND');
    const user = this.user(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${user.id}`,
        operation: `issues.relations.add:${issueId}`,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request: input,
      },
      async (tx) => {
        const principal = await this.projects.actingAs(tx, user, async (p) => {
          await this.issues.writable(p, issueId, tx);
        });
        return {
          status: HttpStatus.CREATED,
          body: {
            relation: await this.relations.add(tx, principal, issueId, input),
          },
        };
      },
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return result.body;
  }

  @Delete('issues/:issueRef/relations/:relationId')
  async removeRelation(
    @Req() req: SessionRequest,
    @Param('issueRef') issueRef: string,
    @Param('relationId') relationId: string,
    @Query('expectedVersion') expected: string | undefined,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    const expectedVersion = parseRequest(
      ExpectedVersion,
      expected === undefined ? undefined : Number(expected),
    );
    // Before the issue is looked up, so the answer says nothing about whether it exists.
    if (!isUuid(relationId)) {
      throw apiError(HttpStatus.NOT_FOUND, 'RELATION_NOT_FOUND');
    }
    const issueId = await this.issues.idOf(issueRef);
    if (!issueId) throw apiError(HttpStatus.NOT_FOUND, 'ISSUE_NOT_FOUND');
    const user = this.user(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${user.id}`,
        operation: `issues.relations.remove:${relationId}`,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request: { expectedVersion },
      },
      async (tx) => {
        const principal = await this.projects.actingAs(tx, user, async (p) => {
          await this.issues.writable(p, issueId, tx);
        });
        await this.relations.remove(
          tx,
          principal,
          issueId,
          relationId,
          expectedVersion,
        );
        return { status: HttpStatus.NO_CONTENT, body: undefined };
      },
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
  }

  private async projectId(ref: string): Promise<string> {
    const projectId = await this.projects.resolveId(ref);
    if (!projectId) throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    return projectId;
  }

  private user(req: SessionRequest): SignedInUser {
    const active = req.vectoraSession;
    if (!active) throw new Error('SessionGuard did not run');
    return active.user;
  }

  private principal(req: SessionRequest): Promise<UserPrincipal> {
    return this.projects.principalFor(this.user(req));
  }
}
