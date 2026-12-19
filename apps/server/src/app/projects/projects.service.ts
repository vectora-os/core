// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AuthorizeRequest,
  authorize,
  effectiveProjectRole,
  type ProjectRole,
  projectScope,
  roleAtLeast,
  type UserPrincipal,
} from '@vectora-os/authz';
import {
  isUuid,
  PROJECT_KEY_PATTERN,
  type AddMemberRequest,
  type CreateProjectRequest,
  type Project,
  type ProjectMember,
  type ProjectPerson,
  type ProjectSummary,
  type UpdateMemberRequest,
  type UpdateProjectRequest,
} from '@vectora-os/contracts';
import {
  appUser,
  type Database,
  department,
  departmentMember,
  project,
  projectMember,
} from '@vectora-os/db';
import { and, asc, count, eq, exists, inArray, or, sql } from 'drizzle-orm';
import { apiError } from '../http/api-error.js';
import { DATABASE } from '../database/database.module.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { UsersService } from '../identity/users.service.js';
import type { Executor } from '../database/executor.js';
import { DepartmentsService } from './departments.service.js';
import { ensureAllowed, isUniqueViolation, userNotFound } from './errors.js';
import { claimKey } from './keys.js';

type Db = Database | Tx;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** Throws the refusal if the principal may not do what is asked. */
export type AllowedCheck = (
  principal: UserPrincipal,
  tx: Tx,
) => void | Promise<void>;

/** Who a request acts for, as the session has it. */
export interface SignedInUser {
  id: string;
  instanceAdmin: boolean;
}

/**
 * Called inside the transaction that creates a project, so another module sets up what it owns
 * for the project (the Issues module: the default statuses, VX-130) or the creation fails as a whole.
 * Projects never writes to other modules' tables and does not depend on them.
 */
export type ProjectCreatedHook = (tx: Tx, projectId: string) => Promise<void>;

/**
 * Projects module (VX-92): owns `project` and `project_member`; departments live in
 * `DepartmentsService` of the same module. Every operation is authorized with
 * `authorize()` (VX-ADR-31); every mutation runs in the caller's idempotent transaction (VX-ADR-33).
 */
