# Issues

> Status: VX-121, VX-122 — model, creation, list, reading, changes, assignment and status history over REST; VX-123 — the project issues screen; VX-124 — the issue page; VX-125 — relations; VX-126 — the board; VX-130 — each project's own statuses (model, migration, API); VX-131 — editing them on the project page; VX-127 — [reading issues over MCP](mcp.md#tools).

An issue belongs to a project and is known by its [object key](projects.md#object-keys): `VX-12` is issue 12 of project `VX`. Its UUID stays the internal id. Decisions: VX-ADR-34 (keys), VX-ADR-33 (idempotency and versions), VX-ADR-31 (roles).

## Fields

| Field | Values |
| --- | --- |
| `title` | 1–300 characters, trimmed |
| `description` | Markdown, up to 50 000 characters; rendered as data, never as instructions, and sanitised |
| `status` | one of the project's [statuses](#statuses): `{ id, name, type, color }`; a new issue starts in the project's default status |
| `priority` | `none` (default), `urgent`, `high`, `medium`, `low` |
| `assigneeId` | a person in the project, or `null`; agents are never assignees |
| `createdBy`, `createdAt`, `updatedAt`, `version` | set by the server |

Priorities are a fixed set. Every status an issue enters is kept in `issue_status_history` with who and when, and with the status's name and type at that moment; creation writes the first entry.

## Statuses

Each project has its own ordered set of statuses (VX-ADR-37). A status has a name (unique in the project, ignoring case, up to 40 characters), a colour — a theme token: `neutral`, `info`, `warning`, `success`, `danger`, `accent` — and one of the shared **status types**:

| Type | Meaning |
| --- | --- |
| `backlog` | not planned yet |
| `unstarted` | planned, not started |
| `started` | in work, including review |
| `done` | finished |
| `canceled` | will not be done |

Views across projects, progress of departments and goals, and filters over several projects work by type. A new project gets these statuses:

| Name | Type | Colour |
| --- | --- | --- |
| Backlog (default) | `backlog` | `neutral` |
| Todo | `unstarted` | `neutral` |
| In progress | `started` | `warning` |
| In review | `started` | `info` |
| Done | `done` | `success` |
| Canceled | `canceled` | `neutral` |

Projects that existed before VX-130 got the same set from migration `0006`; their issues and history moved to it without loss (`todo` → *Todo*, `in_progress` → *In progress*, and so on).

Rules the server keeps, whatever the order of requests:

- A project always has exactly one default status, of type `backlog` or `unstarted` (`422 DEFAULT_STATUS_TYPE` otherwise), and at least one status of type `done` (`422 LAST_DONE_STATUS`). The default cannot be unset or deleted directly: another status is made the default (`isDefault: true`), and the previous one stops being it.
- An issue's status belongs to the issue's project (`422 STATUS_NOT_IN_PROJECT`; the database enforces it too).
- Deleting a status that issues have needs `moveTo`, another status of the project (`422 STATUS_IN_USE` with the number of `issues`, `422 MOVE_TO_INVALID`). The issues move in the same transaction, each with a new version and a history entry. The history keeps the deleted status's name and type; its `id` there becomes `null`.
- Renaming a status renames it on every issue; the history keeps the name of each change's moment.
- Positions run `0…n-1`; moving one status shifts the others. A project has at most 50 statuses (`422 TOO_MANY_STATUSES`).

## Who may do what

| Who | May |
| --- | --- |
| `viewer` and above | read and list the project's issues |
| `member` and above | create and change issues, assign them |
| `maintainer` and above | change the project's statuses (`issue_status.manage`); agents never may |
| no role in the project, including the instance admin | nothing: the project and its issues answer `404`, like ones that do not exist |

## API

Schemas: `packages/contracts` (`issues.ts`, `issue-statuses.ts`, `issue-constants.ts`). All endpoints need a session; creation also needs the CSRF header and `Idempotency-Key` (see [Projects](projects.md#changing-data-safely)). `:projectId` is the project's key or UUID; `:issueRef` is the issue's key in any case (`VX-12`, `vx-12`), its UUID, or a key it had before it moved.

| Endpoint | What |
| --- | --- |
| `POST /api/projects/:projectId/issues` | `{ title, description?, statusId?, priority?, assigneeId? }` → `201 { issue }` (member) |
| `GET /api/projects/:projectId/issues` | `?status=<id>,<id>&statusType=started,unstarted&priority=urgent&assignee=me,none,<id>&creator=me,<id>&limit=50&before=<number>` → `{ issues, nextBefore }`, newest first; pass `nextBefore` as `before` for the next page (viewer). An issue matches any value of a filter and all the filters |
| `GET /api/projects/:projectId/issue-counts` | the same filters → `{ status, priority, assignee, creator }`, each `[{ id, count }]`: how many issues each value would show with the *other* filters as they are; a value without issues is not listed (viewer) |
| `GET /api/issues` | `?project=VX,CORE&department=ENG&statusType=started&priority=urgent&assignee=me,none,<id>&creator=me,<id>&text=login&sort=priority&limit=50&before=<issue id>` → `{ issues, nextBefore, people }`: every project the caller has a role in, newest first. An issue matches any value of a filter and all the filters; a project or department the caller has no role in matches nothing. `text` looks for words, or beginnings of words, in titles and descriptions; a key (`VX-12`) or a number finds that issue. `sort` is `created`, `updated`, `priority`, `status` or `title`, with `-` for the other way round; newest first (`-created`) pages by `before`, any other order by `offset` and `nextOffset` (up to 10 000). `people` is everyone with a role in those projects |
| `GET /api/issues/:issueRef` | `{ issue }` (viewer) |
| `PATCH /api/issues/:issueRef` | `{ title?, description?, statusId?, priority?, assigneeId?, expectedVersion }` → `{ issue }` (member) |
| `GET /api/issues/:issueRef/relations` | `{ relations: [{ id, type, issue: { id, key, title, status }, version, createdBy, createdAt }] }`, by type (viewer) |
| `POST /api/issues/:issueRef/relations` | `{ type, target }` → `201 { relation }` (member) |
| `DELETE /api/issues/:issueRef/relations/:relationId?expectedVersion=1` | `204` (member) |
| `GET /api/issues/:issueRef/history` | `{ history: [{ fromStatus, toStatus, changedBy, changedAt }] }`, oldest first; a status is `{ id, name, type }` as it was then, `id` `null` once deleted; `fromStatus` is `null` at creation (viewer) |
| `GET /api/projects/:projectId/issue-statuses` | `{ statuses: [{ id, projectId, name, type, color, position, isDefault, version }] }`, in order (viewer) |
| `POST /api/projects/:projectId/issue-statuses` | `{ name, type, color?, position? }` → `201 { status }`; without `position` it goes last (maintainer) |
| `PATCH /api/projects/:projectId/issue-statuses/:statusId` | `{ name?, type?, color?, position?, isDefault?: true, expectedVersion }` → `{ status }` (maintainer) |
| `DELETE /api/projects/:projectId/issue-statuses/:statusId?expectedVersion=1&moveTo=<statusId>` | `204` (maintainer) |

An issue in the answers carries both `id` and `key` (`VX-12`), with `projectId`, `projectKey` and `number`.

- Parallel creations in one project get distinct numbers in order; a failed creation gives its number back.
- The same `Idempotency-Key` through the project's key and through its UUID is one operation: the repeat returns the stored issue.
- A change needs the issue's current `expectedVersion`; if someone changed it meanwhile, the answer is `409 VERSION_CONFLICT` with `currentVersion`, and nothing is changed. Of two parallel changes at one version exactly one wins.
- `assigneeId`, on creation and on change, must be a person with a role in the issue's project (`422 ASSIGNEE_NOT_MEMBER` otherwise); `null` unassigns, or leaves a new issue unassigned.
- A new status is recorded in the history in the same transaction as the change; other fields are not (the audit log, VX-30, will cover them).
- Logs name issues by id only; titles and descriptions never reach them.

## Relations

An issue can **block** another (the other is **blocked by** it), **relate** to it, or **duplicate** it (the other is **duplicated by** it). `type` reads from the issue in the path: `VX-1` `blocks` `VX-2` is shown on VX-2 as `blocked_by` VX-1.

- Only issues of one project are related (`422 RELATION_OTHER_PROJECT`); cross-project relations come later. An issue the caller cannot see answers `404` like a missing one.
- Each relation is stored once: asking for the same one from the other issue, or the other way round, is `409 RELATION_EXISTS`; an issue is never related to itself (`422 RELATION_SELF`).
- `blocks` never forms a cycle, directly or through other issues (`422 RELATION_CYCLE`); parallel requests in one project take turns, so two of them cannot close a cycle together.
- Relations do not change; removing one needs its `version` and an `Idempotency-Key`. Deleting an issue removes its relations.

## Screens

- `/projects/VX/issues` — the issues of project VX as a dense list, grouped by status and newest first in each group; a group has its count, folds, and its "+" writes a new issue there. A row has the key, status (icon and word), title, priority, assignee, last change. The list follows [docs/ux.md §4](ux.md#4-lists-peek-and-detail): `J` / `K` move, `X` selects, `Enter` opens; selected keys can be copied. `S`, `P` and `A` change the status, the priority and the assignee of the selected issues, or of the one in focus: each at the version on screen, so one that someone changed meanwhile is not touched, shows its latest state and stays selected, and the bar says "2 changed, 1 conflict".
- The status filter is part of the address (`?status=<status id>,<status id>`), so a filtered view can be shared and reloaded and survives a rename; ids the project does not have are ignored. The chips are the project's statuses in its order. **Filter** (`F`) finds any value of any filter — status, priority, assignee, author — by words, with how many issues it would show; several values of a filter widen it, several filters narrow it, and all of them live in the address (`?priority=urgent&assignee=me`), for the list and the board alike.
- **Board** (`?view=board`, the **List / Board** switch or the command palette): a column per status of the project, in its order — the filtered ones, or all — loading up to 200 issues at once. Members move an issue by dragging its card, with `Shift` + `←` / `→` or `S` on a focused card, or with the status icon on the card (one press, no dragging, WCAG 2.5.7); `Ctrl` / `⌘` + `Z` undoes the last move. The card moves at once; the change carries the version on screen, and if someone changed the issue meanwhile it is not moved, the card shows the latest state and a message says so. Arrow keys move focus between cards.
- **New issue** (member and above): the button, `C` anywhere on the page, or *New issue in VX* in the command palette. The dialog asks for title, description, status and priority; `Enter` in the title or `Ctrl` / `⌘` + `Enter` creates. A retry after a lost answer reuses the idempotency key, so one issue is created. A viewer sees no create actions.
- A status shows everywhere as the icon of its type, tinted by its colour, and its name — in the list, on the board, in every status picker (new issue, issue page, card) and in the history — so colour is never the only cue. The `accent` colour draws with the theme's indicator, which keeps 3:1 in every theme.
- `/projects/VX` — **Issue statuses**: everyone with a role sees the project's statuses in order, with type and the default. Maintainers and owners change them in place: a click on a name renames it, the type and the colour open menus, **Add status** opens a line that puts each new status at the end of its type. A row moves by dragging its handle, with `Alt` + `↑` / `↓`, or from its menu, which also makes a status the default and deletes it: its issues, if any, move to the status chosen in the dialog (the default, unless changed). The default and the only status of type `done` cannot be deleted, and the dialog says what to do instead. Every change carries the version on screen; if someone changed the set meanwhile, the latest set is shown and the change is not applied.
- `/issues` in the sidebar — the issues of every project you have a role in, newest first (VX-129). Filters by project, department, status type, priority, assignee and author take several values each and live in the address (`?project=VX,CORE&status=started&assignee=me`); **Assigned to me** is one press. A filter with more than ten values has a search field. The column names above the list sort it (`?sort=priority`); the same one again turns the order round. **New issue** asks which project it goes to; with one project filtered, it starts with that one, and its board is a link away.
- The name of the project above a project's issues opens all your projects, by department, and switches to another's issues in place: the list or board view stays, the filters go.
- `/issues/VX-12` — the issue: title, description, status history and a side panel of properties. The address takes the key in any case, the UUID or an old key, and shows the current key.
  - The description is Markdown (CommonMark and GFM tables, strikethrough, task lists), rendered as data (VX-ADR-36): raw HTML shows as text, `javascript:` and `data:` links are dropped, images are not loaded (shown as links), links open in a new tab without a referrer and show their address on hover.
  - Members change status, priority and assignee from the side panel (`S`, `P`, `A`, or the command palette); a change is saved at once, at the version on screen. Title and description are edited in place (a click on them, or `E`; the description in [the editor](ux.md#the-editor); `Ctrl` / `⌘` + `Enter` saves, `Esc` cancels). A viewer sees the properties as text.
  - **Relations**: grouped by type, each with the other issue's status, key and title. Members add one by type and the other issue, found by words of its title or entered by key (**+** or `R`, also in the command palette), and remove one with its × button; refusals are plain sentences under the field.
  - If someone changed the issue meanwhile (`409 VERSION_CONFLICT`), nothing is saved and a dialog offers **Apply my change** (the same fields again, on the latest version) or **Show the latest** (the change is dropped).
