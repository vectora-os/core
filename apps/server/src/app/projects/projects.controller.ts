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
  AddMemberRequest,
  CreateProjectRequest,
  ExpectedVersion,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  type ProjectListResponse,
  type ProjectMemberListResponse,
  type ProjectMemberResponse,
  type ProjectPersonListResponse,
  type ProjectResponse,
  UpdateMemberRequest,
  UpdateProjectRequest,
} from '@vectora-os/contracts';
import type { ServerResponse } from 'node:http';
import {
  IdempotencyService,
  type IdempotentResult,
  type Tx,
} from '../idempotency/idempotency.service.js';
import { IdempotencyKeyGuard } from '../idempotency/idempotency-key.guard.js';
import { parseRequest } from '../http/parse-request.js';
import { NoStoreInterceptor } from '../identity/no-store.interceptor.js';
import {
  header,
  SessionGuard,
  type SessionRequest,
} from '../identity/session.guard.js';
import {
  type AllowedCheck,
  ProjectsService,
  type SignedInUser,
} from './projects.service.js';

/**
 * Projects and members over REST (VX-92). `:projectId` is the project's UUID or its key, such as
 * `VX` (VX-ADR-34). Sessions only; every mutation needs `Idempotency-Key`
 * and, when it changes an existing record, `expectedVersion` (VX-ADR-33).
 */
@Controller('projects')
@UseGuards(SessionGuard, IdempotencyKeyGuard)
@UseInterceptors(NoStoreInterceptor)
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  async list(@Req() req: SessionRequest): Promise<ProjectListResponse> {
    return { projects: await this.projects.list(await this.principal(req)) };
  }

  @Post()
  async create(
    @Req() req: SessionRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<ProjectResponse> {
    const input = parseRequest(CreateProjectRequest, body);
    return this.mutate(
      req,
      res,
      'projects.create',
      input,
      async (p, tx) => {
        await this.projects.checkCanCreate(tx, p, input);
      },
      async (tx, p) => ({
        status: HttpStatus.CREATED,
        body: { project: await this.projects.create(tx, p, input) },
      }),
    );
  }

  @Get(':projectId')
  async get(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
  ): Promise<ProjectResponse> {
    const projectId = await this.projectId(projectRef);
    return {
      project: await this.projects.get(await this.principal(req), projectId),
    };
  }

  @Patch(':projectId')
  async update(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<ProjectResponse> {
    const input = parseRequest(UpdateProjectRequest, body);
    const projectId = await this.projectId(projectRef);
    return this.mutate(
      req,
      res,
      `projects.update:${projectId}`,
      input,
      (p) => this.projects.check(p, { action: 'project.settings', projectId }),
      async (tx, p) => ({
        status: HttpStatus.OK,
        body: { project: await this.projects.update(tx, p, projectId, input) },
      }),
      'change',
    );
  }

  @Get(':projectId/members')
  async members(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
  ): Promise<ProjectMemberListResponse> {
    const projectId = await this.projectId(projectRef);
    return {
      members: await this.projects.members(
        await this.principal(req),
        projectId,
      ),
    };
  }

  @Get(':projectId/people')
  async people(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
  ): Promise<ProjectPersonListResponse> {
    const projectId = await this.projectId(projectRef);
    return {
      people: await this.projects.people(await this.principal(req), projectId),
    };
  }

  @Post(':projectId/members')
  async addMember(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<ProjectMemberResponse> {
    const input = parseRequest(AddMemberRequest, body);
    const projectId = await this.projectId(projectRef);
    return this.mutate(
      req,
      res,
      `projects.members.add:${projectId}`,
      input,
      (p) => this.projects.checkCanGrant(p, projectId, input.role),
      async (tx, p) => ({
        status: HttpStatus.CREATED,
        body: {
          member: await this.projects.addMember(tx, p, projectId, input),
        },
      }),
      'change',
    );
  }

  @Patch(':projectId/members/:userId')
  async updateMember(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<ProjectMemberResponse> {
    const input = parseRequest(UpdateMemberRequest, body);
    const projectId = await this.projectId(projectRef);
    return this.mutate(
      req,
      res,
      `projects.members.update:${projectId}:${userId}`,
      input,
      (p) => this.projects.checkCanGrant(p, projectId, input.role),
      async (tx, p) => ({
        status: HttpStatus.OK,
        body: {
          member: await this.projects.updateMember(
            tx,
            p,
            projectId,
            userId,
            input,
          ),
        },
      }),
      'change',
    );
  }

  @Delete(':projectId/members/:userId')
  async removeMember(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Param('userId') userId: string,
    @Query('expectedVersion') expected: string | undefined,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    const expectedVersion = parseRequest(
      ExpectedVersion,
      expected === undefined ? undefined : Number(expected),
    );
    const projectId = await this.projectId(projectRef);
    await this.mutate(
      req,
      res,
      `projects.members.remove:${projectId}:${userId}`,
      { expectedVersion },
      (p) => this.projects.check(p, { action: 'member.manage', projectId }),
      async (tx, p) => {
        await this.projects.removeMember(
          tx,
          p,
          projectId,
          userId,
          expectedVersion,
        );
        return { status: HttpStatus.NO_CONTENT, body: undefined };
      },
      'change',
    );
  }

  /**
   * The project's id from the path, which may hold its UUID or its key (VX-ADR-34). An unknown key
   * is 404 here; a known one is authorized by the service, which answers 404 without a role too.
   */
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

  /**
   * Runs one mutation idempotently and writes its status; a repeat with the same key and body gets
   * the stored result and `Idempotent-Replayed: true`.
   */
  private async mutate<T>(
    req: SessionRequest,
    res: ServerResponse,
    operation: string,
    request: unknown,
    allowed: AllowedCheck,
    work: (tx: Tx, principal: UserPrincipal) => Promise<IdempotentResult<T>>,
    roles: 'keep' | 'change' = 'keep',
  ): Promise<T> {
    const user = this.user(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${user.id}`,
        operation,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request,
      },
      async (tx) =>
        work(tx, await this.projects.actingAs(tx, user, allowed, roles)),
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return result.body;
  }
}
