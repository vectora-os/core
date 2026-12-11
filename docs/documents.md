# Documents

> Status: VX-16, parts 1 and 2 of 3: documents, their versions, the REST API and the screens. Links to issues come next.

A document is Markdown that belongs to a project. Each change makes a new version, and no version is ever changed or lost. Decisions: VX-ADR-10 (Markdown as the format), VX-ADR-34 (keys).

## Keys

A document has a key such as `VX-DOC-7`: the project's key and a number that counts the project's documents from 1. Addresses take the key in any case, the UUID, or a key the document had before it moved.

## Versions

- Saving a document makes the next version, with its title, text, author and time. Saving what is already there makes none.
- **Restoring** an earlier version makes a new one with its title and text. What came in between stays in the history, and the new version says which one it brought back.
- The database refuses to change a version, whatever asks for it. When a person's account is deleted, their versions stay, without an author.
- The text is kept exactly as written, up to 100 000 characters. It is data, never instructions, and is sanitised when shown ([ux.md](ux.md)).

## Deleting

A deleted document answers like one that does not exist, but nothing of it is lost: **Deleted** in the list of documents shows it to those who may bring it back, with its key and every version. Its key is never given to another document. Deleting for good is not possible yet.

## On screen

- `/documents` — the documents of every project you have a role in, newest first; the filter by project is in the address (`?project=VX,CORE`). `C` writes a new one. **Deleted** (`?deleted=true`) brings documents back.
- `/documents/VX-DOC-7` — the document and its versions. `?version=2` shows an earlier one, which can be brought back but not edited. `E` edits the current one.
- **Writing:** a Markdown editor (CodeMirror 6, VX-ADR-10) and a preview. `Ctrl` / `⌘` + `Enter` saves; `Tab` leaves the editor. Leaving with something unsaved asks first. If someone saved another version meanwhile, nothing written is lost: you save yours as the next one, drop it, or go on writing.

## Who may do what

| Role in the project | May |
| --- | --- |
| `viewer` and above | read documents and every version |
| `member` and above | create, change, delete and bring them back |
| no role, including the instance admin | nothing: a document answers `404`, like one that does not exist |

## API

Schemas: `packages/contracts` (`documents.ts`). All endpoints need a session; changes also need the CSRF header and `Idempotency-Key`, and `expectedVersion`, the version you have seen (see [Projects](projects.md#changing-data-safely)). `:ref` is a key, a UUID or an old key.

| Endpoint | What |
| --- | --- |
| `GET /api/projects/:projectId/documents` | `?limit=50&before=<number>` → `{ documents, nextBefore }`, newest first, without texts |
| `POST /api/projects/:projectId/documents` | `{ title, body? }` → `201 { document }` (member) |
| `GET /api/documents` | `?project=VX,CORE&deleted=true&limit=50&before=<document id>` → `{ documents, nextBefore, people }`: every project with a role, or the deleted ones of the projects where you may write; `people` is everyone with a role in those projects |
| `GET /api/documents/:ref` | `{ document }` with its text |
| `PATCH /api/documents/:ref` | `{ title?, body?, expectedVersion }` → `{ document }` (member) |
| `DELETE /api/documents/:ref?expectedVersion=1` | `204` (member) |
| `POST /api/documents/:ref/undelete` | `{ expectedVersion }` → `{ document }` (member) |
| `GET /api/documents/:ref/versions` | `?limit=50&before=<version>` → `{ versions, nextBefore }`, newest first, without texts |
| `GET /api/documents/:ref/versions/:version` | `{ version }` with its text |
| `POST /api/documents/:ref/restore` | `{ version, expectedVersion }` → `{ document }` (member) |

Error codes: `DOCUMENT_NOT_FOUND`, `DOCUMENT_VERSION_NOT_FOUND`, `VERSION_CONFLICT` (with `currentVersion`) and those of every change. Logs name documents by id only.

## Not yet

- Deleting a document for good, and moving one to another project.
- Reading documents over MCP (VX-21) and finding them by their text (VX-20).
- Audit records (VX-30).
