// SPDX-License-Identifier: AGPL-3.0-only
import {
  type AgentPrincipal,
  type AuthorizeRequest,
  type Principal,
  type UserPrincipal,
  authorize,
  denialStatus,
  effectiveProjectRole,
  projectScope,
} from './authorize.js';
import {
  DEPARTMENT_ACTIONS,
  INSTANCE_ACTIONS,
  PROJECT_ACTIONS,
  PROJECT_ROLES,
  type ProjectAction,
  type ProjectRole,
  SCOPE_ACTIONS,
} from './policy.js';

const user = (
  projectRoles: Record<string, ProjectRole> = {},
  instanceAdmin = false,
  userId = 'u1',
): UserPrincipal => ({
  kind: 'user',
  userId,
  instanceAdmin,
  projectRoles,
  departmentRoles: {},
  projectDepartments: {},
});

/** A person with a role in department `d`, which holds project `a`, and maybe an own role in `a`. */
const inDepartment = (
  departmentRole: ProjectRole,
  ownRole?: ProjectRole,
): UserPrincipal => ({
  ...user(ownRole ? { a: ownRole } : {}),
  departmentRoles: { d: departmentRole },
  projectDepartments: { a: 'd' },
});

const agent = (
  projects: AgentPrincipal['projects'] = ['a'],
  scopes: AgentPrincipal['scopes'] = ['mcp:read'],
  tokenId = 't1',
): AgentPrincipal => ({ kind: 'agent', tokenId, scopes, projects });

const other = { kind: 'user', userId: 'someone-else' } as const;

/** Request for a project action; approval.decide gets a requester other than the caller. */
const onProject = (action: ProjectAction, projectId = 'a'): AuthorizeRequest =>
  action === 'approval.decide'
    ? { action, projectId, requestedBy: other }
    : { action, projectId };

// The accepted matrix (VX-ADR-31, refines VX-ADR-11; issue statuses VX-ADR-37), written out so a change to the policy table
// has to change this test too.
const EXPECTED: Record<ProjectRole, ProjectAction[]> = {
  viewer: [
    'project.read',
    'issue.read',
    'document.read',
    'decision.read',
    'knowledge.search',
    'agent_run.read',
  ],
  member: [
    'issue.write',
    'document.write',
    'decision.propose',
    'agent_run.start',
    'approval.request',
    'handoff.create',
  ],
  maintainer: [
    'approval.decide',
    'decision.decide',
    'repository.manage',
    'issue_status.manage',
    'token.manage',
  ],
  owner: ['member.manage', 'project.settings', 'project.delete'],
};

function allowedFor(role: ProjectRole): Set<ProjectAction> {
  const upTo = PROJECT_ROLES.slice(0, PROJECT_ROLES.indexOf(role) + 1);
  return new Set(upTo.flatMap((r) => EXPECTED[r]));
}

describe('authorize: project roles', () => {
  it('the expected matrix covers every project action exactly once', () => {
    const listed = Object.values(EXPECTED).flat();
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...PROJECT_ACTIONS].sort());
  });

  describe.each(PROJECT_ROLES)('%s', (role) => {
    const allowed = allowedFor(role);
    it.each(PROJECT_ACTIONS)('%s', (action) => {
      const decision = authorize(user({ a: role }), onProject(action));
      expect(decision).toEqual(
        allowed.has(action)
          ? { allowed: true }
          : { allowed: false, reason: 'role_too_low' },
      );
    });
  });

  it('a role in one project gives nothing in another', () => {
    const u = user({ a: 'owner' });
    for (const action of PROJECT_ACTIONS) {
      expect(authorize(u, onProject(action, 'b'))).toEqual({
        allowed: false,
        reason: 'not_a_member',
      });
    }
  });
});

