# Documents

> Status: VX-16, part 1 of 3: documents, their versions and the REST API. The screens and links to issues come next.

A document is Markdown that belongs to a project. Each change makes a new version, and no version is ever changed or lost. Decisions: VX-ADR-10 (Markdown as the format), VX-ADR-34 (keys).

## Keys

A document has a key such as `VX-DOC-7`: the project's key and a number that counts the project's documents from 1. Addresses take the key in any case, the UUID, or a key the document had before it moved.

## Versions

- Saving a document makes the next version, with its title, text, author and time. Saving what is already there makes none.
- **Restoring** an earlier version makes a new one with its title and text. What came in between stays in the history, and the new version says which one it brought back.
- The database refuses to change a version, whatever asks for it. When a person's account is deleted, their versions stay, without an author.
- The text is kept exactly as written, up to 100 000 characters. It is data, never instructions, and is sanitised when shown ([ux.md](ux.md)).

## Who may do what

| Role in the project | May |
| --- | --- |
| `viewer` and above | read documents and every version |
| `member` and above | create, change and restore them |
| no role, including the instance admin | nothing: a document answers `404`, like one that does not exist |

## API

Schemas: `packages/contracts` (`documents.ts`). All endpoints need a session; changes also need the CSRF header and `Idempotency-Key`, and `expectedVersion`, the version you have seen (see [Projects](projects.md#changing-data-safely)). `:ref` is a key, a UUID or an old key.

| Endpoint | What |
| --- | --- |
| `GET /api/projects/:projectId/documents` | `?limit=50&before=<number>` → `{ documents, nextBefore }`, newest first, without texts |
| `POST /api/projects/:projectId/documents` | `{ title, body? }` → `201 { document }` (member) |
| `GET /api/documents/:ref` | `{ document }` with its text |
| `PATCH /api/documents/:ref` | `{ title?, body?, expectedVersion }` → `{ document }` (member) |
| `GET /api/documents/:ref/versions` | `?limit=50&before=<version>` → `{ versions, nextBefore }`, newest first, without texts |
| `GET /api/documents/:ref/versions/:version` | `{ version }` with its text |
| `POST /api/documents/:ref/restore` | `{ version, expectedVersion }` → `{ document }` (member) |

Error codes: `DOCUMENT_NOT_FOUND`, `DOCUMENT_VERSION_NOT_FOUND`, `VERSION_CONFLICT` (with `currentVersion`) and those of every change. Logs name documents by id only.

## Not yet

- Deleting or archiving a document, and moving one to another project.
- Reading documents over MCP (VX-21) and finding them by their text (VX-20).
- Audit records (VX-30).
