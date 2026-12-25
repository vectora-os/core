// SPDX-License-Identifier: AGPL-3.0-only
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  type AllIssuesResponse,
  IDEMPOTENCY_KEY_HEADER,
  ISSUE_PRIORITIES,
  ISSUE_RELATION_TYPES,
  ISSUE_STATUS_COLORS,
  ISSUE_STATUS_TYPES,
  type CreateIssueRelationRequest,
  type CreateIssueRequest,
  type CreateIssueStatusRequest,
  type Issue,
  type IssueCountsResponse,
  type IssueHistoryEntry,
  type IssueHistoryStatus,
  type IssuePriority,
  type IssueRelation,
  type IssueRelationType,
  type IssueStatus,
  type IssueStatusColor,
  type IssueStatusRef,
  type IssueStatusType,
  type UpdateIssueRequest,
  type UpdateIssueStatusRequest,
  type IssueSort,
} from '@vectora-os/contracts';
import { firstValueFrom } from 'rxjs';

const isString = (v: unknown): v is string => typeof v === 'string';
const isPositive = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0;
const isNullableString = (v: unknown): v is string | null =>
  v === null || isString(v);

const isStatusType = (v: unknown): v is IssueStatusType =>
  ISSUE_STATUS_TYPES.includes(v as IssueStatusType);
const isStatusColor = (v: unknown): v is IssueStatusColor =>
  ISSUE_STATUS_COLORS.includes(v as IssueStatusColor);

/** An issue's status from a response (VX-130): the project's status as the issue carries it. */
export function statusRef(value: unknown): IssueStatusRef {
  const s = value as Partial<IssueStatusRef> | null;
  if (
    !isString(s?.id) ||
    !isString(s.name) ||
    !isStatusType(s.type) ||
    !isStatusColor(s.color)
  ) {
    throw new Error('Unexpected status in the response');
  }
  return { id: s.id, name: s.name, type: s.type, color: s.color };
}

/** A status of a project's set. */
export function projectStatus(value: unknown): IssueStatus {
  const s = value as Partial<IssueStatus> | null;
  const ref = statusRef(s);
  if (
    !isString(s?.projectId) ||
    !(typeof s.position === 'number' && Number.isInteger(s.position)) ||
    typeof s.isDefault !== 'boolean' ||
    !isPositive(s.version)
  ) {
    throw new Error('Unexpected status in the response');
  }
  return {
    ...ref,
    projectId: s.projectId,
    position: s.position,
    isDefault: s.isDefault,
    version: s.version,
  };
}

/** A status in the history: its name and type at the change; no id once it is deleted. */
function historyStatus(value: unknown): IssueHistoryStatus {
  const s = value as Partial<IssueHistoryStatus> | null;
  if (!isNullableString(s?.id) || !isString(s.name) || !isStatusType(s.type)) {
    throw new Error('Unexpected history entry in the response');
  }
  return { id: s.id, name: s.name, type: s.type };
}
const isIssuePriority = (v: unknown): v is IssuePriority =>
  ISSUE_PRIORITIES.includes(v as IssuePriority);

/**
 * An issue from a response, with only the contract's fields. Types come from `packages/contracts`;
 * the zod schemas stay out of the browser bundle, so the shape is checked by hand.
 */
export function issue(value: unknown): Issue {
  const i = value as Partial<Issue> | null;
  if (
    !isString(i?.id) ||
    !isString(i.key) ||
    !isString(i.projectId) ||
    !isString(i.projectKey) ||
    !isPositive(i.number) ||
    !isString(i.title) ||
    !isString(i.description) ||
    !isIssuePriority(i.priority) ||
    !isNullableString(i.assigneeId) ||
    !isNullableString(i.createdBy) ||
    !isPositive(i.version) ||
    !isString(i.createdAt) ||
    !isString(i.updatedAt)
  ) {
    throw new Error('Unexpected issue in the response');
  }
  return {
    id: i.id,
    key: i.key,
    projectId: i.projectId,
    projectKey: i.projectKey,
    number: i.number,
    title: i.title,
    description: i.description,
    status: statusRef(i.status),
    priority: i.priority,
    assigneeId: i.assigneeId,
    createdBy: i.createdBy,
    version: i.version,
    createdAt: i.createdAt,
    updatedAt: i.updatedAt,
  };
}

