// SPDX-License-Identifier: AGPL-3.0-only
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  IDEMPOTENCY_KEY_HEADER,
  ISSUE_STATUS_TYPES,
  PROJECT_ROLES,
  type CreateDepartmentRequest,
  type Department,
  type IssueCounts,
  type ProjectMember,
  type UpdateDepartmentRequest,
} from '@vectora-os/contracts';
import { firstValueFrom } from 'rxjs';
import { list, projectMember } from '../projects/projects.api';

const API = '/api/departments';

const isString = (v: unknown): v is string => typeof v === 'string';

/** A department from a response, with only the contract's fields (as `project` does). */
export function department(value: unknown): Department {
  const d = value as Partial<Department> | null;
  if (
    !isString(d?.id) ||
    !isString(d.key) ||
    !isString(d.name) ||
    !isString(d.description) ||
    !Number.isInteger(d.version) ||
    !isString(d.updatedAt) ||
    !(
      d.role === null ||
      (d.role !== undefined && PROJECT_ROLES.includes(d.role))
    )
  ) {
    throw new Error('Unexpected department in the response');
  }
  return {
    id: d.id,
    key: d.key,
    name: d.name,
    description: d.description,
    version: d.version as number,
    updatedAt: d.updatedAt,
    role: d.role,
  };
}

function progressEntry(value: unknown): [string, IssueCounts] {
  const p = value as { projectId?: unknown; counts?: Partial<IssueCounts> };
  const counts = p?.counts;
  if (
    !isString(p?.projectId) ||
    !counts ||
    !ISSUE_STATUS_TYPES.every((type) => Number.isInteger(counts[type]))
  ) {
    throw new Error('Unexpected progress in the response');
  }
  const { backlog, unstarted, started, done, canceled } = counts as IssueCounts;
  return [p.projectId, { backlog, unstarted, started, done, canceled }];
}

const one = (body: unknown) =>
  department((body as { department?: unknown } | null)?.department);

/** Departments REST API (VX-132) and the progress of their projects (VX-133). */
@Injectable({ providedIn: 'root' })
export class DepartmentsApi {
  private readonly http = inject(HttpClient);

  async list(): Promise<Department[]> {
    const body = await firstValueFrom(this.http.get(API));
    return list(body, 'departments', department);
  }

  async get(ref: string): Promise<Department> {
    return one(await firstValueFrom(this.http.get(this.url(ref))));
  }

  async members(ref: string): Promise<ProjectMember[]> {
    const body = await firstValueFrom(
      this.http.get(`${this.url(ref)}/members`),
    );
    return list(body, 'members', projectMember);
  }

  async create(
    request: CreateDepartmentRequest,
    idempotencyKey: string,
  ): Promise<Department> {
    return one(
      await firstValueFrom(
        this.http.post(API, request, {
          headers: new HttpHeaders({
            [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
          }),
        }),
      ),
    );
  }

  /** Name and description, by the department's owner, at the version on screen. */
  async update(
    ref: string,
    request: UpdateDepartmentRequest,
    idempotencyKey: string,
  ): Promise<Department> {
    return one(
      await firstValueFrom(
        this.http.patch(this.url(ref), request, {
          headers: new HttpHeaders({
            [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
          }),
        }),
      ),
    );
  }

  /** Issues by status type, per project id; a project without issues is not there. */
  async progress(): Promise<ReadonlyMap<string, IssueCounts>> {
    const body = await firstValueFrom(this.http.get('/api/issue-progress'));
    return new Map(list(body, 'projects', progressEntry));
  }

  private url(ref: string): string {
    return `${API}/${encodeURIComponent(ref)}`;
  }
}
