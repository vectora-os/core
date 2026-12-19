// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { Email } from './auth.js';
import { ProjectSummary } from './mcp/project-get.js';
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_KEY_PATTERN,
  PROJECT_NAME_MAX_LENGTH,
} from './project-constants.js';
import type { ValidationCode } from './error-codes.js';
import { PROJECT_ROLES } from './project-roles.js';

/**
 * Projects and their members (VX-92; roles VX-ADR-11 / VX-ADR-31; identity and versions VX-ADR-33).
 * Every mutation carries the `Idempotency-Key` header and, when it changes an existing record,
 * `expectedVersion`.
 */

export const ProjectRole = z.enum(PROJECT_ROLES);
export type ProjectRole = z.infer<typeof ProjectRole>;

/** Human key of a project (`PROJECT_KEY_PATTERN`). */
export const ProjectKey = z
  .string()
  .trim()
  .regex(PROJECT_KEY_PATTERN, {
    message: 'PROJECT_KEY_FORMAT' satisfies ValidationCode,
  });

export const ProjectName = z
  .string()
  .trim()
  .min(1)
  .max(PROJECT_NAME_MAX_LENGTH);
export const ProjectDescription = z
  .string()
  .trim()
  .max(PROJECT_DESCRIPTION_MAX_LENGTH);
export const ExpectedVersion = z.number().int().positive();

export { ProjectSummary } from './mcp/project-get.js';

/** The department a project belongs to, as the project shows it (VX-ADR-37). */
export const ProjectDepartment = z.object({
  id: z.uuid(),
  key: ProjectKey,
  name: z.string().min(1),
});
export type ProjectDepartment = z.infer<typeof ProjectDepartment>;

/**
 * A project over REST. `department` is `null` when the project has none, and also when the caller
 * has no role in it: a project does not reveal a department its reader cannot see.
 * `GET /api/projects/:id/people` still lists the people who have access through it.
 */
export const Project = ProjectSummary.extend({
  department: ProjectDepartment.nullable(),
  /**
   * The caller's role here: the higher of their own and the one their department gives. `null` only
   * right after a change that left them without one (created for someone else, moved away).
   */
  role: ProjectRole.nullable(),
});
export type Project = z.infer<typeof Project>;

/**
 * `POST /api/projects` (instance admin; in a department also its owner). The owner of the project
 * defaults to the caller. `departmentKey` needs the owner role in that department, admin or not.
 */
export const CreateProjectRequest = z.object({
  key: ProjectKey,
  name: ProjectName,
  description: ProjectDescription.default(''),
  ownerEmail: Email.optional(),
  departmentKey: ProjectKey.optional(),
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequest>;

/**
 * `GET /api/keys/:key`: whether a new project or department could take the key, which both share
 * (VX-ADR-37). Only for someone who can create one: an instance admin or an owner of a department.
 */
export const KeyAvailabilityResponse = z.object({
  key: ProjectKey,
  available: z.boolean(),
});
export type KeyAvailabilityResponse = z.infer<typeof KeyAvailabilityResponse>;

/**
 * `PATCH /api/projects/:projectId` (owner). `departmentKey` moves the project to a department the
 * caller owns; `null` takes it out of its department. Keys of the project and issues stay.
 */
export const UpdateProjectRequest = z
  .object({
    name: ProjectName.optional(),
    description: ProjectDescription.optional(),
    departmentKey: ProjectKey.nullable().optional(),
    expectedVersion: ExpectedVersion,
  })
  .refine(
    (r) =>
      r.name !== undefined ||
      r.description !== undefined ||
      r.departmentKey !== undefined,
    { message: 'NOTHING_TO_CHANGE' satisfies ValidationCode },
  );
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequest>;

export const ProjectResponse = z.object({ project: Project });
export type ProjectResponse = z.infer<typeof ProjectResponse>;

export const ProjectListResponse = z.object({
  projects: z.array(Project),
});
export type ProjectListResponse = z.infer<typeof ProjectListResponse>;

export const ProjectMember = z.object({
  userId: z.uuid(),
  email: z.string(),
  role: ProjectRole,
  version: z.number().int().positive(),
});
export type ProjectMember = z.infer<typeof ProjectMember>;

export const ProjectMemberListResponse = z.object({
  members: z.array(ProjectMember),
});
export type ProjectMemberListResponse = z.infer<
  typeof ProjectMemberListResponse
>;

export const ProjectMemberResponse = z.object({ member: ProjectMember });
export type ProjectMemberResponse = z.infer<typeof ProjectMemberResponse>;

/**
 * A person with access to a project and the role that counts: `inherited` when it comes from the
 * project's department. Assignees are chosen from these (VX-133).
 */
export const ProjectPerson = z.object({
  userId: z.uuid(),
  email: z.string(),
  role: ProjectRole,
  inherited: z.boolean(),
});
export type ProjectPerson = z.infer<typeof ProjectPerson>;

/** `GET /api/projects/:projectId/people`. */
export const ProjectPersonListResponse = z.object({
  people: z.array(ProjectPerson),
});
export type ProjectPersonListResponse = z.infer<
  typeof ProjectPersonListResponse
>;

/** `POST /api/projects/:projectId/members` (owner; an instance admin may add an owner). */
export const AddMemberRequest = z.object({
  email: Email,
  role: ProjectRole,
});
export type AddMemberRequest = z.infer<typeof AddMemberRequest>;

/** `PATCH /api/projects/:projectId/members/:userId` (owner; an instance admin may make an owner). */
export const UpdateMemberRequest = z.object({
  role: ProjectRole,
  expectedVersion: ExpectedVersion,
});
export type UpdateMemberRequest = z.infer<typeof UpdateMemberRequest>;

/** Machine-readable `code` in the error body of a refused mutation. */
export const MUTATION_ERROR_CODES = [
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_CONFLICT',
  'VERSION_CONFLICT',
  'SERVER_BUSY',
  'PROJECT_KEY_TAKEN',
  'DEPARTMENT_KEY_TAKEN',
  'USER_NOT_FOUND',
  'ALREADY_MEMBER',
  'LAST_OWNER',
] as const;
export type MutationErrorCode = (typeof MUTATION_ERROR_CODES)[number];