export function historyEntry(value: unknown): IssueHistoryEntry {
  const e = value as Partial<IssueHistoryEntry> | null;
  if (!e || !isNullableString(e.changedBy) || !isString(e.changedAt)) {
    throw new Error('Unexpected history entry in the response');
  }
  return {
    fromStatus: e.fromStatus === null ? null : historyStatus(e.fromStatus),
    toStatus: historyStatus(e.toStatus),
    changedBy: e.changedBy,
    changedAt: e.changedAt,
  };
}

const isRelationType = (v: unknown): v is IssueRelationType =>
  ISSUE_RELATION_TYPES.includes(v as IssueRelationType);

export function relation(value: unknown): IssueRelation {
  const r = value as Partial<IssueRelation> | null;
  const other = r?.issue;
  if (
    !isString(r?.id) ||
    !isRelationType(r.type) ||
    !isString(other?.id) ||
    !isString(other.key) ||
    !isString(other.title) ||
    !isPositive(r.version) ||
    !isNullableString(r.createdBy) ||
    !isString(r.createdAt)
  ) {
    throw new Error('Unexpected relation in the response');
  }
  return {
    id: r.id,
    type: r.type,
    issue: {
      id: other.id,
      key: other.key,
      title: other.title,
      status: statusRef(other.status),
    },
    version: r.version,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
  };
}

/** One page of a project's issues, newest first; `nextBefore` continues it, `null` on the last page. */
export interface IssuePage {
  readonly issues: Issue[];
  readonly nextBefore: number | null;
}

export interface IssueListOptions {
  /** Status ids of the project; an issue in any of them matches. */
  readonly statuses?: readonly string[];
  /** The rest as in `AllIssuesFilters`; an issue matches all the filters. */
  readonly priority?: readonly string[];
  readonly assignee?: readonly string[];
  readonly creator?: readonly string[];
  readonly before?: number;
  /** Page size; the server's default when absent. */
  readonly limit?: number;
}

/** Filters of the issues of all projects; an empty one lets everything through. */
export interface AllIssuesFilters {
  /** Project keys. */
  readonly project: readonly string[];
  /** Department keys. */
  readonly department: readonly string[];
  readonly statusType: readonly string[];
  readonly priority: readonly string[];
  /** User ids, `me` or `none`. */
  readonly assignee: readonly string[];
  /** User ids or `me`. */
  readonly creator: readonly string[];
}

/** Which page of `GET /api/issues`, in what order, with what words. */
export interface AllIssuesPage {
  readonly text?: string;
  readonly sort?: IssueSort;
  /** Newest first. */
  readonly before?: string;
  /** Any other order. */
  readonly offset?: number;
}

/** Issues REST API (VX-121, VX-122, VX-130), sessions only; CSRF comes from `withXsrfConfiguration`. */
@Injectable({ providedIn: 'root' })
export class IssuesApi {
  private readonly http = inject(HttpClient);

  async list(
    projectId: string,
    options: IssueListOptions = {},
  ): Promise<IssuePage> {
    let params = this.filterParams(options);
    if (options.limit !== undefined) {
      params = params.set('limit', options.limit);
    }
    if (options.before !== undefined) {
      params = params.set('before', options.before);
    }
    const body = (await firstValueFrom(
      this.http.get(this.projectIssues(projectId), { params }),
    )) as { issues?: unknown; nextBefore?: unknown } | null;
    if (
      !Array.isArray(body?.issues) ||
      !(body.nextBefore === null || isPositive(body.nextBefore))
    ) {
      throw new Error('Unexpected issues response');
    }
    return { issues: body.issues.map(issue), nextBefore: body.nextBefore };
  }

