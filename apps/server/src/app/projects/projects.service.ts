// SPDX-License-Identifier: AGPL-3.0-only
import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  type AuthorizeDecision,
  type AuthorizeRequest,
  authorize,
  denialStatus,
  type ProjectRole,
  projectScope,
  type UserPrincipal,
} from '@vectora-os/authz';
import {
  isUuid,
  PROJECT_KEY_PATTERN,
  type AddMemberRequest,
  type CreateProjectRequest,
  type ProjectMember,
  type ProjectSummary,
  type UpdateMemberRequest,
  type UpdateProjectRequest,
} from '@vectora-os/contracts';
import { appUser, type Database, project, projectMember } from '@vectora-os/db';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { UsersService } from '../identity/users.service.js';
import type { Executor } from '../database/executor.js';

type Db = Database | Tx;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function conflict(code: string, message: string, extra: object = {}) {
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code,
    message,
    ...extra,
  });
}

/** One place that turns a denial into the HTTP answer (404 hides projects the caller cannot see). */
function ensureAllowed(decision: AuthorizeDecision): void {
  if (decision.allowed) return;
  switch (denialStatus(decision.reason)) {
    case 'not_found':
      throw new NotFoundException('Project not found');
    case 'forbidden':
      throw new ForbiddenException('Not allowed');
    case 'invalid':
      throw new InternalServerErrorException();
  }
}

