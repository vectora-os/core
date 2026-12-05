// SPDX-License-Identifier: AGPL-3.0-only
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  IDEMPOTENCY_KEY_HEADER,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  type CreateIssueRequest,
  type Issue,
  type IssueHistoryEntry,
  type IssuePriority,
  type IssueStatus,
  type UpdateIssueRequest,
} from '@vectora-os/contracts';
import { firstValueFrom } from 'rxjs';

const isString = (v: unknown): v is string => typeof v === 'string';
const isPositive = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0;
const isNullableString = (v: unknown): v is string | null =>
  v === null || isString(v);

export const isIssueStatus = (v: unknown): v is IssueStatus =>
  ISSUE_STATUSES.includes(v as IssueStatus);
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
    !isIssueStatus(i.status) ||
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
    status: i.status,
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
  if (
    !(e?.fromStatus === null || isIssueStatus(e?.fromStatus)) ||
    !isIssueStatus(e.toStatus) ||
    !isNullableString(e.changedBy) ||
    !isString(e.changedAt)
  ) {
    throw new Error('Unexpected history entry in the response');
  }
  return {
    fromStatus: e.fromStatus,
    toStatus: e.toStatus,
    changedBy: e.changedBy,
    changedAt: e.changedAt,
  };
}

/** One page of a project's issues, newest first; `nextBefore` continues it, `null` on the last page. */
export interface IssuePage {
  readonly issues: Issue[];
  readonly nextBefore: number | null;
}

export interface IssueListOptions {
  readonly statuses?: readonly IssueStatus[];
  readonly before?: number;
}

/** Issues REST API (VX-121, VX-122), sessions only; CSRF comes from `withXsrfConfiguration`. */
@Injectable({ providedIn: 'root' })
export class IssuesApi {
  private readonly http = inject(HttpClient);

  async list(
    projectId: string,
    options: IssueListOptions = {},
  ): Promise<IssuePage> {
    let params = new HttpParams();
    if (options.statuses?.length) {
      params = params.set('status', options.statuses.join(','));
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

  private issue(issueRef: string): string {
    return `/api/issues/${encodeURIComponent(issueRef)}`;
  }

  private projectIssues(projectId: string): string {
    return `/api/projects/${encodeURIComponent(projectId)}/issues`;
  }
}