  private filterParams(filters: IssueListOptions): HttpParams {
    const { statuses, priority, assignee, creator } = filters;
    let params = new HttpParams();
    for (const [name, values] of Object.entries({
      status: statuses,
      priority,
      assignee,
      creator,
    })) {
      if (values?.length) params = params.set(name, values.join(','));
    }
    return params;
  }

  /** How many issues each value of a filter would show, with the other filters as they are. */
  async counts(
    projectId: string,
    filters: IssueListOptions = {},
  ): Promise<IssueCountsResponse> {
    const body = (await firstValueFrom(
      this.http.get(
        `/api/projects/${encodeURIComponent(projectId)}/issue-counts`,
        { params: this.filterParams(filters) },
      ),
    )) as Partial<Record<keyof IssueCountsResponse, unknown>> | null;
    const read = (values: unknown) => {
      if (!Array.isArray(values)) throw new Error('Unexpected issue counts');
      return values.map((value: unknown) => {
        const v = value as { id?: unknown; count?: unknown } | null;
        if (!isNullableString(v?.id) || !isPositive(v?.count)) {
          throw new Error('Unexpected issue counts');
        }
        return { id: v?.id ?? null, count: v?.count as number };
      });
    };
    return {
      status: read(body?.status),
      priority: read(body?.priority),
      assignee: read(body?.assignee),
      creator: read(body?.creator),
    } as IssueCountsResponse;
  }

  /** The issues of every project the user has a role in, newest first (VX-129). */
  async listAll(
    filters: Partial<AllIssuesFilters>,
    page: AllIssuesPage = {},
  ): Promise<AllIssuesResponse> {
    const { text, sort, before, offset } = page;
    let params = new HttpParams();
    for (const [name, values] of Object.entries(filters)) {
      if (values.length > 0) params = params.set(name, values.join(','));
    }
    if (text) params = params.set('text', text);
    if (sort && sort !== '-created') params = params.set('sort', sort);
    if (offset !== undefined) params = params.set('offset', offset);
    if (before !== undefined) params = params.set('before', before);
    const body = (await firstValueFrom(
      this.http.get('/api/issues', { params }),
    )) as Partial<Record<keyof AllIssuesResponse, unknown>> | null;
    if (
      !Array.isArray(body?.issues) ||
      !isNullableString(body.nextBefore) ||
      !(body.nextOffset === null || isPositive(body.nextOffset)) ||
      !Array.isArray(body.people)
    ) {
      throw new Error('Unexpected issues response');
    }
    return {
      issues: body.issues.map(issue),
      nextBefore: body.nextBefore,
      nextOffset: body.nextOffset,
      people: body.people.map((value: unknown) => {
        const p = value as { userId?: unknown; email?: unknown } | null;
        if (!isString(p?.userId) || !isString(p.email)) {
          throw new Error('Unexpected issues response');
        }
        return { userId: p.userId, email: p.email };
      }),
    };
  }

  /** The project's statuses, in its order (VX-130). */
  async statuses(projectId: string): Promise<IssueStatus[]> {
    const body = (await firstValueFrom(
      this.http.get(this.projectStatuses(projectId)),
    )) as { statuses?: unknown } | null;
    if (!Array.isArray(body?.statuses)) {
      throw new Error('Unexpected statuses response');
    }
    return body.statuses.map(projectStatus);
  }

  /** Adds a status to the project (maintainer and above); without `position` it goes last. */
  async createStatus(
    projectId: string,
    request: CreateIssueStatusRequest,
    idempotencyKey: string,
  ): Promise<IssueStatus> {
    const body = await firstValueFrom(
      this.http.post(this.projectStatuses(projectId), request, {
        headers: new HttpHeaders({ [IDEMPOTENCY_KEY_HEADER]: idempotencyKey }),
      }),
    );
    return projectStatus((body as { status?: unknown } | null)?.status);
  }

