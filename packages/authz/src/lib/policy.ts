// SPDX-License-Identifier: AGPL-3.0-only
import {
  type ApiTokenScope,
  PROJECT_ROLES,
  type ProjectRoleName,
} from '@vectora-os/contracts';

/**
 * Project roles, lowest first (VX-ADR-11), defined once in `packages/contracts`. Each role includes
 * everything the roles before it may do. The permission matrix below is the refinement of VX-ADR-11
 * accepted as VX-ADR-31 (2026-12-03, VX-13).
 */
export { PROJECT_ROLES };

export type ProjectRole = ProjectRoleName;

/** Lowest project role allowed to perform each project action. */
export const PROJECT_ACTION_MIN_ROLE = {
  'project.read': 'viewer',
  'issue.read': 'viewer',
  'document.read': 'viewer',
  'decision.read': 'viewer',
  'knowledge.search': 'viewer',
  'agent_run.read': 'viewer',

  'issue.write': 'member',
  'document.write': 'member',
  'decision.propose': 'member',
  'agent_run.start': 'member',
  'approval.request': 'member',
  'handoff.create': 'member',

  'approval.decide': 'maintainer',
  'decision.decide': 'maintainer',
  'repository.manage': 'maintainer',
  'issue_status.manage': 'maintainer',
  'token.manage': 'maintainer',

  'member.manage': 'owner',
  'project.settings': 'owner',
  'project.delete': 'owner',
} as const satisfies Record<string, ProjectRole>;

export type ProjectAction = keyof typeof PROJECT_ACTION_MIN_ROLE;

export const PROJECT_ACTIONS = Object.keys(
  PROJECT_ACTION_MIN_ROLE,
) as ProjectAction[];

/**
 * Lowest department role allowed to perform each action on a department itself (VX-ADR-37).
 * Department roles are the project roles; every project of the department inherits them, see
 * `effectiveProjectRole` in `authorize.ts`.
 */
export const DEPARTMENT_ACTION_MIN_ROLE = {
  'department.read': 'viewer',
  'department.settings': 'owner',
  'department.member.manage': 'owner',
  /** Create a project in the department or move one into it. */
  'department.project.add': 'owner',
} as const satisfies Record<string, ProjectRole>;

export type DepartmentAction = keyof typeof DEPARTMENT_ACTION_MIN_ROLE;

export const DEPARTMENT_ACTIONS = Object.keys(
  DEPARTMENT_ACTION_MIN_ROLE,
) as DepartmentAction[];

/**
 * Instance-wide actions. Only an instance admin may perform them; being an instance admin gives no
 * access to project content (issues, documents, search) without a project role.
 */
export const INSTANCE_ACTIONS = [
  'user.manage',
  'instance.settings',
  'project.create',
  'project.assign_owner',
  'department.create',
  'department.assign_owner',
] as const;

export type InstanceAction = (typeof INSTANCE_ACTIONS)[number];

export type Action = ProjectAction | DepartmentAction | InstanceAction;

/**
 * Project actions each API token scope allows. An agent never gets an action that needs the
 * maintainer role or above (approvals, accepting decisions, managing repositories, tokens or
 * members), whatever its scopes say: see {@link isAgentAllowed}.
 */
export const SCOPE_ACTIONS: Readonly<
  Record<ApiTokenScope, readonly ProjectAction[]>
> = {
  'mcp:read': [
    'project.read',
    'issue.read',
    'document.read',
    'decision.read',
    'knowledge.search',
    'agent_run.read',
  ],
};

export function isProjectAction(action: string): action is ProjectAction {
  return Object.hasOwn(PROJECT_ACTION_MIN_ROLE, action);
}

export function isDepartmentAction(action: string): action is DepartmentAction {
  return Object.hasOwn(DEPARTMENT_ACTION_MIN_ROLE, action);
}

export function isInstanceAction(action: string): action is InstanceAction {
  return (INSTANCE_ACTIONS as readonly string[]).includes(action);
}

export function isProjectRole(role: unknown): role is ProjectRole {
  return (PROJECT_ROLES as readonly unknown[]).includes(role);
}

/** `true` when `role` is `min` or a higher role. */
export function roleAtLeast(role: ProjectRole, min: ProjectRole): boolean {
  return PROJECT_ROLES.indexOf(role) >= PROJECT_ROLES.indexOf(min);
}

/** Agents act at most at the member level: anything that needs maintainer or above is human-only. */
export function isAgentAllowed(action: ProjectAction): boolean {
  return !roleAtLeast(PROJECT_ACTION_MIN_ROLE[action], 'maintainer');
}