@Injectable()
export class ProjectsService {
  private readonly logger = new Logger('Projects');
  private readonly createdHooks: ProjectCreatedHook[] = [];

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(DepartmentsService)
    private readonly departments: DepartmentsService,
  ) {}

  /** Registers a hook run in every project-creating transaction, after the project is inserted. */
  onProjectCreated(hook: ProjectCreatedHook): void {
    this.createdHooks.push(hook);
  }

  /**
   * The signed-in user as a principal, with their roles in projects and departments. For reads; a
   * mutation authorizes with `actingAs()`.
   */
  async principalFor(
    user: SignedInUser,
    db: Executor = this.db,
  ): Promise<UserPrincipal> {
    const rows = await db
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
      ...(await this.departments.rolesOf(user.id, db)),
    };
  }

  /**
   * The principal of a mutation, read inside its transaction. Roles cannot change until it commits:
   * every mutation holds a shared lock, and one that changes who has which role (`'change'`:
   * members, moving a project) holds it alone. So someone whose role was just taken away cannot act
   * on it, above all not to give it back to themselves. Call it first in the transaction: taken
   * before any row lock, it cannot deadlock with them.
   *
   * `allowed` throws if the user may not do this. It runs before the lock, so people without a role
   * cannot hold others up with requests that will be refused. The mutation still authorizes with
   * the principal returned here: the role may go while this waits.
   */
  async actingAs(
    tx: Tx,
    user: SignedInUser,
    allowed: AllowedCheck,
    roles: 'keep' | 'change' = 'keep',
  ): Promise<UserPrincipal> {
    await allowed(await this.principalFor(user, tx), tx);
    await tx.execute(
      roles === 'change'
        ? sql`select pg_advisory_xact_lock(hashtextextended('projects.roles', 0))`
        : sql`select pg_advisory_xact_lock_shared(hashtextextended('projects.roles', 0))`,
    );
    return this.principalFor(user, tx);
  }

  async list(principal: UserPrincipal): Promise<Project[]> {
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
    return this.present(this.db, principal, rows);
  }

  async get(principal: UserPrincipal, projectId: string): Promise<Project> {
    this.check(principal, { action: 'project.read', projectId });
    return this.presentOne(
      this.db,
      principal,
      await this.load(this.db, projectId),
    );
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

  /** Everyone with access to the project and the role that counts, own or from its department. */
  async people(
    principal: UserPrincipal,
    projectId: string,
  ): Promise<ProjectPerson[]> {
    this.check(principal, { action: 'project.read', projectId });
    const own = await this.memberRows(this.db, projectId);
    const inherited = await this.departments.membersOfProject(projectId);
    const people = new Map<string, ProjectPerson>(
      own.map(({ userId, email, role }) => [
        userId,
        { userId, email, role, inherited: false },
      ]),
    );
    for (const { userId, email, role } of inherited) {
      const current = people.get(userId);
      if (!current || !roleAtLeast(current.role, role)) {
        people.set(userId, { userId, email, role, inherited: true });
      }
    }
    return [...people.values()].sort((a, b) => (a.email < b.email ? -1 : 1));
  }

  /** The id of a department by its UUID or key, for other modules. No authorization. */
  departmentId(ref: string): Promise<string | undefined> {
    return this.departments.resolveId(ref);
  }

  /**
   * For other modules: everyone with a role in any of the projects, their own or through its
   * department. No authorization: the caller has checked these projects.
   */
  async peopleOf(
    projectIds: string[],
  ): Promise<{ userId: string; email: string }[]> {
    if (projectIds.length === 0) return [];
    const { db } = this;
    return db
      .select({ userId: appUser.id, email: appUser.email })
      .from(appUser)
      .where(
        or(
          exists(
            db
              .select({ one: sql`1` })
              .from(projectMember)
              .where(
                and(
                  eq(projectMember.userId, appUser.id),
                  inArray(projectMember.projectId, projectIds),
                ),
              ),
          ),
          exists(
            db
              .select({ one: sql`1` })
              .from(departmentMember)
              .innerJoin(
                project,
                eq(project.departmentId, departmentMember.departmentId),
              )
              .where(
                and(
                  eq(departmentMember.userId, appUser.id),
                  inArray(project.id, projectIds),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(appUser.email));
  }

  /**
   * For other modules: whether a user has any role in the project, their own or through its
   * department (the same people `authorize()` lets in). No authorization here; the caller
   * has authorized its own action (e.g. Issues checks an assignee is in the issue's project).
   */
  async isMember(
    projectId: string,
    userId: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    if (!isUuid(projectId) || !isUuid(userId)) return false;
    const [row] = await db
      .select({ id: project.id })
      .from(project)
      .where(
        and(
          eq(project.id, projectId),
          or(
            exists(
              db
                .select({ one: sql`1` })
                .from(projectMember)
                .where(
                  and(
                    eq(projectMember.projectId, project.id),
                    eq(projectMember.userId, userId),
                  ),
                ),
            ),
            exists(
              db
                .select({ one: sql`1` })
                .from(departmentMember)
                .where(
                  and(
                    eq(departmentMember.departmentId, project.departmentId),
                    eq(departmentMember.userId, userId),
                  ),
                ),
            ),
          ),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async create(
    tx: Tx,
    principal: UserPrincipal,
    input: CreateProjectRequest,
  ): Promise<Project> {
    const departmentId = await this.checkCanCreate(tx, principal, input);
    const ownerId = input.ownerEmail
      ? (await this.userByEmail(tx, input.ownerEmail)).id
      : principal.userId;
    if (!(await claimKey(tx, input.key, 'project'))) {
      throw apiError(HttpStatus.CONFLICT, 'PROJECT_KEY_TAKEN', {
        params: { key: input.key },
      });
    }
    let row: typeof project.$inferSelect | undefined;
    try {
      [row] = await tx
        .insert(project)
        .values({
          key: input.key,
          name: input.name,
          description: input.description,
          departmentId,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error, 'project_key_key')) {
        throw apiError(HttpStatus.CONFLICT, 'PROJECT_KEY_TAKEN', {
          params: { key: input.key },
        });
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
      `project ${row.id} created by user ${principal.userId}, owner user ${ownerId}, department ${departmentId ?? 'none'}`,
    );
    return this.presentOne(
      tx,
      ownerId === principal.userId
        ? {
            ...principal,
            projectRoles: { ...principal.projectRoles, [row.id]: 'owner' },
          }
        : principal,
      row,
    );
  }

  async update(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    input: UpdateProjectRequest,
  ): Promise<Project> {
    this.check(principal, { action: 'project.settings', projectId });
    // Moving gives every member of the target department a role in the project, so it takes an
    // owner of the project (above) who is also an owner of that department.
    const departmentId =
      input.departmentKey == null
        ? input.departmentKey
        : await this.departmentFor(tx, principal, input.departmentKey);
    const [row] = await tx
      .update(project)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && {
          description: input.description,
        }),
        ...(departmentId !== undefined && { departmentId }),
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
    if (row) {
      if (departmentId !== undefined) {
        // Until the audit log (VX-30): a move changes who can see the project.
        this.logger.log(
          `project ${projectId} → department ${departmentId ?? 'none'} (by user ${principal.userId})`,
        );
      }
      return this.presentOne(tx, principal, row);
    }
    const current = await this.load(tx, projectId);
    throw apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
      extra: { currentVersion: current.version },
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
        throw apiError(HttpStatus.CONFLICT, 'ALREADY_MEMBER');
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
      throw apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
        extra: { currentVersion: current.version },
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
      throw apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
        extra: { currentVersion: current.version },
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

  /**
   * Whether a new project or department could take `key` (VX-ADR-37). Only someone who can create
   * one may ask: the answer says that a project they cannot see exists.
   */
  async keyAvailable(principal: UserPrincipal, key: string): Promise<boolean> {
    const creates =
      authorize(principal, { action: 'project.create' }).allowed ||
      authorize(principal, { action: 'department.create' }).allowed ||
      Object.values(principal.departmentRoles).includes('owner');
    if (!creates) throw apiError(HttpStatus.FORBIDDEN, 'NOT_ALLOWED');
    for (const table of [project, department]) {
      const rows = await this.db
        .select({ id: table.id })
        .from(table)
        .where(eq(table.key, key))
        .limit(1);
      if (rows.length > 0) return false;
    }
    return true;
  }

  /**
   * In a department its owners create projects; outside one, instance admins (VX-ADR-37). An admin
   * gets no say in a department they have no role in. Returns the department's id.
   */
  async checkCanCreate(
    tx: Tx,
    principal: UserPrincipal,
    input: CreateProjectRequest,
  ): Promise<string | null> {
    if (input.departmentKey !== undefined) {
      return this.departmentFor(tx, principal, input.departmentKey);
    }
    this.check(principal, { action: 'project.create' });
    return null;
  }

  check(principal: UserPrincipal, request: AuthorizeRequest): void {
    if ('projectId' in request && !UUID.test(request.projectId)) {
      throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    }
    ensureAllowed(authorize(principal, request), 'Project');
  }

  /**
   * Owners manage members. An instance admin may also make someone an owner (assign_owner), so a
   * project never stays without one — but gets no other say in it (VX-ADR-31).
   */
  checkCanGrant(
    principal: UserPrincipal,
    projectId: string,
    role: ProjectRole,
  ): void {
    if (!UUID.test(projectId))
      throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    const manage = authorize(principal, { action: 'member.manage', projectId });
    if (manage.allowed) return;
    if (
      role === 'owner' &&
      authorize(principal, { action: 'project.assign_owner' }).allowed
    ) {
      return;
    }
    ensureAllowed(manage, 'Project');
  }

  /** Serializes member changes of one project, so two owners cannot demote each other at once. */
  private async lockProject(tx: Tx, projectId: string): Promise<void> {
    const [row] = await tx
      .select({ id: project.id })
      .from(project)
      .where(eq(project.id, projectId))
      .for('update');
    if (!row) throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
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
      throw apiError(HttpStatus.CONFLICT, 'LAST_OWNER');
    }
  }

  private async load(db: Db, projectId: string) {
    const [row] = await db
      .select()
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1);
    if (!row) throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    return row;
  }

  /** The id of a department the caller may put a project into. */
  private async departmentFor(
    tx: Tx,
    principal: UserPrincipal,
    key: string,
  ): Promise<string> {
    const departmentId = await this.departments.resolveId(key, tx);
    if (!departmentId)
      throw apiError(HttpStatus.NOT_FOUND, 'DEPARTMENT_NOT_FOUND');
    ensureAllowed(
      authorize(principal, { action: 'department.project.add', departmentId }),
      'Department',
    );
    return departmentId;
  }

  /** Projects as REST shows them: with their department, when the caller has a role in it. */
  private async present(
    db: Db,
    principal: UserPrincipal,
    rows: (typeof project.$inferSelect)[],
  ): Promise<Project[]> {
    const departments = await this.departments.visible(
      db,
      principal,
      rows.flatMap((row) => row.departmentId ?? []),
    );
    return rows.map((row) => ({
      ...toSummary(row),
      department: departments.get(row.departmentId ?? '') ?? null,
      // By the department in this row, not the one the principal was loaded with: the project may
      // have just been created or moved.
      role: effectiveProjectRole(
        {
          ...principal,
          projectDepartments: row.departmentId
            ? { [row.id]: row.departmentId }
            : {},
        },
        row.id,
      ),
    }));
  }

  private async presentOne(
    db: Db,
    principal: UserPrincipal,
    row: typeof project.$inferSelect,
  ): Promise<Project> {
    const [presented] = await this.present(db, principal, [row]);
    if (!presented) throw new Error('project was not presented');
    return presented;
  }

  private async userByEmail(tx: Tx, email: string) {
    const user = await this.users.findByEmail(email, tx);
    if (!user) throw userNotFound();
    return user;
  }

  private async member(db: Db, projectId: string, userId: string) {
    if (!UUID.test(userId))
      throw apiError(HttpStatus.NOT_FOUND, 'MEMBER_NOT_FOUND');
    const [row] = (await this.memberRows(db, projectId, userId)) ?? [];
    if (!row) throw apiError(HttpStatus.NOT_FOUND, 'MEMBER_NOT_FOUND');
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
