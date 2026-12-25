// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { apiError } from '../http/api-error.js';
import {
  authorize,
  type ProjectScope,
  projectScope,
  type UserPrincipal,
} from '@vectora-os/authz';
import {
  type AllIssuesQuery,
  type AllIssuesResponse,
  type CreateIssueRequest,
  formatObjectKey,
  ISSUE_OFFSET_MAX,
  type IssueSort,
  type Issue,
  type IssueCounts,
  type IssueCountsQuery,
  type IssueCountsResponse,
  type IssueHistoryEntry,
  type IssueListQuery,
  type IssuePriority,
  type IssueProgressResponse,
  type IssueSearchInput,
  type IssueStatusType,
  isUuid,
  parseObjectKey,
  type UpdateIssueRequest,
} from '@vectora-os/contracts';
import {
  type Database,
  issue,
  issueSearchVector,
  issueStatus,
  issueStatusHistory,
  project,
} from '@vectora-os/db';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  or,
  type SQL,
  sql,
  type AnyColumn,
} from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { ObjectKeysService } from '../object-keys/object-keys.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { Executor } from '../database/executor.js';
import { ensureAllowed } from './access.js';
import {
  IssueStatusesService,
  type StatusRow,
  toStatusRef,
} from './statuses.service.js';

export { ensureAllowed };

type IssueRow = typeof issue.$inferSelect;

