# @vectora-os/authz

The single authorization check of Vectora OS: roles, the permission matrix and `authorize()`. Pure TypeScript with no I/O (`platform:shared`), so REST, MCP, workers and search all call the same function.

Decisions: VX-ADR-11 (one organization per instance, project-level roles, app-level authz instead of RLS) and VX-ADR-31, the RBAC permission matrix that refines it (accepted 2026-12-03, VX-13). Both live in the ADR Register in Notion until dogfooding.

## Model

- **Project roles**, lowest first: `viewer` < `member` < `maintainer` < `owner`. Each role includes everything the roles before it may do.
- **Department roles** (VX-ADR-37): the same four, held in a department. Each project of the department inherits them; `effectiveProjectRole()` takes the highest of the own and the inherited role, so no own role lowers an inherited one. On the department itself `viewer` may `department.read`; only `owner` may `department.settings`, `department.member.manage` and `department.project.add`.
- **Instance admin** (`user.is_instance_admin`): manages users, instance settings, creates departments and projects and assigns their owners, also later. It gives **no** access to project content; an admin reads a project only through a project role.
- **Agent** (API token): only the actions its scopes allow, only in the projects of its token. Never an action that needs `maintainer` or above.
- **Separation of duties:** nobody decides an approval they requested.

| Role         | Adds                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| `viewer`     | `project.read`, `issue.read`, `document.read`, `decision.read`, `knowledge.search`, `agent_run.read`         |
| `member`     | `issue.write`, `document.write`, `decision.propose`, `agent_run.start`, `approval.request`, `handoff.create` |
| `maintainer` | `approval.decide` (not one's own request), `decision.decide`, `repository.manage`, `token.manage`            |
| `owner`      | `member.manage`, `project.settings`, `project.delete`                                                        |

Archiving a project is part of `project.delete` until Projects (VX-12) adds archive as its own action.

Token scope `mcp:read` allows exactly the `viewer` actions. The table in `src/lib/policy.ts` is the source; `authorize.spec.ts` spells the matrix out so a policy change has to change the test too.

## Usage

Load the principal (user with their project roles, or the token) and the resource first, then ask:

```ts
import { authorize, denialStatus, projectScope } from '@vectora-os/authz';

const decision = authorize(principal, { action: 'issue.write', projectId });
if (!decision.allowed) {
  switch (denialStatus(decision.reason)) {
    case 'not_found': // no access to the project at all: do not reveal that it exists
      throw notFound();
    case 'forbidden':
      throw forbidden();
    case 'invalid': // a bug in the caller: log it, answer 500
      throw internalError();
  }
}
```

- **Mutations** load the principal inside their transaction with `ProjectsService.actingAs()`, so a role taken away meanwhile no longer counts. It takes a check to run before its lock; the mutation still calls `authorize()` after it.
- **REST:** one `authorize()` per request on the target project; a denial maps through `denialStatus()` to 404, 403 or 500.
- **MCP:** every tool call goes through `authorize()`; read tools answer "not found" for every denial, the same as for a missing resource (`docs/mcp.md`).
- **Approvals:** `{ action: 'approval.decide', projectId, requestedBy }` — the requester is required.
- **Ids are compared exactly.** Pass immutable, canonical ids (`user.id`, the token id), never emails or display names; otherwise the self-approval check can be bypassed by a differently written id.
- **Search and lists:** `projectScope(principal, action)` returns `{ kind: 'all' }` or the project ids to filter on inside the query; it agrees with `authorize()` for every project.
- **Workers:** a job that acts for a principal calls `authorize()` with that principal before acting, exactly as the request would have.

Both arguments are checked at runtime, since callers may build them from parsed input: a non-string or unknown action, a missing project id or requester, an unknown principal kind, roles outside the list and project ids such as `__proto__` are denied (`invalid_request` / `not_a_member`), never thrown.

## Tests

`pnpm nx test authz`