describe('authorize: departments', () => {
  const order = (role: ProjectRole) => PROJECT_ROLES.indexOf(role);

  describe.each(PROJECT_ROLES)('%s of the department', (departmentRole) => {
    it('acts with that role in its projects', () => {
      const allowed = allowedFor(departmentRole);
      for (const action of PROJECT_ACTIONS) {
        expect(
          authorize(inDepartment(departmentRole), onProject(action)).allowed,
        ).toBe(allowed.has(action));
      }
    });

    it.each(PROJECT_ROLES)(
      'with the own role %s has the higher of both',
      (own) => {
        const u = inDepartment(departmentRole, own);
        const expected =
          order(own) > order(departmentRole) ? own : departmentRole;
        expect(effectiveProjectRole(u, 'a')).toBe(expected);
        const allowed = allowedFor(expected);
        for (const action of PROJECT_ACTIONS) {
          expect(authorize(u, onProject(action)).allowed).toBe(
            allowed.has(action),
          );
        }
      },
    );

    it('gives nothing in projects outside the department', () => {
      const u = {
        ...inDepartment(departmentRole),
        projectDepartments: { a: 'd', b: 'elsewhere' },
      };
      for (const projectId of ['b', 'c']) {
        expect(authorize(u, onProject('project.read', projectId))).toEqual({
          allowed: false,
          reason: 'not_a_member',
        });
      }
      expect(projectScope(u, 'project.read')).toEqual({
        kind: 'projects',
        projectIds: ['a'],
      });
    });

    it.each(DEPARTMENT_ACTIONS)('%s', (action) => {
      const allowed =
        action === 'department.read' || departmentRole === 'owner';
      expect(
        authorize(inDepartment(departmentRole), { action, departmentId: 'd' }),
      ).toEqual(
        allowed
          ? { allowed: true }
          : { allowed: false, reason: 'role_too_low' },
      );
    });
  });

  it('a role in a project gives nothing in its department', () => {
    const u = { ...user({ a: 'owner' }), projectDepartments: { a: 'd' } };
    for (const action of DEPARTMENT_ACTIONS) {
      expect(authorize(u, { action, departmentId: 'd' })).toEqual({
        allowed: false,
        reason: 'not_a_member',
      });
    }
  });

  it('an instance admin without a role sees neither the department nor its projects', () => {
    const admin = {
      ...user({}, true),
      projectDepartments: { a: 'd' },
    };
    expect(
      authorize(admin, { action: 'department.read', departmentId: 'd' }),
    ).toEqual({ allowed: false, reason: 'not_a_member' });
    expect(authorize(admin, onProject('project.read')).allowed).toBe(false);
  });

  it('agents never act on a department', () => {
    for (const action of DEPARTMENT_ACTIONS) {
      expect(authorize(agent('all'), { action, departmentId: 'd' })).toEqual({
        allowed: false,
        reason: 'agent_not_allowed',
      });
    }
  });

  it('nobody decides their own approval through a department role', () => {
    expect(
      authorize(inDepartment('owner'), {
        action: 'approval.decide',
        projectId: 'a',
        requestedBy: { kind: 'user', userId: 'u1' },
      }),
    ).toEqual({ allowed: false, reason: 'self_approval' });
  });

  it('a missing department id is malformed; odd ids and shapes give no role', () => {
    const u = inDepartment('owner');
    for (const departmentId of [undefined, '', 42]) {
      expect(
        authorize(u, {
          action: 'department.read',
          departmentId,
        } as unknown as AuthorizeRequest),
      ).toEqual({ allowed: false, reason: 'invalid_request' });
    }
    for (const departmentId of ['__proto__', 'constructor', 'toString']) {
      expect(
        authorize(u, { action: 'department.read', departmentId }).allowed,
      ).toBe(false);
      expect(
        effectiveProjectRole(
          { ...u, projectDepartments: { a: departmentId } },
          'a',
        ),
      ).toBeNull();
    }
    const broken = {
      ...u,
      departmentRoles: undefined,
      projectDepartments: ['d'],
    } as unknown as UserPrincipal;
    expect(authorize(broken, onProject('project.read')).allowed).toBe(false);
    expect(projectScope(broken, 'project.read')).toEqual({
      kind: 'projects',
      projectIds: [],
    });
  });

  it.each(PROJECT_ROLES)('projectScope agrees with authorize for %s', (r) => {
    const u = inDepartment(r, 'viewer');
    for (const action of PROJECT_ACTIONS) {
      expect(projectScope(u, action)).toEqual({
        kind: 'projects',
        projectIds: authorize(u, onProject(action)).allowed ? ['a'] : [],
      });
    }
  });
});

