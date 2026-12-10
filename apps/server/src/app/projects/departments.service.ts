// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AuthorizeRequest,
  authorize,
  type DepartmentAction,
  type ProjectRole,
  type UserPrincipal,
} from '@vectora-os/authz';
import {
  type AddMemberRequest,
  type CreateDepartmentRequest,
  type Department,
  type DepartmentMember,
  isUuid,
  PROJECT_KEY_PATTERN,
  type ProjectDepartment,
  type UpdateDepartmentRequest,
  type UpdateMemberRequest,
} from '@vectora-os/contracts';
import {
  appUser,
  type Database,
  department,
  departmentMember,
  project,
} from '@vectora-os/db';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { apiError } from '../http/api-error.js';
import { DATABASE } from '../database/database.module.js';
import type { Executor } from '../database/executor.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { UsersService } from '../identity/users.service.js';
import { ensureAllowed, isUniqueViolation, userNotFound } from './errors.js';
import { claimKey } from './keys.js';

type Db = Database | Tx;

function toDepartment(
  row: typeof department.$inferSelect,
  principal: UserPrincipal,
): Department {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    role: principal.departmentRoles[row.id] ?? null,
  };
}

/**
 * Departments (VX-132, VX-ADR-37): owns `department` and `department_member`. A role in a department
 * counts in all its projects (`effectiveProjectRole` in `packages/authz`), so adding a member here
 * gives access to each of them.
 */
