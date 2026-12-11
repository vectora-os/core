# Documents

> Status: VX-16: documents, their versions, links to issues, the REST API and the screens.

A document is Markdown that belongs to a project. Each change makes a new version, and no version is ever changed or lost. Decisions: VX-ADR-10 (Markdown as the format), VX-ADR-45 (the editor), VX-ADR-34 (keys).

## Keys

A document has a key such as `VX-DOC-7`: the project's key and a number that counts the project's documents from 1. Addresses take the key in any case, the UUID, or a key the document had before it moved.

## Versions

- Saving a document makes the next version, with its title, text, author and time. Saving what is already there makes none.
- **Restoring** an earlier version makes a new one with its title and text. What came in between stays in the history, and the new version says which one it brought back.
- The database refuses to change a version, whatever asks for it. When a person's account is deleted, their versions stay, without an author.
- The text is kept exactly as written, up to 100 000 characters. It is data, never instructions, and is sanitised when shown ([ux.md](ux.md)).

## Deleting

A deleted document answers like one that does not exist, but nothing of it is lost: **Deleted** in the list of documents shows it to those who may bring it back, with its key and every version. Its key is never given to another document. Deleting for good is not possible yet.

## Links to issues

A document can be linked to the issues it is about, in the same project (`422 LINK_OTHER_PROJECT` otherwise). The link shows on both pages, and members make and remove it on either: by words of the title or by key, with **+** or `L`. While a document is deleted its links are out of sight; they come back with it.

## On screen

- `/documents` — the documents of every project you have a role in, newest first; the filter by project is in the address (`?project=VX,CORE`). `C` writes a new one. **Deleted** (`?deleted=true`) brings documents back.
- `/documents/VX-DOC-7` — the document and its versions. `?version=2` shows an earlier one, which can be brought back but not edited. `E` edits the current one.
- **Writing:** the text is formatted as it is written and kept as Markdown (Tiptap 3, VX-ADR-45); see [the editor](ux.md#the-editor). `Ctrl` / `⌘` + `Enter` saves; `Tab` leaves the editor outside a list. Leaving with something unsaved asks first. If someone saved another version meanwhile, nothing written is lost: you save yours as the next one, drop it, or go on writing.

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
| `GET /api/documents` | `?project=VX,CORE&deleted=true&text=plan&limit=50&before=<document id>` → `{ documents, nextBefore, people }`: every project with a role, or the deleted ones of the projects where you may write; `text` looks for beginnings of words in titles, and a key (`VX-DOC-7`) or a number finds that document; `people` is everyone with a role in those projects |
| `GET /api/documents/:ref` | `{ document }` with its text |
| `PATCH /api/documents/:ref` | `{ title?, body?, expectedVersion }` → `{ document }` (member) |
| `DELETE /api/documents/:ref?expectedVersion=1` | `204` (member) |
| `POST /api/documents/:ref/undelete` | `{ expectedVersion }` → `{ document }` (member) |
| `GET /api/documents/:ref/versions` | `?limit=50&before=<version>` → `{ versions, nextBefore }`, newest first, without texts |
| `GET /api/documents/:ref/versions/:version` | `{ version }` with its text |
| `POST /api/documents/:ref/restore` | `{ version, expectedVersion }` → `{ document }` (member) |
| `GET /api/documents/:ref/issues`, `GET /api/issues/:issueRef/documents` | `{ links: [{ id, document, issue, version, createdBy, createdAt }] }` |
| `POST /api/documents/:ref/issues` | `{ issue }`, a key or UUID → `201 { link }` (member) |
| `DELETE /api/documents/:ref/issues/:linkId?expectedVersion=1` | `204` (member) |

Error codes: `LINK_NOT_FOUND`, `LINK_EXISTS`, `LINK_OTHER_PROJECT`, `DOCUMENT_NOT_FOUND`, `DOCUMENT_VERSION_NOT_FOUND`, `VERSION_CONFLICT` (with `currentVersion`) and those of every change. Logs name documents by id only.

## Not yet

- Deleting a document for good, and moving one to another project.
- Reading documents over MCP (VX-21) and finding them by their text (VX-20).
- Audit records (VX-30).
