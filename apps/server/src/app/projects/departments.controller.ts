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
import type { UserPrincipal } from '@vectora-os/authz';
import {
  AddMemberRequest,
  CreateDepartmentRequest,
  type DepartmentListResponse,
  type DepartmentMemberListResponse,
  type DepartmentMemberResponse,
  type DepartmentResponse,
  ExpectedVersion,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  UpdateDepartmentRequest,
  UpdateMemberRequest,
} from '@vectora-os/contracts';
import type { ServerResponse } from 'node:http';
import {
  IdempotencyService,
  type IdempotentResult,
  type Tx,
} from '../idempotency/idempotency.service.js';
import { IdempotencyKeyGuard } from '../idempotency/idempotency-key.guard.js';
import { apiError } from '../http/api-error.js';
import { parseRequest } from '../http/parse-request.js';
import { NoStoreInterceptor } from '../identity/no-store.interceptor.js';
import {
  header,
  SessionGuard,
  type SessionRequest,
} from '../identity/session.guard.js';
import { DepartmentsService } from './departments.service.js';
import {
  type AllowedCheck,
  ProjectsService,
  type SignedInUser,
} from './projects.service.js';

/**
 * Departments and their members over REST (VX-132, VX-ADR-37). `:departmentId` is the department's
 * UUID or its key, such as `ENG`. Sessions only; every mutation needs `Idempotency-Key` and, when it
 * changes an existing record, `expectedVersion` (VX-ADR-33).
 */
@Controller('departments')
@UseGuards(SessionGuard, IdempotencyKeyGuard)
@UseInterceptors(NoStoreInterceptor)
export class DepartmentsController {
  constructor(
    @Inject(DepartmentsService)
    private readonly departments: DepartmentsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  async list(@Req() req: SessionRequest): Promise<DepartmentListResponse> {
    return {
      departments: await this.departments.list(await this.principal(req)),
    };
  }

  @Post()
  async create(
    @Req() req: SessionRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DepartmentResponse> {
    const input = parseRequest(CreateDepartmentRequest, body);
    return this.mutate(
      req,
      res,
      'departments.create',
      input,
      (p) => this.departments.check(p, { action: 'department.create' }),
      async (tx, p) => ({
        status: HttpStatus.CREATED,
        body: { department: await this.departments.create(tx, p, input) },
      }),
    );
  }

  @Get(':departmentId')
  async get(
    @Req() req: SessionRequest,
    @Param('departmentId') departmentRef: string,
  ): Promise<DepartmentResponse> {
    const departmentId = await this.departmentId(departmentRef);
    return {
      department: await this.departments.get(
        await this.principal(req),
        departmentId,
      ),
    };
  }

  @Patch(':departmentId')
  async update(
    @Req() req: SessionRequest,
    @Param('departmentId') departmentRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DepartmentResponse> {
    const input = parseRequest(UpdateDepartmentRequest, body);
    const departmentId = await this.departmentId(departmentRef);
    return this.mutate(
      req,
      res,
      `departments.update:${departmentId}`,
      input,
      (p) =>
        this.departments.check(p, {
          action: 'department.settings',
          departmentId,
        }),
      async (tx, p) => ({
        status: HttpStatus.OK,
        body: {
          department: await this.departments.update(tx, p, departmentId, input),
        },
      }),
    );
  }

  @Get(':departmentId/members')
  async members(
    @Req() req: SessionRequest,
    @Param('departmentId') departmentRef: string,
  ): Promise<DepartmentMemberListResponse> {
    const departmentId = await this.departmentId(departmentRef);
    return {
      members: await this.departments.members(
        await this.principal(req),
        departmentId,
      ),
    };
  }

  @Post(':departmentId/members')
  async addMember(
    @Req() req: SessionRequest,
    @Param('departmentId') departmentRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DepartmentMemberResponse> {
    const input = parseRequest(AddMemberRequest, body);
    const departmentId = await this.departmentId(departmentRef);
    return this.mutate(
      req,
      res,
      `departments.members.add:${departmentId}`,
      input,
      (p) => this.departments.checkCanGrant(p, departmentId, input.role),
      async (tx, p) => ({
        status: HttpStatus.CREATED,
        body: {
          member: await this.departments.addMember(tx, p, departmentId, input),
        },
      }),
      'change',
    );
  }

  @Patch(':departmentId/members/:userId')
  async updateMember(
    @Req() req: SessionRequest,
    @Param('departmentId') departmentRef: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DepartmentMemberResponse> {
    const input = parseRequest(UpdateMemberRequest, body);
    const departmentId = await this.departmentId(departmentRef);
    return this.mutate(
      req,
      res,
      `departments.members.update:${departmentId}:${userId}`,
      input,
      (p) => this.departments.checkCanGrant(p, departmentId, input.role),
      async (tx, p) => ({
        status: HttpStatus.OK,
        body: {
          member: await this.departments.updateMember(
            tx,
            p,
            departmentId,
            userId,
            input,
          ),
        },
      }),
      'change',
    );
  }

  @Delete(':departmentId/members/:userId')
  async removeMember(
    @Req() req: SessionRequest,
    @Param('departmentId') departmentRef: string,
    @Param('userId') userId: string,
    @Query('expectedVersion') expected: string | undefined,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    const expectedVersion = parseRequest(
      ExpectedVersion,
      expected === undefined ? undefined : Number(expected),
    );
    const departmentId = await this.departmentId(departmentRef);
    await this.mutate(
      req,
      res,
      `departments.members.remove:${departmentId}:${userId}`,
      { expectedVersion },
      (p) =>
        this.departments.check(p, {
          action: 'department.member.manage',
          departmentId,
        }),
      async (tx, p) => {
        await this.departments.removeMember(
          tx,
          p,
          departmentId,
          userId,
          expectedVersion,
        );
        return { status: HttpStatus.NO_CONTENT, body: undefined };
      },
      'change',
    );
  }

  /**
   * The department's id from the path, which may hold its UUID or its key (VX-ADR-34). An unknown key
   * is 404 here; a known one is authorized by the service, which answers 404 without a role too.
   */
  private async departmentId(ref: string): Promise<string> {
    const departmentId = await this.departments.resolveId(ref);
    if (!departmentId)
      throw apiError(HttpStatus.NOT_FOUND, 'DEPARTMENT_NOT_FOUND');
    return departmentId;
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
