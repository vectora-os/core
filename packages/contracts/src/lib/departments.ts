// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { Email } from './auth.js';
import type { ValidationCode } from './error-codes.js';
import {
  ExpectedVersion,
  ProjectDescription,
  ProjectKey,
  ProjectMember,
  ProjectName,
  ProjectRole,
} from './projects.js';

/**
 * Departments over projects (VX-132, VX-ADR-37). A department's key has the format of a project key
 * and shares one namespace with project keys; its roles are the project roles, inherited by its
 * projects. Mutations carry `Idempotency-Key` and, on an existing record, `expectedVersion`.
 */

export const Department = z.object({
  id: z.uuid(),
  key: ProjectKey,
  name: z.string().min(1),
  description: z.string(),
  version: z.number().int().positive(),
  updatedAt: z.iso.datetime(),
  /** The caller's role; `null` only right after creating one for someone else. */
  role: ProjectRole.nullable(),
});
export type Department = z.infer<typeof Department>;

/** `POST /api/departments` (instance admin). The owner defaults to the caller. */
export const CreateDepartmentRequest = z.object({
  key: ProjectKey,
  name: ProjectName,
  description: ProjectDescription.default(''),
  ownerEmail: Email.optional(),
});
export type CreateDepartmentRequest = z.infer<typeof CreateDepartmentRequest>;

/** `PATCH /api/departments/:departmentId` (department owner). */
export const UpdateDepartmentRequest = z
  .object({
    name: ProjectName.optional(),
    description: ProjectDescription.optional(),
    expectedVersion: ExpectedVersion,
  })
  .refine((r) => r.name !== undefined || r.description !== undefined, {
    message: 'NOTHING_TO_CHANGE' satisfies ValidationCode,
  });
export type UpdateDepartmentRequest = z.infer<typeof UpdateDepartmentRequest>;

export const DepartmentResponse = z.object({ department: Department });
export type DepartmentResponse = z.infer<typeof DepartmentResponse>;

export const DepartmentListResponse = z.object({
  departments: z.array(Department),
});
export type DepartmentListResponse = z.infer<typeof DepartmentListResponse>;

/** Members of a department; they are added and changed with the requests of project members. */
export const DepartmentMember = ProjectMember;
export type DepartmentMember = z.infer<typeof DepartmentMember>;

export const DepartmentMemberListResponse = z.object({
  members: z.array(DepartmentMember),
});
export type DepartmentMemberListResponse = z.infer<
  typeof DepartmentMemberListResponse
>;

export const DepartmentMemberResponse = z.object({ member: DepartmentMember });
export type DepartmentMemberResponse = z.infer<typeof DepartmentMemberResponse>;
