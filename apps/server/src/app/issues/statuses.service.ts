// SPDX-License-Identifier: AGPL-3.0-only
import {
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { authorize, type UserPrincipal } from '@vectora-os/authz';
import {
  type CreateIssueStatusRequest,
  DEFAULT_ISSUE_STATUSES,
  type DeleteIssueStatusQuery,
  ISSUE_DEFAULT_STATUS_TYPES,
  ISSUE_STATUSES_MAX,
  type IssueStatus,
  type IssueStatusColor,
  type IssueStatusRef,
  type IssueStatusType,
  isUuid,
  type UpdateIssueStatusRequest,
} from '@vectora-os/contracts';
import {
  type Database,
  issue,
  issueStatus,
  issueStatusHistory,
} from '@vectora-os/db';
import { and, asc, count, eq, gt, gte, lt, lte, sql } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Executor } from '../database/executor.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { ensureAllowed } from './access.js';

export type StatusRow = typeof issueStatus.$inferSelect;

export function toStatus(row: StatusRow): IssueStatus {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    type: row.type as IssueStatusType,
    color: row.color as IssueStatusColor,
    position: row.position,
    isDefault: row.isDefault,
    version: row.version,
  };
}

export function toStatusRef(row: StatusRow): IssueStatusRef {
  return {
    id: row.id,
    name: row.name,
    type: row.type as IssueStatusType,
    color: row.color as IssueStatusColor,
  };
}

const canBeDefault = (type: string) =>
  (ISSUE_DEFAULT_STATUS_TYPES as readonly string[]).includes(type);

function unprocessable(
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): never {
  throw new UnprocessableEntityException({
    statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
    error: 'Unprocessable Entity',
    code,
    message,
    ...extra,
  });
}

function conflict(
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): never {
  throw new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    code,
    message,
    ...extra,
  });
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
 * A project's own issue statuses (VX-ADR-37, VX-130): the Issues module owns `issue_status`.
 * Reading needs `issue.read`, changing the set `issue_status.manage` (maintainer and above). Every
 * change locks the project's set, so the invariants hold under concurrency: positions run 0..n-1,
 * one default status of type backlog or unstarted, at least one status of type `done`.
 */
@Injectable()
export class IssueStatusesService implements OnModuleInit {
  private readonly logger = new Logger('IssueStatuses');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  onModuleInit(): void {
    this.projects.onProjectCreated((tx, projectId) =>
      this.seedDefaults(tx, projectId),
    );
  }

  /** The default set for a new project, in the creating transaction. */
  async seedDefaults(tx: Tx, projectId: string): Promise<void> {
    await tx.insert(issueStatus).values(
      DEFAULT_ISSUE_STATUSES.map((s, position) => ({
        projectId,
        name: s.name,
        type: s.type,
        color: s.color,
        position,
        isDefault: position === 0,
      })),
    );
  }

  /** The project's statuses in order. */
  async list(
    principal: UserPrincipal,
    projectId: string,
  ): Promise<IssueStatus[]> {
    ensureAllowed(
      authorize(principal, { action: 'issue.read', projectId }),
      'Project',
    );
    const rows = await this.rowsOf(this.db, projectId);
    if (rows.length === 0) throw new NotFoundException('Project not found');
    return rows.map(toStatus);
  }

  /**
   * For issues: the status `statusId` of the project, or the project's default without one. A
   * status of another project, or none, is refused with 422. Inside a transaction the status is
   * held (`KEY SHARE`) so it cannot be deleted before the issue points to it.
   */
  async resolve(
    db: Executor,
    projectId: string,
    statusId: string | undefined,
  ): Promise<StatusRow> {
    const where =
      statusId === undefined
        ? and(
            eq(issueStatus.projectId, projectId),
            eq(issueStatus.isDefault, true),
          )
        : isUuid(statusId)
          ? and(
              eq(issueStatus.projectId, projectId),
              eq(issueStatus.id, statusId.toLowerCase()),
            )
          : undefined;
    const [row] = where
      ? await db
          .select()
          .from(issueStatus)
          .where(where)
          .limit(1)
          .for('key share')
      : [];
    if (!row) {
      unprocessable(
        'STATUS_NOT_IN_PROJECT',
        'The status must be one of the project’s statuses',
      );
    }
    return row;
  }