function toIssue(row: IssueRow, projectKey: string, status: StatusRow): Issue {
  return {
    id: row.id,
    key: formatObjectKey({ projectKey, kind: 'issue', number: row.number }),
    projectId: row.projectId,
    projectKey,
    number: row.number,
    title: row.title,
    description: row.description,
    status: toStatusRef(status),
    priority: row.priority as IssuePriority,
    assigneeId: row.assigneeId,
    createdBy: row.createdBy,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The text someone looks for as a Postgres query: every word, or a longer one that begins with it.
 * Quoted, so whatever is typed is words and never an operator; a word of punctuation matches nothing.
 */
function searchQuery(text: string): string {
  return text
    .replace(/[\0'\\]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `'${word}':*`)
    .join(' & ');
}

/** One condition per filter, `undefined` for one that lets everything through. */
function filtersOf(
  principal: UserPrincipal,
  query: Pick<
    AllIssuesQuery,
    'statusType' | 'priority' | 'assignee' | 'creator'
  > & { status?: readonly string[] },
) {
  const { status = [], statusType, priority, assignee, creator } = query;
  const person = (value: string) =>
    value === 'me' ? principal.userId : value.toLowerCase();
  const anyOf = (column: AnyColumn, values: readonly string[]) =>
    values.length > 0 ? inArray(column, [...values]) : undefined;
  return {
    status: anyOf(
      issue.statusId,
      status.map((id) => id.toLowerCase()),
    ),
    statusType: anyOf(issueStatus.type, statusType),
    priority: anyOf(issue.priority, priority),
    // Neither asked for: no condition.
    assignee: or(
      assignee.includes('none') ? isNull(issue.assigneeId) : undefined,
      anyOf(issue.assigneeId, assignee.filter((a) => a !== 'none').map(person)),
    ),
    creator: anyOf(issue.createdBy, creator.map(person)),
  } satisfies Record<string, SQL | undefined>;
}

/** The issues with these words in the title or description; all of them without words. */
const matches = (text: string | undefined): SQL | undefined => {
  if (text === undefined) return undefined;
  const words = sql`${issueSearchVector(issue)} @@ to_tsquery('simple', ${searchQuery(text)})`;
  // One word may be the issue's key (`VX-12`, any case) or its number.
  const key = /^(?:([a-z][a-z0-9]*)-)?(\d{1,9})$/i.exec(text);
  if (!key?.[2]) return words;
  const number = eq(issue.number, Number(key[2]));
  return or(
    words,
    key[1] ? and(eq(project.key, key[1].toUpperCase()), number) : number,
  );
};

/** Ranks for `ISSUE_SORTS`: urgent and backlog come first. */
const PRIORITY_RANK = sql`array_position(array['urgent','high','medium','low','none']::text[], ${issue.priority})`;
const STATUS_RANK = sql`array_position(array['backlog','unstarted','started','done','canceled']::text[], ${issueStatus.type})`;

function orderOf(sort: IssueSort): SQL[] {
  const reverse = sort.startsWith('-');
  const by = (expression: SQL | AnyColumn, natural: 'asc' | 'desc') =>
    (natural === 'asc') !== reverse ? asc(expression) : desc(expression);
  const field = sort.replace('-', '') as
    'created' | 'updated' | 'priority' | 'status' | 'title';
  const first = {
    created: by(issue.id, 'asc'),
    updated: by(issue.updatedAt, 'asc'),
    priority: by(PRIORITY_RANK, 'asc'),
    status: by(STATUS_RANK, 'asc'),
    title: by(sql`lower(${issue.title})`, 'asc'),
  }[field];
  return field === 'created' ? [first] : [first, desc(issue.id)];
}

/**
 * Issues module (VX-121): owns `issue` and `issue_status_history`; statuses are the project's own
 * (IssueStatusesService, VX-130). Issues are found by key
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
    @Inject(IssueStatusesService)
    private readonly statuses: IssueStatusesService,
  ) {}

  async create(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    input: CreateIssueRequest,
  ): Promise<Issue> {
    this.checkCanCreate(principal, projectId);
    const owner = await this.projects.find(projectId, tx);
    if (!owner) throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    if (
      input.assigneeId &&
      !(await this.projects.isMember(projectId, input.assigneeId, tx))
    ) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'ASSIGNEE_NOT_MEMBER');
    }
    const status = await this.statuses.resolve(tx, projectId, input.statusId);
    const number = await this.keys.allocate(tx, projectId, 'issue');
    const [row] = await tx
      .insert(issue)
      .values({
        projectId,
        number,
        title: input.title,
        description: input.description,
        statusId: status.id,
        priority: input.priority,
        assigneeId: input.assigneeId ?? null,
        createdBy: principal.userId,
      })
      .returning();
    if (!row) throw new Error('issue insert returned no row');
    await tx.insert(issueStatusHistory).values({
      issueId: row.id,
      toStatusId: status.id,
      toStatusName: status.name,
      toStatusType: status.type,
      changedBy: principal.userId,
    });
    // Ids only: titles and descriptions never go to logs.
    this.logger.log(
      `issue ${row.id} created in project ${projectId} by user ${principal.userId}`,
    );
    return toIssue(row, owner.key, status);
  }

  /** The issues of every project the caller can read, counted by status type; none, no entry. */
  async progress(
    principal: UserPrincipal,
  ): Promise<IssueProgressResponse['projects']> {
    const scope = projectScope(principal, 'issue.read');
    if (scope.kind === 'projects' && scope.projectIds.length === 0) return [];
    const rows = await this.db
      .select({
        projectId: issue.projectId,
        type: issueStatus.type,
        issues: count(),
      })
      .from(issue)
      .innerJoin(issueStatus, eq(issueStatus.id, issue.statusId))
      .where(
        scope.kind === 'all'
          ? undefined
          : inArray(issue.projectId, scope.projectIds),
      )
      .groupBy(issue.projectId, issueStatus.type);
    const byProject = new Map<string, IssueCounts>();
    for (const row of rows) {
      const counts = byProject.get(row.projectId) ?? {
        backlog: 0,
        unstarted: 0,
        started: 0,
        done: 0,
        canceled: 0,
      };
      counts[row.type as IssueStatusType] = row.issues;
      byProject.set(row.projectId, counts);
    }
    return [...byProject].map(([projectId, counts]) => ({ projectId, counts }));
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
    if (!owner) throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    const rows = await this.db
      .select({ row: issue, status: issueStatus })
      .from(issue)
      .innerJoin(issueStatus, eq(issueStatus.id, issue.statusId))
      .where(
        and(
          eq(issue.projectId, projectId),
          ...Object.values(filtersOf(principal, query)),
          query.before !== undefined
            ? lt(issue.number, query.before)
            : undefined,
        ),
      )
      .orderBy(desc(issue.number))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      issues: page.map(({ row, status }) => toIssue(row, owner.key, status)),
      nextBefore:
        rows.length > query.limit ? (page.at(-1)?.row.number ?? null) : null,
    };
  }

  /** How many issues each value of a filter would show, with the other filters as they are. */
  async counts(
    principal: UserPrincipal,
    projectId: string,
    query: IssueCountsQuery,
  ): Promise<IssueCountsResponse> {
    ensureAllowed(
      authorize(principal, { action: 'issue.read', projectId }),
      'Project',
    );
    const filters = filtersOf(principal, query);
    const by = <T extends string | null>(
      column: AnyColumn,
      own: (keyof typeof filters)[],
    ) =>
      this.db
        .select({ id: sql<T>`${column}`, count: count() })
        .from(issue)
        .innerJoin(issueStatus, eq(issueStatus.id, issue.statusId))
        .where(
          and(
            eq(issue.projectId, projectId),
            ...Object.entries(filters)
              .filter(([name]) => !own.includes(name as keyof typeof filters))
              .map(([, condition]) => condition),
          ),
        )
        .groupBy(sql`${column}`);
    const [status, priority, assignee, creator] = await Promise.all([
      by<string>(issue.statusId, ['status', 'statusType']),
      by<IssuePriority>(issue.priority, ['priority']),
      by<string | null>(issue.assigneeId, ['assignee']),
      by<string | null>(issue.createdBy, ['creator']),
    ]);
    return { status, priority, assignee, creator };
  }

  /**
   * The issues of every project the caller can read, newest first (VX-129). Ids are UUIDv7, so they
   * sort by creation and the last one of a page is where the next starts.
   */
  async listAll(
    principal: UserPrincipal,
    query: AllIssuesQuery,
  ): Promise<AllIssuesResponse> {
    const scope = projectScope(principal, 'issue.read');
    // A user's scope is always a list of projects; anything else shows nothing rather than all.
    const readable = scope.kind === 'projects' ? scope.projectIds : [];
    let projectIds = readable;
    if (query.department.length > 0) {
      const found = await Promise.all(
        query.department.map((ref) => this.projects.departmentId(ref)),
      );
      // By the caller's own roles, so a department they have none in says nothing about itself.
      projectIds = projectIds.filter((id) =>
        found.includes(principal.projectDepartments[id] ?? 'none'),
      );
    }
    if (query.project.length > 0) {
      const found = await Promise.all(
        query.project.map((ref) => this.projects.resolveId(ref)),
      );
      projectIds = projectIds.filter((id) => found.includes(id));
    }
    const people = await this.projects.peopleOf(readable);
    if (projectIds.length === 0)
      return { issues: [], nextBefore: null, nextOffset: null, people };

    const by = filtersOf(principal, query);
    const where = and(
      inArray(issue.projectId, projectIds),
      by.statusType,
      by.priority,
      by.assignee,
      by.creator,
      matches(query.text),
    );
    if (query.sort !== '-created') {
      const page = await this.ordered(where, query);
      return { ...page, nextBefore: null, people };
    }
    const page = await this.newest(
      and(
        where,
        query.before !== undefined
          ? lt(issue.id, query.before.toLowerCase())
          : undefined,
      ),
      query.limit,
    );
    return { ...page, nextOffset: null, people };
  }

  /**
   * For read ports (MCP, VX-127): the issues of the projects in `scope`, newest first. The scope is
   * the authorization: the caller got it from `projectScope()`.
   */
  async search(
    scope: ProjectScope,
    query: Omit<IssueSearchInput, 'project'>,
  ): Promise<{ issues: Issue[]; nextBefore: string | null }> {
    // A token may name projects that are no UUIDs (the `demo` fixture): none of them is here.
    const projectIds =
      scope.kind === 'all' ? null : scope.projectIds.filter((id) => isUuid(id));
    if (projectIds?.length === 0) return { issues: [], nextBefore: null };
    return this.newest(
      and(
        projectIds ? inArray(issue.projectId, projectIds) : undefined,
        matches(query.text),
        query.status.length > 0
          ? inArray(
              sql`lower(${issueStatus.name})`,
              query.status.map((name) => sql`lower(${name})`),
            )
          : undefined,
        query.statusType.length > 0
          ? inArray(issueStatus.type, query.statusType)
          : undefined,
        query.before !== undefined
          ? lt(issue.id, query.before.toLowerCase())
          : undefined,
      ),
      query.limit,
    );
  }

  /** For read ports (MCP): no authorization here, the caller authorizes the issue's project. */
  async lookup(ref: string): Promise<Issue | undefined> {
    const found = await this.find(ref);
    return found && toIssue(found.row, found.projectKey, found.status);
  }

  /** A page in another order than newest first, by offset. */
  private async ordered(
    where: SQL | undefined,
    query: Pick<AllIssuesQuery, 'sort' | 'limit' | 'offset'>,
  ): Promise<{ issues: Issue[]; nextOffset: number | null }> {
    const offset = query.offset ?? 0;
    const rows = await this.db
      .select({ row: issue, projectKey: project.key, status: issueStatus })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .innerJoin(issueStatus, eq(issueStatus.id, issue.statusId))
      .where(where)
      .orderBy(...orderOf(query.sort))
      .limit(query.limit + 1)
      .offset(offset);
    const page = rows.slice(0, query.limit);
    const next = offset + query.limit;
    return {
      issues: page.map(({ row, projectKey, status }) =>
        toIssue(row, projectKey, status),
      ),
      nextOffset:
        rows.length > query.limit && next <= ISSUE_OFFSET_MAX ? next : null,
    };
  }

  /** A page of issues across projects. Ids are UUIDv7: newest first is by id, descending. */
  private async newest(
    where: SQL | undefined,
    limit: number,
  ): Promise<{ issues: Issue[]; nextBefore: string | null }> {
    const rows = await this.db
      .select({ row: issue, projectKey: project.key, status: issueStatus })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .innerJoin(issueStatus, eq(issueStatus.id, issue.statusId))
      .where(where)
      .orderBy(desc(issue.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return {
      issues: page.map(({ row, projectKey, status }) =>
        toIssue(row, projectKey, status),
      ),
      nextBefore: rows.length > limit ? (page.at(-1)?.row.id ?? null) : null,
    };
  }

  async get(principal: UserPrincipal, ref: string): Promise<Issue> {
    const found = await this.readable(principal, ref);
    return toIssue(found.row, found.projectKey, found.status);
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
    const {
      row: before,
      projectKey,
      status: beforeStatus,
    } = await this.writable(principal, ref, tx);
    const projectId = before.projectId;
    if (
      input.assigneeId &&
      !(await this.projects.isMember(projectId, input.assigneeId, tx))
    ) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'ASSIGNEE_NOT_MEMBER');
    }
    const nextStatus =
      input.statusId === undefined
        ? undefined
        : await this.statuses.resolve(tx, projectId, input.statusId);
    const [row] = await tx
      .update(issue)
      .set({
        ...(input.title !== undefined && { title: input.title }),
        ...(input.description !== undefined && {
          description: input.description,
        }),
        ...(nextStatus && { statusId: nextStatus.id }),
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
      throw apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
        extra: { currentVersion: current?.version },
      });
    }
    // The version matched, so `before` is the state this change replaced.
    const status = nextStatus ?? beforeStatus;
    if (status.id !== beforeStatus.id) {
      await tx.insert(issueStatusHistory).values({
        issueId: row.id,
        fromStatusId: beforeStatus.id,
        fromStatusName: beforeStatus.name,
        fromStatusType: beforeStatus.type,
        toStatusId: status.id,
        toStatusName: status.name,
        toStatusType: status.type,
        changedBy: principal.userId,
      });
    }
    this.logger.log(`issue ${row.id} updated by user ${principal.userId}`);
    return toIssue(row, projectKey, status);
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
      fromStatus:
        r.fromStatusName === null
          ? null
          : {
              id: r.fromStatusId,
              name: r.fromStatusName,
              type: r.fromStatusType as IssueStatusType,
            },
      toStatus: {
        id: r.toStatusId,
        name: r.toStatusName,
        type: r.toStatusType as IssueStatusType,
      },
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
      throw apiError(HttpStatus.NOT_FOUND, 'ISSUE_NOT_FOUND');
    }
    return found;
  }

  /** The issue if the principal may change it; 404 and 403 otherwise. Also for relations. */
  async writable(principal: UserPrincipal, ref: string, db: Executor) {
    const found = await this.readable(principal, ref, db);
    ensureAllowed(
      authorize(principal, {
        action: 'issue.write',
        projectId: found.row.projectId,
      }),
      'Issue',
    );
    return found;
  }

  checkCanCreate(principal: UserPrincipal, projectId: string): void {
    ensureAllowed(
      authorize(principal, { action: 'issue.write', projectId }),
      'Project',
    );
  }

  /**
   * An issue by key (`VX-12`, any case), UUID or old key, with its project's key. No authorization:
   * callers authorize the issue they get.
   */
  private async find(
    ref: string,
    db: Executor = this.db,
  ): Promise<
    { row: IssueRow; projectKey: string; status: StatusRow } | undefined
  > {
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
      .select({ row: issue, projectKey: project.key, status: issueStatus })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .innerJoin(issueStatus, eq(issueStatus.id, issue.statusId))
      .where(where)
      .limit(1);
    return rows;
  }
}
