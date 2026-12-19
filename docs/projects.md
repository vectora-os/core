# Projects and members

> Status: projects VX-92, departments VX-132 (API) and VX-133 (screens).

A project holds its members and their roles; everything else in Vectora OS (issues, documents, decisions, knowledge) will belong to a project. Decisions: VX-ADR-11 and VX-ADR-31 (roles and what each may do), VX-ADR-33 (identity, versions, idempotency).

## Identity

- `id` is a UUID. URLs, MCP tools and API tokens (`--project <id>`) use it.
- `key` is the short human name used in issue keys such as `VX-12`: 2–10 characters, a capital letter first, then capitals and digits. It is set at creation and never changes. `*` is not a key.
- Wherever a path or a tool names a project, its key works as well as its id, in any case: `/api/projects/VX`, `/api/projects/vx`. The web app shows keys in its addresses (`/projects/VX`); a link with the UUID opens the project and switches the address to the key. Without a role in the project its key answers `404`, exactly like a key that does not exist.

## Object keys

Issues, decisions, documents, agent runs and approval requests get keys of their own when their modules arrive (VX-ADR-34). The UUID stays the internal id: links between objects, evidence, audit, idempotency and `expectedVersion` use it; people and agents see and type keys.

| Object | Key | Number |
| --- | --- | --- |
| Issue | `VX-123` | per project |
| Decision | `VX-ADR-18` | per project |
| Document | `VX-DOC-7` | per project |
| Agent run | `VX-RUN-42` | per project |
| Approval request | `VX-APR-9` | per project |
| Comment | `VX-123#c5` | per parent; no key of its own |

- Numbers start at 1 for each project and kind, are given out in the transaction that creates the object (`object_key_counter`), never repeat under parallel creation and are never reused. A creation that fails gives its number back.
- An object moved to another project gets a new key; the old one keeps leading to it (`object_key_alias`).
- Keys are parsed and formatted in `packages/contracts` (`parseObjectKey`, `formatObjectKey`, `parseCommentRef`); input is case-insensitive, output upper case.
- Keys are guessable. Protection is `authorize()` on every lookup and the same `404` for a forbidden and a missing object, never the randomness of an id.

## Who may do what

| Who | May |
| --- | --- |
| Instance admin | create departments and projects (owner: themselves or `ownerEmail`), make someone an owner of any project or department. Nothing else: an admin sees a project or a department only with a role in it |
| Department owner | create projects in the department; has the owner role in all of them |
| `viewer` | read the project and its member list |
| `owner` | change name and description, add members, change roles, remove members |

A project always keeps at least one owner: demoting or removing the last one answers `409 LAST_OWNER`. A project you have no role in answers `404`, as if it did not exist.

## Departments

A department groups projects and gives its members access to all of them (VX-ADR-37).

- Its `key` (such as `ENG`) has the format of a project key and shares one namespace with project keys: `ENG` is a department or a project, never both. It never changes.
- A project belongs to at most one department. Moving it changes no keys.
- A role in a department (`viewer`, `member`, `maintainer`, `owner`) counts in every project of it. A person's **effective role** in a project is the higher of their own role in it and their role in its department, so an own role never lowers an inherited one. `GET /api/projects/:id/members` lists own roles only; `GET /api/projects/:id/people` lists everyone with access and the role that counts.
- Anyone with an effective role in a project can be the assignee of its issues.
- An instance admin creates departments. Its owners rename it, manage its members and create projects in it. A department always keeps at least one owner (`409 LAST_OWNER`). An instance admin can also make someone an owner of any department, so it is never stuck without one, and has no other say in it.
- Moving a project into a department takes the owner role in both: it gives all members of the department access to the project. Taking a project out takes the owner role in the project.
- On screen: the sidebar groups projects by department; `/departments` and `/departments/ENG` show a department's projects with their progress (done out of all that are not canceled) and its members. A project's page has its department and, for its owners, moves it.
- A department you have no role in answers `404`. A project shows its `department` only to those with a role in that department, and `null` to the rest.

## Changing data safely

