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
  authorize,
  denialStatus,
  type UserPrincipal,
} from '@vectora-os/authz';
import {
  type CreateIssueRequest,
  formatObjectKey,
  type Issue,
  type IssueHistoryEntry,
  type IssueListQuery,
  type IssuePriority,
  type IssueStatus,
  isUuid,
  parseObjectKey,
  type UpdateIssueRequest,
} from '@vectora-os/contracts';
import {
  type Database,
  issue,
  issueStatusHistory,
  project,
} from '@vectora-os/db';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { ObjectKeysService } from '../object-keys/object-keys.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { Executor } from '../database/executor.js';

type IssueRow = typeof issue.$inferSelect;

/** One place that turns a denial into the HTTP answer: 404 hides issues the caller cannot see. */
export function ensureAllowed(decision: AuthorizeDecision, what: string): void {
  if (decision.allowed) return;
  switch (denialStatus(decision.reason)) {
    case 'not_found':
      throw new NotFoundException(`${what} not found`);
    case 'forbidden':
      throw new ForbiddenException('Not allowed');
    case 'invalid':
      throw new InternalServerErrorException();
  }
}

function toIssue(row: IssueRow, projectKey: string): Issue {
  return {
    id: row.id,
    key: formatObjectKey({ projectKey, kind: 'issue', number: row.number }),
    projectId: row.projectId,
    projectKey,
    number: row.number,
    title: row.title,
    description: row.description,
    status: row.status as IssueStatus,
    priority: row.priority as IssuePriority,
    assigneeId: row.assigneeId,
    createdBy: row.createdBy,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Issues module (VX-121): owns `issue` and `issue_status_history`. Issues are found by key
 * (`VX-12`, any case), by UUID or by an old key; every operation is authorized on the issue's
 * project with `authorize()` (`issue.read`, `issue.write`), and a forbidden issue answers like a
 * missing one. Numbers come from ObjectKeysService inside the creating transaction.
 */
@Injectable()
export class IssuesService {
  private readonly logger = new Logger('Issues');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(ObjectKeysService) private readonly keys: ObjectKeysService,
  ) {}

  async create(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    input: CreateIssueRequest,
  ): Promise<Issue> {
    ensureAllowed(
      authorize(principal, { action: 'issue.write', projectId }),
      'Project',
    );
    const owner = await this.projects.find(projectId, tx);
    if (!owner) throw new NotFoundException('Project not found');
    const number = await this.keys.allocate(tx, projectId, 'issue');
    const [row] = await tx
      .insert(issue)
      .values({
        projectId,
        number,
        title: input.title,
        description: input.description,
        status: input.status,
        priority: input.priority,
        createdBy: principal.userId,
      })
      .returning();
    if (!row) throw new Error('issue insert returned no row');
    await tx.insert(issueStatusHistory).values({
      issueId: row.id,
      fromStatus: null,
      toStatus: row.status,
      changedBy: principal.userId,
    });
    // Ids only: titles and descriptions never go to logs.
    this.logger.log(
      `issue ${row.id} created in project ${projectId} by user ${principal.userId}`,
    );
    return toIssue(row, owner.key);
  }

  /** Newest first; `nextBefore` continues below the last number of this page. */
  async list(
    principal: UserPrincipal,
    projectId: string,
    query: IssueListQuery,
  ): Promise<{ issues: Issue[]; nextBefore: number | null }> {
    ensureAllowed(
      authorize(principal, { action: 'issue.read', projectId }),
      'Project',
    );
    const owner = await this.projects.find(projectId);
    if (!owner) throw new NotFoundException('Project not found');
    const rows = await this.db
      .select()
      .from(issue)
      .where(
        and(
          eq(issue.projectId, projectId),
          query.status.length > 0
            ? inArray(issue.status, query.status)
            : undefined,
          query.before !== undefined
            ? lt(issue.number, query.before)
            : undefined,
        ),
      )
      .orderBy(desc(issue.number))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      issues: page.map((row) => toIssue(row, owner.key)),
      nextBefore:
        rows.length > query.limit ? (page.at(-1)?.number ?? null) : null,
    };
  }

  async get(principal: UserPrincipal, ref: string): Promise<Issue> {
    const found = await this.readable(principal, ref);
    return toIssue(found.row, found.projectKey);
  }

  /** The issue's id for a key, UUID or old key, or `undefined`; no authorization (idempotency scope). */
  async idOf(ref: string): Promise<string | undefined> {
    return (await this.find(ref))?.row.id;
  }

  /**
   * Changes the given fields if the issue is still at `expectedVersion`; a new status is recorded
   * in the history in the same transaction. An assignee must be a person in the issue's project.
   */
  async update(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    input: UpdateIssueRequest,
  ): Promise<Issue> {
    const { row: before, projectKey } = await this.readable(principal, ref, tx);
    const projectId = before.projectId;
    ensureAllowed(
      authorize(principal, { action: 'issue.write', projectId }),
      'Issue',
    );
    if (
      input.assigneeId &&
      !(await this.projects.isMember(projectId, input.assigneeId, tx))
    ) {
      throw new UnprocessableEntityException({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        error: 'Unprocessable Entity',
        code: 'ASSIGNEE_NOT_MEMBER',
        message: 'The assignee must be a member of the project',
      });
    }
    const [row] = await tx
      .update(issue)
      .set({
        ...(input.title !== undefined && { title: input.title }),
        ...(input.description !== undefined && {
          description: input.description,
        }),
        ...(input.status !== undefined && { status: input.status }),
        ...(input.priority !== undefined && { priority: input.priority }),
        ...(input.assigneeId !== undefined && { assigneeId: input.assigneeId }),
        version: sql`${issue.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(eq(issue.id, before.id), eq(issue.version, input.expectedVersion)),
      )
      .returning();
    if (!row) {
      const [current] = await tx
        .select({ version: issue.version })
        .from(issue)
        .where(eq(issue.id, before.id));
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        code: 'VERSION_CONFLICT',
        message: 'The issue changed meanwhile',
        currentVersion: current?.version,
      });
    }
    // The version matched, so `before` is the state this change replaced.
    if (row.status !== before.status) {
      await tx.insert(issueStatusHistory).values({
        issueId: row.id,
        fromStatus: before.status,
        toStatus: row.status,
        changedBy: principal.userId,
      });
    }
    this.logger.log(`issue ${row.id} updated by user ${principal.userId}`);
    return toIssue(row, projectKey);
  }

  /** The statuses the issue went through, oldest first. */
  async history(
    principal: UserPrincipal,
    ref: string,
  ): Promise<IssueHistoryEntry[]> {
    const { row } = await this.readable(principal, ref);
    const rows = await this.db
      .select()
      .from(issueStatusHistory)
      .where(eq(issueStatusHistory.issueId, row.id))
      .orderBy(asc(issueStatusHistory.changedAt), asc(issueStatusHistory.id));
    return rows.map((r) => ({
      fromStatus: r.fromStatus as IssueStatus | null,
      toStatus: r.toStatus as IssueStatus,
      changedBy: r.changedBy,
      changedAt: r.changedAt.toISOString(),
    }));
  }

  /**
   * The issue if the principal may read it; missing and forbidden both answer 404. Also for the
   * module's relations; pass the open transaction as `db` (see Executor).
   */
  async readable(
    principal: UserPrincipal,
    ref: string,
    db: Executor = this.db,
  ) {
    const found = await this.find(ref, db);
    if (
      !found ||
      !authorize(principal, {
        action: 'issue.read',
        projectId: found.row.projectId,
      }).allowed
    ) {
      throw new NotFoundException('Issue not found');
    }
    return found;
  }

  /**
   * An issue by key (`VX-12`, any case), UUID or old key, with its project's key. No authorization:
   * callers authorize the issue they get.
   */
  private async find(
    ref: string,
    db: Executor = this.db,
  ): Promise<{ row: IssueRow; projectKey: string } | undefined> {
    const key = parseObjectKey(ref);
    if (key?.kind === 'issue') {
      const [hit] = await this.select(
        and(eq(project.key, key.projectKey), eq(issue.number, key.number)),
        db,
      );
      if (hit) return hit;
      // Not current: maybe the key the issue had before it moved (VX-ADR-34).
      const target = await this.keys.resolveAlias(ref, 'issue', db);
      return target
        ? (await this.select(eq(issue.id, target), db))[0]
        : undefined;
    }
    if (isUuid(ref)) {
      return (await this.select(eq(issue.id, ref.toLowerCase()), db))[0];
    }
    return undefined;
  }

  private async select(
    where: ReturnType<typeof eq> | undefined,
    db: Executor = this.db,
  ) {
    const rows = await db
      .select({ row: issue, projectKey: project.key })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(where)
      .limit(1);
    return rows;
  }
}
