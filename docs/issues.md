# Issues

> Status: VX-121 — model, creation, list and reading over REST. Changes and history (VX-122), screens (VX-123, VX-124), relations (VX-125), board (VX-126) and MCP tools (VX-127) come with their own tasks.

An issue belongs to a project and is known by its [object key](projects.md#object-keys): `VX-12` is issue 12 of project `VX`. Its UUID stays the internal id. Decisions: VX-ADR-34 (keys), VX-ADR-33 (idempotency and versions), VX-ADR-31 (roles).

## Fields

| Field | Values |
| --- | --- |
| `title` | 1–300 characters, trimmed |
| `description` | Markdown, up to 50 000 characters; rendered as data, never as instructions, and sanitised |
| `status` | `backlog` (default), `todo`, `in_progress`, `in_review`, `done`, `canceled` |
| `priority` | `none` (default), `urgent`, `high`, `medium`, `low` |
| `assigneeId` | a person in the project, or `null`; agents are never assignees |
| `createdBy`, `createdAt`, `updatedAt`, `version` | set by the server |

The statuses and priorities are a fixed set in the MVP (product owner, 05.12.2026). Every status an issue enters is kept in `issue_status_history` with who and when; creation writes the first entry.

## Who may do what

| Who | May |
| --- | --- |
| `viewer` and above | read and list the project's issues |
| `member` and above | create issues |
| no role in the project, including the instance admin | nothing: the project and its issues answer `404`, like ones that do not exist |

## API

Schemas: `packages/contracts` (`issues.ts`, `issue-constants.ts`). All endpoints need a session; creation also needs the CSRF header and `Idempotency-Key` (see [Projects](projects.md#changing-data-safely)). `:projectId` is the project's key or UUID; `:issueRef` is the issue's key in any case (`VX-12`, `vx-12`), its UUID, or a key it had before it moved.

| Endpoint | What |
| --- | --- |
| `POST /api/projects/:projectId/issues` | `{ title, description?, status?, priority? }` → `201 { issue }` (member) |
| `GET /api/projects/:projectId/issues` | `?status=todo,in_progress&limit=50&before=<number>` → `{ issues, nextBefore }`, newest first; pass `nextBefore` as `before` for the next page (viewer) |
| `GET /api/issues/:issueRef` | `{ issue }` (viewer) |

An issue in the answers carries both `id` and `key` (`VX-12`), with `projectId`, `projectKey` and `number`.

- Parallel creations in one project get distinct numbers in order; a failed creation gives its number back.
- The same `Idempotency-Key` through the project's key and through its UUID is one operation: the repeat returns the stored issue.
- Logs name issues by id only; titles and descriptions never reach them.