Every mutation carries an `Idempotency-Key` header (1–255 printable ASCII characters; a fresh UUID per user action is a good choice):

- Repeating a request with the same key and body returns the stored result with `Idempotent-Replayed: true`, and changes nothing again, even when the repeats run in parallel.
- The same key with a different body answers `409 IDEMPOTENCY_CONFLICT`.
- Without the header: `400 IDEMPOTENCY_KEY_REQUIRED`.
- Results are kept for 24 hours. A request that failed is not stored, so it can be retried with the same key.

The header is checked before anything else, so the answer to a request without it says nothing about whether its target exists.

Roles are read inside the transaction of the change, under a lock that a change of roles (members, moving a project) holds alone. A request that was on its way when someone lost their role is refused. Permissions are also checked before that lock, so requests that will be refused do not hold others up.

A change waits at most 3 seconds for a lock, then answers `503 SERVER_BUSY` and changes nothing: repeat it with the same key.

Changing an existing record also needs its current `expectedVersion`. If someone changed it meanwhile, the answer is `409 VERSION_CONFLICT` with `currentVersion`: reload, then decide again.

## API

Schemas: `packages/contracts` (`projects.ts`, `departments.ts`). All endpoints need a session (see [Accounts and sign-in](authentication.md)); mutations also need the CSRF header.

| Endpoint | What |
| --- | --- |
| `GET /api/projects` | projects you have a role in |
| `POST /api/projects` | `{ key, name, description?, ownerEmail?, departmentKey? }` → `201 { project }` (instance admin; with `departmentKey`, an owner of that department) |
| `GET /api/projects/:id` | `{ project }` |
| `PATCH /api/projects/:id` | `{ name?, description?, departmentKey?, expectedVersion }` → `{ project }` (owner); `departmentKey` moves the project, `null` takes it out of its department |
| `GET /api/projects/:id/members` | `{ members: [{ userId, email, role, version }] }` |
| `GET /api/projects/:id/people` | `{ people: [{ userId, email, role, inherited }] }`: everyone with access, effective roles |
| `POST /api/projects/:id/members` | `{ email, role }` → `201 { member }` (owner; admin: role `owner` only) |
| `PATCH /api/projects/:id/members/:userId` | `{ role, expectedVersion }` → `{ member }` (owner; admin: role `owner` only) |
| `DELETE /api/projects/:id/members/:userId?expectedVersion=n` | `204` (owner) |
| `GET /api/departments` | departments you have a role in |
| `POST /api/departments` | `{ key, name, description?, ownerEmail? }` → `201 { department }` (instance admin) |
| `GET /api/keys/:key` | `{ key, available }`: whether a new project or department could take the key, which they share. Only for an instance admin or an owner of a department (`403 NOT_ALLOWED` otherwise), since it tells that a project exists; 60 checks a minute per person (`429 TOO_MANY_ATTEMPTS` with `Retry-After`) |
| `GET /api/departments/:id` | `{ department }`; `:id` is the UUID or the key |
| `PATCH /api/departments/:id` | `{ name?, description?, expectedVersion }` → `{ department }` (department owner) |
| `GET`, `POST`, `PATCH`, `DELETE /api/departments/:id/members…` | as for a project's members (changes: department owner) |
| `GET /api/issue-progress` | `{ projects: [{ projectId, counts }] }`: issues by status type in every project you can read; a project without issues is not listed |

A project and a department also carry `role`: your own effective role there.

Error codes in the body (`code`): `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_CONFLICT`, `VERSION_CONFLICT`, `SERVER_BUSY` (503), `PROJECT_KEY_TAKEN`, `DEPARTMENT_KEY_TAKEN`, `USER_NOT_FOUND` (422), `ALREADY_MEMBER`, `LAST_OWNER`.

## Not yet

- Archiving and deleting projects (`project.delete`), deleting departments, repositories of a project.
- Roles of groups of people (VX-134). Adding and removing members, and renaming a department, have an API but no screen yet (VX-135).
- Audit records for creating projects and changing members come with the audit log (VX-30); until then the server logs them with ids only.