describe('authorize: instance admin', () => {
  it('may perform every instance action', () => {
    for (const action of INSTANCE_ACTIONS) {
      expect(authorize(user({}, true), { action })).toEqual({ allowed: true });
    }
  });

  it('reads no project content without a project role', () => {
    for (const action of PROJECT_ACTIONS) {
      expect(authorize(user({}, true), onProject(action))).toEqual({
        allowed: false,
        reason: 'not_a_member',
      });
    }
  });

  it('with a project role acts exactly as that role', () => {
    const admin = user({ a: 'viewer' }, true);
    expect(authorize(admin, onProject('project.read')).allowed).toBe(true);
    expect(authorize(admin, onProject('issue.write'))).toEqual({
      allowed: false,
      reason: 'role_too_low',
    });
  });

  it('instance actions are denied to project owners and to agents', () => {
    for (const action of INSTANCE_ACTIONS) {
      expect(authorize(user({ a: 'owner' }), { action })).toEqual({
        allowed: false,
        reason: 'instance_admin_required',
      });
      expect(authorize(agent('all'), { action })).toEqual({
        allowed: false,
        reason: 'instance_admin_required',
      });
    }
  });
});

describe('authorize: agents', () => {
  it('mcp:read allows exactly the viewer actions', () => {
    expect([...SCOPE_ACTIONS['mcp:read']].sort()).toEqual(
      [...EXPECTED.viewer].sort(),
    );
    for (const action of PROJECT_ACTIONS) {
      const decision = authorize(agent(['a']), onProject(action));
      expect(decision.allowed).toBe(EXPECTED.viewer.includes(action));
    }
  });

  it('never performs a maintainer or owner action, whatever its scopes', () => {
    const humanOnly = [...EXPECTED.maintainer, ...EXPECTED.owner];
    for (const action of humanOnly) {
      expect(authorize(agent('all'), onProject(action))).toEqual({
        allowed: false,
        reason: 'agent_not_allowed',
      });
    }
  });

  it('member actions need a scope that allows them', () => {
    for (const action of EXPECTED.member) {
      expect(authorize(agent(['a']), onProject(action))).toEqual({
        allowed: false,
        reason: 'missing_scope',
      });
    }
  });

  it('is limited to the projects of its token', () => {
    expect(authorize(agent(['a']), onProject('project.read', 'b'))).toEqual({
      allowed: false,
      reason: 'project_not_in_token',
    });
    expect(
      authorize(agent('all'), onProject('project.read', 'anything')),
    ).toEqual({ allowed: true });
  });

  it('a token without scopes can do nothing', () => {
    for (const action of PROJECT_ACTIONS) {
      expect(authorize(agent(['a'], []), onProject(action)).allowed).toBe(
        false,
      );
    }
  });

  it('ignores scopes it does not know', () => {
    const forged = agent(['a'], ['mcp:write' as never, '__proto__' as never]);
    expect(authorize(forged, onProject('project.read'))).toEqual({
      allowed: false,
      reason: 'missing_scope',
    });
  });
});

describe('authorize: separation of duties', () => {
  it('a maintainer cannot decide an approval they requested', () => {
    expect(
      authorize(user({ a: 'maintainer' }), {
        action: 'approval.decide',
        projectId: 'a',
        requestedBy: { kind: 'user', userId: 'u1' },
      }),
    ).toEqual({ allowed: false, reason: 'self_approval' });
  });

  it('a maintainer may decide an approval someone else requested', () => {
    for (const requestedBy of [
      other,
      { kind: 'agent', tokenId: 't1' } as const,
    ]) {
      expect(
        authorize(user({ a: 'maintainer' }), {
          action: 'approval.decide',
          projectId: 'a',
          requestedBy,
        }),
      ).toEqual({ allowed: true });
    }
  });

  it('an agent cannot decide any approval, its own included', () => {
    expect(
      authorize(agent('all'), {
        action: 'approval.decide',
        projectId: 'a',
        requestedBy: { kind: 'agent', tokenId: 't1' },
      }),
    ).toEqual({ allowed: false, reason: 'agent_not_allowed' });
  });

  it('approval.decide without a requester is malformed', () => {
    const request = {
      action: 'approval.decide',
      projectId: 'a',
    } as unknown as AuthorizeRequest;
    expect(authorize(user({ a: 'owner' }), request)).toEqual({
      allowed: false,
      reason: 'invalid_request',
    });
  });
});