@Injectable()
export class DepartmentsService {
  private readonly logger = new Logger('Departments');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(UsersService) private readonly users: UsersService,
  ) {}

  /** The department part of a user's principal: their roles and the projects that inherit them. */
  async rolesOf(
    userId: string,
    db: Executor = this.db,
  ): Promise<Pick<UserPrincipal, 'departmentRoles' | 'projectDepartments'>> {
    const rows = await db
      .select({
        departmentId: departmentMember.departmentId,
        role: departmentMember.role,
        projectId: project.id,
      })
      .from(departmentMember)
      .leftJoin(
        project,
        eq(project.departmentId, departmentMember.departmentId),
      )
      .where(eq(departmentMember.userId, userId));
    return {
      departmentRoles: Object.fromEntries(
        rows.map((r) => [r.departmentId, r.role as ProjectRole]),
      ),
      projectDepartments: Object.fromEntries(
        rows.flatMap((r) =>
          r.projectId === null ? [] : [[r.projectId, r.departmentId]],
        ),
      ),
    };
  }

  /** Who has a role in a project through its department. No authorization: the caller has it. */
  async membersOfProject(projectId: string): Promise<DepartmentMember[]> {
    const [row] = await this.db
      .select({ departmentId: project.departmentId })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1);
    return row?.departmentId ? this.memberRows(this.db, row.departmentId) : [];
  }

  /** Those of the given departments the caller may see, by id. */
  async visible(
    db: Db,
    principal: UserPrincipal,
    ids: string[],
  ): Promise<Map<string, ProjectDepartment>> {
    const allowed = [...new Set(ids)].filter((id) =>
      this.can(principal, 'department.read', id),
    );
    if (allowed.length === 0) return new Map();
    const rows = await db
      .select({
        id: department.id,
        key: department.key,
        name: department.name,
      })
      .from(department)
      .where(inArray(department.id, allowed));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /**
   * The id of a department named by its UUID or its key, in any case, or `undefined`. No
   * authorization: callers authorize the id, and answer a missing and a forbidden one the same way.
   */
  async resolveId(
    ref: string,
    db: Executor = this.db,
  ): Promise<string | undefined> {
    if (isUuid(ref)) return ref.toLowerCase();
    const key = ref.toUpperCase();
    if (!PROJECT_KEY_PATTERN.test(key)) return undefined;
    const [row] = await db
      .select({ id: department.id })
      .from(department)
      .where(eq(department.key, key))
      .limit(1);
    return row?.id;
  }

  async list(principal: UserPrincipal): Promise<Department[]> {
    const ids = Object.keys(principal.departmentRoles).filter((id) =>
      this.can(principal, 'department.read', id),
    );
    if (ids.length === 0) return [];
    const rows = await this.db
      .select()
      .from(department)
      .where(inArray(department.id, ids))
      .orderBy(asc(department.key));
    return rows.map((row) => toDepartment(row, principal));
  }

  async get(
    principal: UserPrincipal,
    departmentId: string,
  ): Promise<Department> {
    this.check(principal, { action: 'department.read', departmentId });
    return toDepartment(await this.load(this.db, departmentId), principal);
  }

  async create(
    tx: Tx,
    principal: UserPrincipal,
    input: CreateDepartmentRequest,
  ): Promise<Department> {
    this.check(principal, { action: 'department.create' });
    const ownerId = input.ownerEmail
      ? (await this.userByEmail(tx, input.ownerEmail)).id
      : principal.userId;
    const taken = () =>
      apiError(HttpStatus.CONFLICT, 'DEPARTMENT_KEY_TAKEN', {
        params: { key: input.key },
      });
    if (!(await claimKey(tx, input.key, 'department'))) throw taken();
    let row: typeof department.$inferSelect | undefined;
    try {
      [row] = await tx
        .insert(department)
        .values({
          key: input.key,
          name: input.name,
          description: input.description,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error, 'department_key_key')) throw taken();
      throw error;
    }
    if (!row) throw new Error('department insert returned no row');
    await tx
      .insert(departmentMember)
      .values({ departmentId: row.id, userId: ownerId, role: 'owner' });
    // Until the audit log (VX-30): ids only.
    this.logger.log(
      `department ${row.id} created by user ${principal.userId}, owner user ${ownerId}`,
    );
    return toDepartment(
      row,
      ownerId === principal.userId
        ? {
            ...principal,
            departmentRoles: {
              ...principal.departmentRoles,
              [row.id]: 'owner',
            },
          }
        : principal,
    );
  }

  async update(
    tx: Tx,
    principal: UserPrincipal,
    departmentId: string,
    input: UpdateDepartmentRequest,
  ): Promise<Department> {
    this.check(principal, { action: 'department.settings', departmentId });
    const [row] = await tx
      .update(department)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && {
          description: input.description,
        }),
        version: sql`${department.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(department.id, departmentId),
          eq(department.version, input.expectedVersion),
        ),
      )
      .returning();
    if (row) return toDepartment(row, principal);
    const current = await this.load(tx, departmentId);
    throw apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
      extra: { currentVersion: current.version },
    });
  }

  async members(
    principal: UserPrincipal,
    departmentId: string,
  ): Promise<DepartmentMember[]> {
    this.check(principal, { action: 'department.read', departmentId });
    return this.memberRows(this.db, departmentId);
  }

  async addMember(
    tx: Tx,
    principal: UserPrincipal,
    departmentId: string,
    input: AddMemberRequest,
  ): Promise<DepartmentMember> {
    this.checkCanGrant(principal, departmentId, input.role);
    await this.lock(tx, departmentId);
    const user = await this.userByEmail(tx, input.email);
    try {
      await tx
        .insert(departmentMember)
        .values({ departmentId, userId: user.id, role: input.role });
    } catch (error) {
      if (
        isUniqueViolation(error, 'department_member_department_id_user_id_pk')
      ) {
        throw apiError(HttpStatus.CONFLICT, 'ALREADY_MEMBER');
      }
      throw error;
    }
    this.logMemberChange(principal, departmentId, user.id, input.role);
    return this.member(tx, departmentId, user.id);
  }

  async updateMember(
    tx: Tx,
    principal: UserPrincipal,
    departmentId: string,
    userId: string,
    input: UpdateMemberRequest,
  ): Promise<DepartmentMember> {
    this.checkCanGrant(principal, departmentId, input.role);
    await this.lock(tx, departmentId);
    const current = await this.member(tx, departmentId, userId);
    this.checkVersion(current, input.expectedVersion);
    if (current.role === 'owner' && input.role !== 'owner') {
      await this.keepAnOwner(tx, departmentId);
    }
    await tx
      .update(departmentMember)
      .set({
        role: input.role,
        version: sql`${departmentMember.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(this.membership(departmentId, userId));
    this.logMemberChange(principal, departmentId, userId, input.role);
    return this.member(tx, departmentId, userId);
  }

  async removeMember(
    tx: Tx,
    principal: UserPrincipal,
    departmentId: string,
    userId: string,
    expectedVersion: number,
  ): Promise<void> {
    this.check(principal, { action: 'department.member.manage', departmentId });
    await this.lock(tx, departmentId);
    const current = await this.member(tx, departmentId, userId);
    this.checkVersion(current, expectedVersion);
    if (current.role === 'owner') await this.keepAnOwner(tx, departmentId);
    await tx
      .delete(departmentMember)
      .where(this.membership(departmentId, userId));
    this.logMemberChange(principal, departmentId, userId, 'removed');
  }

  private can(
    principal: UserPrincipal,
    action: DepartmentAction,
    departmentId: string,
  ): boolean {
    return authorize(principal, { action, departmentId }).allowed;
  }

  private check(principal: UserPrincipal, request: AuthorizeRequest): void {
    ensureAllowed(authorize(principal, request), 'Department');
  }

  /**
   * Owners manage members. An instance admin may also make someone an owner, so a department never
   * stays without one, but gets no other say in it (VX-ADR-37), as with projects.
   */
  private checkCanGrant(
    principal: UserPrincipal,
    departmentId: string,
    role: ProjectRole,
  ): void {
    if (
      role === 'owner' &&
      authorize(principal, { action: 'department.assign_owner' }).allowed
    ) {
      return;
    }
    this.check(principal, { action: 'department.member.manage', departmentId });
  }

  /** Under the department's row lock, so the version cannot change after this check. */
  private checkVersion(current: DepartmentMember, expected: number): void {
    if (current.version === expected) return;
    throw apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
      extra: { currentVersion: current.version },
    });
  }

  /** Serializes member changes, so two owners cannot demote each other at once. */
  private async lock(tx: Tx, departmentId: string): Promise<void> {
    const [row] = await tx
      .select({ id: department.id })
      .from(department)
      .where(eq(department.id, departmentId))
      .for('update');
    if (!row) throw apiError(HttpStatus.NOT_FOUND, 'DEPARTMENT_NOT_FOUND');
  }

  private async keepAnOwner(tx: Tx, departmentId: string): Promise<void> {
    const [row] = await tx
      .select({ owners: count() })
      .from(departmentMember)
      .where(
        and(
          eq(departmentMember.departmentId, departmentId),
          eq(departmentMember.role, 'owner'),
        ),
      );
    if ((row?.owners ?? 0) <= 1) {
      throw apiError(HttpStatus.CONFLICT, 'LAST_OWNER');
    }
  }

  private async load(db: Db, departmentId: string) {
    const [row] = await db
      .select()
      .from(department)
      .where(eq(department.id, departmentId))
      .limit(1);
    if (!row) throw apiError(HttpStatus.NOT_FOUND, 'DEPARTMENT_NOT_FOUND');
    return row;
  }

  private async userByEmail(tx: Tx, email: string) {
    const user = await this.users.findByEmail(email, tx);
    if (!user) throw userNotFound();
    return user;
  }

  private membership(departmentId: string, userId: string) {
    return and(
      eq(departmentMember.departmentId, departmentId),
      eq(departmentMember.userId, userId),
    );
  }

  private async member(db: Db, departmentId: string, userId: string) {
    if (!isUuid(userId))
      throw apiError(HttpStatus.NOT_FOUND, 'MEMBER_NOT_FOUND');
    const [row] = await this.memberRows(db, departmentId, userId);
    if (!row) throw apiError(HttpStatus.NOT_FOUND, 'MEMBER_NOT_FOUND');
    return row;
  }

  private async memberRows(
    db: Db,
    departmentId: string,
    userId?: string,
  ): Promise<DepartmentMember[]> {
    const rows = await db
      .select({
        userId: departmentMember.userId,
        email: appUser.email,
        role: departmentMember.role,
        version: departmentMember.version,
      })
      .from(departmentMember)
      .innerJoin(appUser, eq(appUser.id, departmentMember.userId))
      .where(
        userId
          ? this.membership(departmentId, userId)
          : eq(departmentMember.departmentId, departmentId),
      )
      .orderBy(asc(appUser.email));
    return rows.map((r) => ({ ...r, role: r.role as ProjectRole }));
  }

  /** Until the audit log (VX-30): ids only, no emails. */
  private logMemberChange(
    principal: UserPrincipal,
    departmentId: string,
    userId: string,
    role: string,
  ): void {
    this.logger.log(
      `department ${departmentId}: user ${userId} → ${role} (by user ${principal.userId})`,
    );
  }
}
