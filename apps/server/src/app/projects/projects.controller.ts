// SPDX-License-Identifier: AGPL-3.0-only
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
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
import { NoStoreInterceptor } from '../identity/no-store.interceptor.js';
import {
  header,
  SessionGuard,
  type SessionRequest,
} from '../identity/session.guard.js';
import { ProjectsService } from './projects.service.js';

interface Schema<T> {
  safeParse(input: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: { path: PropertyKey[]; message: string }[] };
      };
}

/** Field paths and messages only: request values never come back. */
function parse<T>(schema: Schema<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: 'Invalid request',
      issues: result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    });
  }
  return result.data;
}

/**
 * Projects and members over REST (VX-92). `:projectId` is the project's UUID or its key, such as
 * `VX` (VX-ADR-34). Sessions only; every mutation needs `Idempotency-Key`
 * and, when it changes an existing record, `expectedVersion` (VX-ADR-33).
 */
@Controller('projects')
@UseGuards(SessionGuard)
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
    const input = parse(CreateProjectRequest, body);
    return this.mutate(req, res, 'projects.create', input, async (tx, p) => ({
      status: HttpStatus.CREATED,
      body: { project: await this.projects.create(tx, p, input) },
    }));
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
    const input = parse(UpdateProjectRequest, body);
    const projectId = await this.projectId(projectRef);
    return this.mutate(
      req,
      res,
      `projects.update:${projectId}`,
      input,
      async (tx, p) => ({
        status: HttpStatus.OK,
        body: { project: await this.projects.update(tx, p, projectId, input) },
      }),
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

  @Post(':projectId/members')
  async addMember(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<ProjectMemberResponse> {
    const input = parse(AddMemberRequest, body);
    const projectId = await this.projectId(projectRef);
    return this.mutate(
      req,
      res,
      `projects.members.add:${projectId}`,
      input,
      async (tx, p) => ({
        status: HttpStatus.CREATED,
        body: {
          member: await this.projects.addMember(tx, p, projectId, input),
        },
      }),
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
    const input = parse(UpdateMemberRequest, body);
    const projectId = await this.projectId(projectRef);
    return this.mutate(
      req,
      res,
      `projects.members.update:${projectId}:${userId}`,
      input,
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
    const expectedVersion = parse(
      ExpectedVersion,
      expected === undefined ? undefined : Number(expected),
    );
    const projectId = await this.projectId(projectRef);
    await this.mutate(
      req,
      res,
      `projects.members.remove:${projectId}:${userId}`,
      { expectedVersion },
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
    );
  }

  /**
   * The project's id from the path, which may hold its UUID or its key (VX-ADR-34). An unknown key
   * is 404 here; a known one is authorized by the service, which answers 404 without a role too.
   */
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

  /**
   * Runs one mutation idempotently and writes its status; a repeat with the same key and body gets
   * the stored result and `Idempotent-Replayed: true`.
   */
  private async mutate<T>(
    req: SessionRequest,
    res: ServerResponse,
    operation: string,
    request: unknown,
    work: (tx: Tx, principal: UserPrincipal) => Promise<IdempotentResult<T>>,
  ): Promise<T> {
    const principal = await this.principal(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${principal.userId}`,
        operation,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request,
      },
      (tx) => work(tx, principal),
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return result.body;
  }
}