describe('authorize: deny by default', () => {
  const owner = user({ a: 'owner' }, true);

  it('denies unknown actions', () => {
    for (const action of ['project.destroy', 'toString', '__proto__', '']) {
      const request = { action, projectId: 'a' } as unknown as AuthorizeRequest;
      expect(authorize(owner, request)).toEqual({
        allowed: false,
        reason: 'invalid_request',
      });
    }
  });

  it('denies a project action without a project id', () => {
    for (const projectId of [undefined, '', 42]) {
      const request = {
        action: 'project.read',
        projectId,
      } as unknown as AuthorizeRequest;
      expect(authorize(owner, request)).toEqual({
        allowed: false,
        reason: 'invalid_request',
      });
    }
  });

  it('never resolves a role through the prototype chain', () => {
    const u = user({});
    for (const projectId of ['__proto__', 'constructor', 'toString']) {
      expect(authorize(u, onProject('project.read', projectId))).toEqual({
        allowed: false,
        reason: 'not_a_member',
      });
    }
  });

  it('ignores roles outside the role list', () => {
    const u = user({ a: 'admin' as ProjectRole });
    expect(authorize(u, onProject('project.read'))).toEqual({
      allowed: false,
      reason: 'not_a_member',
    });
  });

  it('instanceAdmin must be exactly true', () => {
    const u = { ...user(), instanceAdmin: 'yes' as unknown as boolean };
    expect(authorize(u, { action: 'user.manage' }).allowed).toBe(false);
  });
});

describe('denialStatus', () => {
  it('hides the existence of projects the caller cannot see', () => {
    expect(denialStatus('not_a_member')).toBe('not_found');
    expect(denialStatus('project_not_in_token')).toBe('not_found');
  });

  it('reports other denials as forbidden', () => {
    for (const reason of [
      'role_too_low',
      'instance_admin_required',
      'missing_scope',
      'agent_not_allowed',
      'self_approval',
    ] as const) {
      expect(denialStatus(reason)).toBe('forbidden');
    }
  });

  it('reports a malformed request as a caller bug, not a permission answer', () => {
    expect(denialStatus('invalid_request')).toBe('invalid');
  });
});