  async create(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    input: CreateIssueStatusRequest,
  ): Promise<IssueStatus> {
    const rows = await this.lockSet(tx, principal, projectId);
    if (rows.length >= ISSUE_STATUSES_MAX) {
      unprocessable(
        'TOO_MANY_STATUSES',
        `A project has at most ${ISSUE_STATUSES_MAX} statuses`,
      );
    }
    const position = Math.min(input.position ?? rows.length, rows.length);
    await tx
      .update(issueStatus)
      .set({ position: sql`${issueStatus.position} + 1` })
      .where(
        and(
          eq(issueStatus.projectId, projectId),
          gte(issueStatus.position, position),
        ),
      );
    const row = await this.saving(() =>
      tx
        .insert(issueStatus)
        .values({
          projectId,
          name: input.name,
          type: input.type,
          color: input.color,
          position,
        })
        .returning(),
    );
    this.logger.log(
      `issue status ${row.id} created in project ${projectId} by user ${principal.userId}`,
    );
    return toStatus(row);
  }

  async update(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    statusId: string,
    input: UpdateIssueStatusRequest,
  ): Promise<IssueStatus> {
    const rows = await this.lockSet(tx, principal, projectId);
    const current = this.pick(rows, statusId, input.expectedVersion);
    const type = input.type ?? current.type;
    const willBeDefault = current.isDefault || input.isDefault === true;
    if (willBeDefault && !canBeDefault(type)) {
      unprocessable(
        'DEFAULT_STATUS_TYPE',
        'The default status must be of type backlog or unstarted',
      );
    }
    if (current.type === 'done' && type !== 'done') {
      this.keepADone(rows, current.id);
    }
    if (input.position !== undefined) {
      const to = Math.min(input.position, rows.length - 1);
      const from = current.position;
      if (to < from) {
        await tx
          .update(issueStatus)
          .set({ position: sql`${issueStatus.position} + 1` })
          .where(
            and(
              eq(issueStatus.projectId, projectId),
              gte(issueStatus.position, to),
              lt(issueStatus.position, from),
            ),
          );
      } else if (to > from) {
        await tx
          .update(issueStatus)
          .set({ position: sql`${issueStatus.position} - 1` })
          .where(
            and(
              eq(issueStatus.projectId, projectId),
              gt(issueStatus.position, from),
              lte(issueStatus.position, to),
            ),
          );
      }
    }
    if (input.isDefault && !current.isDefault) {
      await tx
        .update(issueStatus)
        .set({ isDefault: false })
        .where(
          and(
            eq(issueStatus.projectId, projectId),
            eq(issueStatus.isDefault, true),
          ),
        );
    }
    const row = await this.saving(() =>
      tx
        .update(issueStatus)
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.type !== undefined && { type: input.type }),
          ...(input.color !== undefined && { color: input.color }),
          ...(input.position !== undefined && {
            position: Math.min(input.position, rows.length - 1),
          }),
          ...(input.isDefault && { isDefault: true }),
          version: sql`${issueStatus.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(issueStatus.id, current.id))
        .returning(),
    );
    this.logger.log(
      `issue status ${row.id} updated by user ${principal.userId}`,
    );
    return toStatus(row);
  }

  /**
   * Deletes a status; its issues move to `moveTo` first, each with a new version and a history
   * entry. The history keeps the deleted status's name and type; its id there becomes `null`.
   */
  async remove(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    statusId: string,
    query: DeleteIssueStatusQuery,
  ): Promise<void> {
    const rows = await this.lockSet(tx, principal, projectId);
    const current = this.pick(rows, statusId, query.expectedVersion);
    if (current.isDefault) {
      unprocessable(
        'DEFAULT_STATUS',
        'The default status cannot be deleted; make another status the default first',
      );
    }
    if (current.type === 'done') this.keepADone(rows, current.id);
    const [used] = await tx
      .select({ n: count() })
      .from(issue)
      .where(eq(issue.statusId, current.id));
    const issues = used?.n ?? 0;
    if (issues > 0) {
      const target = rows.find(
        (r) => r.id === query.moveTo?.toLowerCase() && r.id !== current.id,
      );
      if (!target) {
        unprocessable(
          query.moveTo === undefined ? 'STATUS_IN_USE' : 'MOVE_TO_INVALID',
          query.moveTo === undefined
            ? 'Issues have this status: choose another status to move them to'
            : 'Issues can move only to another status of the project',
          { issues },
        );
      }
      const moved = await tx
        .update(issue)
        .set({
          statusId: target.id,
          version: sql`${issue.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(issue.statusId, current.id))
        .returning({ id: issue.id });
      await tx.insert(issueStatusHistory).values(
        moved.map((m) => ({
          issueId: m.id,
          fromStatusId: current.id,
          fromStatusName: current.name,
          fromStatusType: current.type,
          toStatusId: target.id,
          toStatusName: target.name,
          toStatusType: target.type,
          changedBy: principal.userId,
        })),
      );
    }
    await tx.delete(issueStatus).where(eq(issueStatus.id, current.id));
    await tx
      .update(issueStatus)
      .set({ position: sql`${issueStatus.position} - 1` })
      .where(
        and(
          eq(issueStatus.projectId, projectId),
          gt(issueStatus.position, current.position),
        ),
      );
    this.logger.log(
      `issue status ${current.id} deleted by user ${principal.userId}, ${issues} issues moved`,
    );
  }

  /**
   * Authorizes a change of the set and locks it until the transaction ends. `NO KEY UPDATE` lets
   * issues keep pointing to statuses meanwhile; deleting a status still waits for them.
   */
  private async lockSet(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
  ): Promise<StatusRow[]> {
    ensureAllowed(
      authorize(principal, { action: 'issue_status.manage', projectId }),
      'Project',
    );
    const rows = await tx
      .select()
      .from(issueStatus)
      .where(eq(issueStatus.projectId, projectId))
      .orderBy(asc(issueStatus.position), asc(issueStatus.id))
      .for('no key update');
    if (rows.length === 0) throw new NotFoundException('Project not found');
    return rows;
  }

  /** The status of the locked set at the version the client saw. */
  private pick(
    rows: StatusRow[],
    statusId: string,
    expectedVersion: number,
  ): StatusRow {
    const current = isUuid(statusId)
      ? rows.find((r) => r.id === statusId.toLowerCase())
      : undefined;
    if (!current) throw new NotFoundException('Status not found');
    if (current.version !== expectedVersion) {
      conflict('VERSION_CONFLICT', 'The status changed meanwhile', {
        currentVersion: current.version,
      });
    }
    return current;
  }

  private keepADone(rows: StatusRow[], leaving: string): void {
    if (!rows.some((r) => r.type === 'done' && r.id !== leaving)) {
      unprocessable(
        'LAST_DONE_STATUS',
        'A project needs at least one status of type done',
      );
    }
  }

  /** Runs an insert or update of one status; a name taken in the project answers 409. */
  private async saving(write: () => Promise<StatusRow[]>): Promise<StatusRow> {
    let row: StatusRow | undefined;
    try {
      [row] = await write();
    } catch (error) {
      if (isUniqueViolation(error, 'issue_status_project_id_name_key')) {
        conflict(
          'STATUS_NAME_TAKEN',
          'The project already has a status with this name',
        );
      }
      throw error;
    }
    if (!row) throw new Error('issue status write returned no row');
    return row;
  }

  private rowsOf(db: Executor, projectId: string): Promise<StatusRow[]> {
    return db
      .select()
      .from(issueStatus)
      .where(eq(issueStatus.projectId, projectId))
      .orderBy(asc(issueStatus.position), asc(issueStatus.id));
  }
}
