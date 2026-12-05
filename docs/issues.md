# Issues

> Status: VX-121, VX-122 — model, creation, list, reading, changes, assignment and status history over REST; VX-123 — the project issues screen; VX-124 — the issue page; VX-125 — relations; VX-126 — the board. MCP tools (VX-127) come with their own tasks.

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
| `member` and above | create and change issues, assign them |
| no role in the project, including the instance admin | nothing: the project and its issues answer `404`, like ones that do not exist |

## API

Schemas: `packages/contracts` (`issues.ts`, `issue-constants.ts`). All endpoints need a session; creation also needs the CSRF header and `Idempotency-Key` (see [Projects](projects.md#changing-data-safely)). `:projectId` is the project's key or UUID; `:issueRef` is the issue's key in any case (`VX-12`, `vx-12`), its UUID, or a key it had before it moved.

| Endpoint | What |
| --- | --- |
| `POST /api/projects/:projectId/issues` | `{ title, description?, status?, priority? }` → `201 { issue }` (member) |
| `GET /api/projects/:projectId/issues` | `?status=todo,in_progress&limit=50&before=<number>` → `{ issues, nextBefore }`, newest first; pass `nextBefore` as `before` for the next page (viewer) |
| `GET /api/issues/:issueRef` | `{ issue }` (viewer) |
| `PATCH /api/issues/:issueRef` | `{ title?, description?, status?, priority?, assigneeId?, expectedVersion }` → `{ issue }` (member) |
| `GET /api/issues/:issueRef/relations` | `{ relations: [{ id, type, issue: { id, key, title, status }, version, createdBy, createdAt }] }`, by type (viewer) |
| `POST /api/issues/:issueRef/relations` | `{ type, target }` → `201 { relation }` (member) |
| `DELETE /api/issues/:issueRef/relations/:relationId?expectedVersion=1` | `204` (member) |
| `GET /api/issues/:issueRef/history` | `{ history: [{ fromStatus, toStatus, changedBy, changedAt }] }`, oldest first (viewer) |

An issue in the answers carries both `id` and `key` (`VX-12`), with `projectId`, `projectKey` and `number`.

- Parallel creations in one project get distinct numbers in order; a failed creation gives its number back.
- The same `Idempotency-Key` through the project's key and through its UUID is one operation: the repeat returns the stored issue.
- A change needs the issue's current `expectedVersion`; if someone changed it meanwhile, the answer is `409 VERSION_CONFLICT` with `currentVersion`, and nothing is changed. Of two parallel changes at one version exactly one wins.
- `assigneeId` must be a person with a role in the issue's project (`422 ASSIGNEE_NOT_MEMBER` otherwise); `null` unassigns.
- A new status is recorded in the history in the same transaction as the change; other fields are not (the audit log, VX-30, will cover them).
- Logs name issues by id only; titles and descriptions never reach them.

## Relations

An issue can **block** another (the other is **blocked by** it), **relate** to it, or **duplicate** it (the other is **duplicated by** it). `type` reads from the issue in the path: `VX-1` `blocks` `VX-2` is shown on VX-2 as `blocked_by` VX-1.

- Only issues of one project are related (`422 RELATION_OTHER_PROJECT`); cross-project relations come later. An issue the caller cannot see answers `404` like a missing one.
- Each relation is stored once: asking for the same one from the other issue, or the other way round, is `409 RELATION_EXISTS`; an issue is never related to itself (`422 RELATION_SELF`).
- `blocks` never forms a cycle, directly or through other issues (`422 RELATION_CYCLE`); parallel requests in one project take turns, so two of them cannot close a cycle together.
- Relations do not change; removing one needs its `version` and an `Idempotency-Key`. Deleting an issue removes its relations.

## Screens

- `/projects/VX/issues` — the issues of project VX, newest first, as a dense list: key, status (icon and word), title, priority, assignee, last change. The list follows [docs/ux.md §4](ux.md#4-lists-peek-and-detail): `J` / `K` move, `X` selects, `Enter` opens; selected keys can be copied.
- The status filter is part of the address (`?status=todo,in_progress`), so a filtered view can be shared and reloaded; unknown values are ignored.
- **Board** (`?view=board`, the **List / Board** switch or the command palette): a column per status — the filtered ones, or all — loading up to 200 issues at once. Members move an issue by dragging its card, with `Shift` + `←` / `→` on a focused card, or with the status picker on the card (one press, no dragging, WCAG 2.5.7). The card moves at once; the change carries the version on screen, and if someone changed the issue meanwhile it is not moved, the card shows the latest state and a message says so. Arrow keys move focus between cards.
- **New issue** (member and above): the button, `C` anywhere on the page, or *New issue in VX* in the command palette. The dialog asks for title, description, status and priority; `Enter` in the title or `Ctrl` / `⌘` + `Enter` creates. A retry after a lost answer reuses the idempotency key, so one issue is created. A viewer sees no create actions.
- `/issues` in the sidebar opens the issues of the project last opened in this browser, or of the only project; otherwise it asks which project. The last project is kept per user in the browser's local storage and checked against the user's projects.
- `/issues/VX-12` — the issue: title, description, status history and a side panel of properties. The address takes the key in any case, the UUID or an old key, and shows the current key.
  - The description is Markdown (CommonMark and GFM tables, strikethrough, task lists), rendered as data (VX-ADR-36): raw HTML shows as text, `javascript:` and `data:` links are dropped, images are not loaded (shown as links), links open in a new tab without a referrer and show their address on hover.
  - Members change status, priority and assignee from the side panel (`S`, `P`, `A`, or the command palette); a change is saved at once, at the version on screen. Title and description are edited in place (`E`; `Ctrl` / `⌘` + `Enter` saves, `Esc` cancels). A viewer sees the properties as text.
  - **Relations**: grouped by type, each with the other issue's status, key and title. Members add one by type and key (`R` goes to the key field, also in the command palette) and remove one with its × button; refusals are plain sentences under the field.
  - If someone changed the issue meanwhile (`409 VERSION_CONFLICT`), nothing is saved and a dialog offers **Apply my change** (the same fields again, on the latest version) or **Show the latest** (the change is dropped).