describe('authorize: runtime shape of untrusted input', () => {
  const maintainer = user({ a: 'maintainer' });
  const asRequest = (value: unknown) => value as AuthorizeRequest;

  it('denies a non-string action instead of matching it by string coercion', () => {
    for (const action of [['approval.decide'], ['project.read'], 42, null]) {
      expect(
        authorize(
          maintainer,
          asRequest({
            action,
            projectId: 'a',
            requestedBy: { kind: 'user', userId: 'u1' },
          }),
        ),
      ).toEqual({ allowed: false, reason: 'invalid_request' });
      expect(
        authorize(maintainer, asRequest({ action, projectId: 'a' })),
      ).toEqual({ allowed: false, reason: 'invalid_request' });
      expect(
        projectScope(maintainer, action as unknown as ProjectAction),
      ).toEqual({
        kind: 'projects',
        projectIds: [],
      });
    }
  });

  it('denies a request that is not an object', () => {
    for (const request of [null, undefined, 'project.read', 42]) {
      expect(authorize(maintainer, asRequest(request))).toEqual({
        allowed: false,
        reason: 'invalid_request',
      });
    }
  });

  it('denies principals of an unknown kind without throwing', () => {
    for (const principal of [
      { kind: 'service', tokenId: 't1', scopes: ['mcp:read'], projects: 'all' },
      { kind: undefined, userId: 'u1', projectRoles: { a: 'owner' } },
      null,
      undefined,
    ]) {
      const p = principal as unknown as Principal;
      expect(authorize(p, onProject('project.read'))).toEqual({
        allowed: false,
        reason: 'invalid_request',
      });
      expect(authorize(p, { action: 'user.manage' })).toEqual({
        allowed: false,
        reason: 'invalid_request',
      });
      expect(projectScope(p, 'project.read')).toEqual({
        kind: 'projects',
        projectIds: [],
      });
    }
  });

  it('does not match token projects by substring when projects is a string', () => {
    const confused = {
      ...agent(),
      projects: 'demo-project' as unknown as string[],
    };
    expect(authorize(confused, onProject('project.read', 'demo'))).toEqual({
      allowed: false,
      reason: 'project_not_in_token',
    });
    expect(projectScope(confused, 'project.read')).toEqual({
      kind: 'projects',
      projectIds: [],
    });
  });

  it('denies an agent whose scopes are not a list', () => {
    const confused = { ...agent(), scopes: 'mcp:read' as unknown as [] };
    expect(authorize(confused, onProject('project.read'))).toEqual({
      allowed: false,
      reason: 'missing_scope',
    });
  });

  it('denies a user whose project roles are not a map', () => {
    for (const projectRoles of [null, ['owner'], 'owner']) {
      const confused = {
        ...user(),
        projectRoles: projectRoles as unknown as Record<string, ProjectRole>,
      };
      expect(authorize(confused, onProject('project.read', '0'))).toEqual({
        allowed: false,
        reason: 'not_a_member',
      });
      expect(projectScope(confused, 'project.read')).toEqual({
        kind: 'projects',
        projectIds: [],
      });
    }
  });
});

describe('projectScope', () => {
  it('lists the projects where a user has a high enough role', () => {
    const u = user({ a: 'viewer', b: 'member', c: 'owner' }, true);
    expect(projectScope(u, 'project.read')).toEqual({
      kind: 'projects',
      projectIds: ['a', 'b', 'c'],
    });
    expect(projectScope(u, 'issue.write')).toEqual({
      kind: 'projects',
      projectIds: ['b', 'c'],
    });
    expect(projectScope(u, 'member.manage')).toEqual({
      kind: 'projects',
      projectIds: ['c'],
    });
  });

  it('gives an instance admin without roles no projects', () => {
    expect(projectScope(user({}, true), 'knowledge.search')).toEqual({
      kind: 'projects',
      projectIds: [],
    });
  });

  it('gives an agent its token projects, or all of them', () => {
    expect(projectScope(agent(['a', 'b', 'a']), 'knowledge.search')).toEqual({
      kind: 'projects',
      projectIds: ['a', 'b'],
    });
    expect(projectScope(agent('all'), 'knowledge.search')).toEqual({
      kind: 'all',
    });
    expect(projectScope(agent('all'), 'issue.write')).toEqual({
      kind: 'projects',
      projectIds: [],
    });
    expect(projectScope(agent('all'), 'approval.decide')).toEqual({
      kind: 'projects',
      projectIds: [],
    });
  });

  it('agrees with authorize for every principal, action and project', () => {
    const projects = ['a', 'b', 'c', 'zzz'];
    const principals: Principal[] = [
      user({ a: 'viewer', b: 'maintainer' }),
      user({ c: 'owner' }, true),
      user({}, true),
      agent(['a', 'c']),
      agent('all'),
      agent(['b'], []),
    ];
    for (const principal of principals) {
      for (const action of PROJECT_ACTIONS) {
        const scope = projectScope(principal, action);
        for (const projectId of projects) {
          const inScope =
            scope.kind === 'all' || scope.projectIds.includes(projectId);
          expect(
            authorize(principal, onProject(action, projectId)).allowed,
          ).toBe(inScope);
        }
      }
    }
  });
});
