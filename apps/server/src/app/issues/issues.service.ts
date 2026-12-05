// SPDX-License-Identifier: AGPL-3.0-only
import {
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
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
  type IssueListQuery,
  type IssuePriority,
  type IssueStatus,
  isUuid,
  parseObjectKey,
} from '@vectora-os/contracts';
import {
  type Database,
  issue,
  issueStatusHistory,
  project,
} from '@vectora-os/db';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { ObjectKeysService } from '../object-keys/object-keys.service.js';
import { ProjectsService } from '../projects/projects.service.js';

type IssueRow = typeof issue.$inferSelect;

/** One place that turns a denial into the HTTP answer: 404 hides issues the caller cannot see. */
function ensureAllowed(decision: AuthorizeDecision, what: string): void {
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
    const owner = await this.projects.find(projectId);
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
    const found = await this.find(ref);
    // Missing and forbidden look the same to the caller.
    if (
      !found ||
      !authorize(principal, {
        action: 'issue.read',
        projectId: found.row.projectId,
      }).allowed
    ) {
      throw new NotFoundException('Issue not found');
    }
    return toIssue(found.row, found.projectKey);
  }

  /**
   * An issue by key (`VX-12`, any case), UUID or old key, with its project's key. No authorization:
   * callers authorize the issue they get.
   */
  private async find(
    ref: string,
  ): Promise<{ row: IssueRow; projectKey: string } | undefined> {
    const key = parseObjectKey(ref);
    if (key?.kind === 'issue') {
      const [hit] = await this.select(
        and(eq(project.key, key.projectKey), eq(issue.number, key.number)),
      );
      if (hit) return hit;
      // Not current: maybe the key the issue had before it moved (VX-ADR-34).
      const target = await this.keys.resolveAlias(ref, 'issue');
      return target ? (await this.select(eq(issue.id, target)))[0] : undefined;
    }
    if (isUuid(ref)) {
      return (await this.select(eq(issue.id, ref.toLowerCase())))[0];
    }
    return undefined;
  }

  private async select(where: ReturnType<typeof eq> | undefined) {
    const rows = await this.db
      .select({ row: issue, projectKey: project.key })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(where)
      .limit(1);
    return rows;
  }
}