function toSummary(row: typeof project.$inferSelect): ProjectSummary {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

const isUniqueViolation = (error: unknown, constraint: string) => {
  const cause = (error as { cause?: { code?: string; constraint?: string } })
    ?.cause;
  const own = error as { code?: string; constraint?: string };
  return [cause, own].some(
    (e) => e?.code === '23505' && e?.constraint === constraint,
  );
};

/**
 * Called inside the transaction that creates a project, so another module sets up what it owns
 * for the project (the Issues module: the default statuses, VX-130) or the creation fails as a whole.
 * Projects never writes to other modules' tables and does not depend on them.
 */
export type ProjectCreatedHook = (tx: Tx, projectId: string) => Promise<void>;

/**
 * Projects module (VX-92): owns `project` and `project_member`. Every operation is authorized with
 * `authorize()` (VX-ADR-31); every mutation runs in the caller's idempotent transaction (VX-ADR-33).
 */
@Injectable()
export class ProjectsService {
  private readonly logger = new Logger('Projects');
  private readonly createdHooks: ProjectCreatedHook[] = [];

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(UsersService) private readonly users: UsersService,
  ) {}

  /** Registers a hook run in every project-creating transaction, after the project is inserted. */
  onProjectCreated(hook: ProjectCreatedHook): void {
    this.createdHooks.push(hook);
  }

  /** The signed-in user as a principal, with the roles of every project they belong to. */
  async principalFor(user: {
    id: string;
    instanceAdmin: boolean;
  }): Promise<UserPrincipal> {
    const rows = await this.db
      .select({ projectId: projectMember.projectId, role: projectMember.role })
      .from(projectMember)
      .where(eq(projectMember.userId, user.id));
    return {
      kind: 'user',
      userId: user.id,
      instanceAdmin: user.instanceAdmin,
      projectRoles: Object.fromEntries(
        rows.map((r) => [r.projectId, r.role as ProjectRole]),
      ),
    };
  }

  async list(principal: UserPrincipal): Promise<ProjectSummary[]> {
    const scope = projectScope(principal, 'project.read');
    if (scope.kind === 'projects' && scope.projectIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(project)
      .where(
        scope.kind === 'all'
          ? undefined
          : inArray(project.id, scope.projectIds),
      )
      .orderBy(asc(project.key));
    return rows.map(toSummary);
  }

  async get(
    principal: UserPrincipal,
    projectId: string,
  ): Promise<ProjectSummary> {
    this.check(principal, { action: 'project.read', projectId });
    return this.load(this.db, projectId);
  }

  /**
   * The id of a project named by its UUID or its key, in any case (`vx` → `VX`; VX-ADR-34), or
   * `undefined`. No authorization: callers authorize the id they get, and answer a missing and a
   * forbidden project the same way.
   */
  async resolveId(
    ref: string,
    db: Executor = this.db,
  ): Promise<string | undefined> {
    if (isUuid(ref)) return ref.toLowerCase();
    const key = ref.toUpperCase();
    if (!PROJECT_KEY_PATTERN.test(key)) return undefined;
    const [row] = await db
      .select({ id: project.id })
      .from(project)
      .where(eq(project.key, key))
      .limit(1);
    return row?.id;
  }

  /** For read ports (MCP): no authorization here, the caller authorizes the project it gets. */
  async find(
    ref: string,
    db: Executor = this.db,
  ): Promise<ProjectSummary | undefined> {
    const projectId = await this.resolveId(ref, db);
    if (!projectId) return undefined;
    const [row] = await db
      .select()
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1);
    return row ? toSummary(row) : undefined;
  }

  /**
   * For other modules: whether a user has any role in the project. No authorization here; the caller
   * has authorized its own action (e.g. Issues checks an assignee is in the issue's project).
   */
  async isMember(
    projectId: string,
    userId: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    if (!isUuid(projectId) || !isUuid(userId)) return false;
    const [row] = await db
      .select({ userId: projectMember.userId })
      .from(projectMember)
      .where(
        and(
          eq(projectMember.projectId, projectId),
          eq(projectMember.userId, userId),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async create(
    tx: Tx,
    principal: UserPrincipal,
    input: CreateProjectRequest,
  ): Promise<ProjectSummary> {
    ensureAllowed(authorize(principal, { action: 'project.create' }));
    const ownerId = input.ownerEmail
      ? (await this.userByEmail(tx, input.ownerEmail)).id
      : principal.userId;
    let row: typeof project.$inferSelect | undefined;
    try {
      [row] = await tx
        .insert(project)
        .values({
          key: input.key,
          name: input.name,
          description: input.description,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error, 'project_key_key')) {
        throw conflict('PROJECT_KEY_TAKEN', `Key ${input.key} is taken`);
      }
      throw error;
    }
    if (!row) throw new Error('project insert returned no row');
    await tx
      .insert(projectMember)
      .values({ projectId: row.id, userId: ownerId, role: 'owner' });
    for (const hook of this.createdHooks) await hook(tx, row.id);
    // Until the audit log (VX-30): who created which project and whom they made owner.
    this.logger.log(
      `project ${row.id} created by user ${principal.userId}, owner user ${ownerId}`,
    );
    return toSummary(row);
  }

  async update(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    input: UpdateProjectRequest,
  ): Promise<ProjectSummary> {
    this.check(principal, { action: 'project.settings', projectId });
    const [row] = await tx
      .update(project)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && {
          description: input.description,
        }),
        version: sql`${project.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(project.id, projectId),
          eq(project.version, input.expectedVersion),
        ),
      )
      .returning();
    if (row) return toSummary(row);
    const current = await this.load(tx, projectId);
    throw conflict('VERSION_CONFLICT', 'The project changed meanwhile', {
      currentVersion: current.version,
    });
  }

  async members(
    principal: UserPrincipal,
    projectId: string,
  ): Promise<ProjectMember[]> {
    this.check(principal, { action: 'project.read', projectId });
    await this.load(this.db, projectId);
    return this.memberRows(this.db, projectId);
  }

  async addMember(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    input: AddMemberRequest,
  ): Promise<ProjectMember> {
    this.checkCanGrant(principal, projectId, input.role);
    await this.lockProject(tx, projectId);
    const user = await this.userByEmail(tx, input.email);
    try {
      await tx
        .insert(projectMember)
        .values({ projectId, userId: user.id, role: input.role });
    } catch (error) {
      if (isUniqueViolation(error, 'project_member_project_id_user_id_pk')) {
        throw conflict('ALREADY_MEMBER', 'This person is already a member');
      }
      throw error;
    }
    this.logMemberChange(principal, projectId, user.id, input.role);
    return this.member(tx, projectId, user.id);
  }

  async updateMember(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    userId: string,
    input: UpdateMemberRequest,
  ): Promise<ProjectMember> {
    this.checkCanGrant(principal, projectId, input.role);
    await this.lockProject(tx, projectId);
    const current = await this.member(tx, projectId, userId);
    if (current.role === 'owner' && input.role !== 'owner') {
      // Only an owner may demote an owner; an instance admin can only make owners.
      this.check(principal, { action: 'member.manage', projectId });
      await this.keepAnOwner(tx, projectId);
    }
    const [row] = await tx
      .update(projectMember)
      .set({
        role: input.role,
        version: sql`${projectMember.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(projectMember.projectId, projectId),
          eq(projectMember.userId, userId),
          eq(projectMember.version, input.expectedVersion),
        ),
      )
      .returning({ userId: projectMember.userId });
    if (!row) {
      throw conflict('VERSION_CONFLICT', 'The membership changed meanwhile', {
        currentVersion: current.version,
      });
    }
    this.logMemberChange(principal, projectId, userId, input.role);
    return this.member(tx, projectId, userId);
  }

  async removeMember(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    userId: string,
    expectedVersion: number,
  ): Promise<void> {
    this.check(principal, { action: 'member.manage', projectId });
    await this.lockProject(tx, projectId);
    const current = await this.member(tx, projectId, userId);
    if (current.version !== expectedVersion) {
      throw conflict('VERSION_CONFLICT', 'The membership changed meanwhile', {
        currentVersion: current.version,
      });
    }
    if (current.role === 'owner') await this.keepAnOwner(tx, projectId);
    await tx
      .delete(projectMember)
      .where(
        and(
          eq(projectMember.projectId, projectId),
          eq(projectMember.userId, userId),
        ),
      );
    this.logMemberChange(principal, projectId, userId, 'removed');
  }

  private check(principal: UserPrincipal, request: AuthorizeRequest): void {
    if ('projectId' in request && !UUID.test(request.projectId)) {
      throw new NotFoundException('Project not found');
    }
    ensureAllowed(authorize(principal, request));
  }

  /**
   * Owners manage members. An instance admin may also make someone an owner (assign_owner), so a
   * project never stays without one — but gets no other say in it (VX-ADR-31).
   */
  private checkCanGrant(
    principal: UserPrincipal,
    projectId: string,
    role: ProjectRole,
  ): void {
    if (!UUID.test(projectId)) throw new NotFoundException('Project not found');
    const manage = authorize(principal, { action: 'member.manage', projectId });
    if (manage.allowed) return;
    if (
      role === 'owner' &&
      authorize(principal, { action: 'project.assign_owner' }).allowed
    ) {
      return;
    }
    ensureAllowed(manage);
  }

  /** Serializes member changes of one project, so two owners cannot demote each other at once. */
  private async lockProject(tx: Tx, projectId: string): Promise<void> {
    const [row] = await tx
      .select({ id: project.id })
      .from(project)
      .where(eq(project.id, projectId))
      .for('update');
    if (!row) throw new NotFoundException('Project not found');
  }

  private async keepAnOwner(tx: Tx, projectId: string): Promise<void> {
    const [row] = await tx
      .select({ owners: count() })
      .from(projectMember)
      .where(
        and(
          eq(projectMember.projectId, projectId),
          eq(projectMember.role, 'owner'),
        ),
      );
    if ((row?.owners ?? 0) <= 1) {
      throw conflict('LAST_OWNER', 'A project needs at least one owner');
    }
  }

  private async load(db: Db, projectId: string) {
    const [row] = await db
      .select()
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1);
    if (!row) throw new NotFoundException('Project not found');
    return toSummary(row);
  }

  private async userByEmail(tx: Tx, email: string) {
    const user = await this.users.findByEmail(email, tx);
    if (!user) {
      throw new UnprocessableEntityException({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        code: 'USER_NOT_FOUND',
        message: 'No account with this email',
      });
    }
    return user;
  }

  private async member(db: Db, projectId: string, userId: string) {
    if (!UUID.test(userId)) throw new NotFoundException('Member not found');
    const [row] = (await this.memberRows(db, projectId, userId)) ?? [];
    if (!row) throw new NotFoundException('Member not found');
    return row;
  }

  private async memberRows(
    db: Db,
    projectId: string,
    userId?: string,
  ): Promise<ProjectMember[]> {
    const rows = await db
      .select({
        userId: projectMember.userId,
        email: appUser.email,
        role: projectMember.role,
        version: projectMember.version,
      })
      .from(projectMember)
      .innerJoin(appUser, eq(appUser.id, projectMember.userId))
      .where(
        and(
          eq(projectMember.projectId, projectId),
          userId ? eq(projectMember.userId, userId) : undefined,
        ),
      )
      .orderBy(asc(appUser.email));
    return rows.map((r) => ({ ...r, role: r.role as ProjectRole }));
  }

  /** Until the audit log (VX-30): ids only, no emails. */
  private logMemberChange(
    principal: UserPrincipal,
    projectId: string,
    userId: string,
    role: string,
  ): void {
    this.logger.log(
      `project ${projectId}: user ${userId} → ${role} (by user ${principal.userId})`,
    );
  }
}