  /** Renames, retypes, recolours, moves or makes default one status, at the version on screen. */
  async updateStatus(
    projectId: string,
    statusId: string,
    request: UpdateIssueStatusRequest,
    idempotencyKey: string,
  ): Promise<IssueStatus> {
    const body = await firstValueFrom(
      this.http.patch(
        `${this.projectStatuses(projectId)}/${encodeURIComponent(statusId)}`,
        request,
        {
          headers: new HttpHeaders({
            [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
          }),
        },
      ),
    );
    return projectStatus((body as { status?: unknown } | null)?.status);
  }

  /** Deletes a status; its issues, if any, move to `moveTo`. */
  async deleteStatus(
    projectId: string,
    statusId: string,
    expectedVersion: number,
    moveTo: string | undefined,
    idempotencyKey: string,
  ): Promise<void> {
    let params = new HttpParams().set('expectedVersion', expectedVersion);
    if (moveTo) params = params.set('moveTo', moveTo);
    await firstValueFrom(
      this.http.delete(
        `${this.projectStatuses(projectId)}/${encodeURIComponent(statusId)}`,
        {
          params,
          headers: new HttpHeaders({
            [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
          }),
        },
      ),
    );
  }

  async create(
    projectId: string,
    request: CreateIssueRequest,
    idempotencyKey: string,
  ): Promise<Issue> {
    const body = await firstValueFrom(
      this.http.post(this.projectIssues(projectId), request, {
        headers: new HttpHeaders({ [IDEMPOTENCY_KEY_HEADER]: idempotencyKey }),
      }),
    );
    return issue((body as { issue?: unknown } | null)?.issue);
  }

  /** By key in any case, UUID or an old key; the answer carries the current key. */
  async get(issueRef: string): Promise<Issue> {
    const body = await firstValueFrom(this.http.get(this.issue(issueRef)));
    return issue((body as { issue?: unknown } | null)?.issue);
  }

  async update(
    issueRef: string,
    request: UpdateIssueRequest,
    idempotencyKey: string,
  ): Promise<Issue> {
    const body = await firstValueFrom(
      this.http.patch(this.issue(issueRef), request, {
        headers: new HttpHeaders({ [IDEMPOTENCY_KEY_HEADER]: idempotencyKey }),
      }),
    );
    return issue((body as { issue?: unknown } | null)?.issue);
  }

  /** Every status the issue entered, oldest first. */
  async history(issueRef: string): Promise<IssueHistoryEntry[]> {
    const body = (await firstValueFrom(
      this.http.get(`${this.issue(issueRef)}/history`),
    )) as { history?: unknown } | null;
    if (!Array.isArray(body?.history)) {
      throw new Error('Unexpected history response');
    }
    return body.history.map(historyEntry);
  }

  /** The issue's relations from its side, by type. */
  async relations(issueRef: string): Promise<IssueRelation[]> {
    const body = (await firstValueFrom(
      this.http.get(`${this.issue(issueRef)}/relations`),
    )) as { relations?: unknown } | null;
    if (!Array.isArray(body?.relations)) {
      throw new Error('Unexpected relations response');
    }
    return body.relations.map(relation);
  }

  async addRelation(
    issueRef: string,
    request: CreateIssueRelationRequest,
    idempotencyKey: string,
  ): Promise<IssueRelation> {
    const body = await firstValueFrom(
      this.http.post(`${this.issue(issueRef)}/relations`, request, {
        headers: new HttpHeaders({ [IDEMPOTENCY_KEY_HEADER]: idempotencyKey }),
      }),
    );
    return relation((body as { relation?: unknown } | null)?.relation);
  }

  async removeRelation(
    issueRef: string,
    relationId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ): Promise<void> {
    await firstValueFrom(
      this.http.delete(
        `${this.issue(issueRef)}/relations/${encodeURIComponent(relationId)}`,
        {
          params: new HttpParams().set('expectedVersion', expectedVersion),
          headers: new HttpHeaders({
            [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
          }),
        },
      ),
    );
  }

  private issue(issueRef: string): string {
    return `/api/issues/${encodeURIComponent(issueRef)}`;
  }

  private projectStatuses(projectId: string): string {
    return `/api/projects/${encodeURIComponent(projectId)}/issue-statuses`;
  }

  private projectIssues(projectId: string): string {
    return `/api/projects/${encodeURIComponent(projectId)}/issues`;
  }
}
