// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import {
  DOCUMENT_BODY_MAX_LENGTH,
  DOCUMENT_PAGE_SIZE,
  DOCUMENT_PAGE_SIZE_MAX,
  DOCUMENT_TITLE_MAX_LENGTH,
} from './document-constants.js';
import type { ValidationCode } from './error-codes.js';
import { ExpectedVersion } from './projects.js';
import { commaList, KeyOrId, SearchText } from './query.js';

/**
 * Documents (VX-16, VX-ADR-10): Markdown with immutable versions. A document has a UUID inside and a
 * key outside (`VX-DOC-7`, VX-ADR-34). Every change makes the next version and none is ever changed,
 * so `version` is both what a change must expect and the number of the version on screen.
 */

export const DocumentTitle = z
  .string()
  .trim()
  .min(1)
  .max(DOCUMENT_TITLE_MAX_LENGTH);

/**
 * Markdown, kept as written: spaces and line ends mean something in it. Rendered as data, never as
 * instructions (prompt injection) and sanitised (XSS).
 */
export const DocumentBody = z
  .string()
  .max(DOCUMENT_BODY_MAX_LENGTH)
  // The one character Postgres cannot keep in a text.
  .refine((body) => !body.includes('\0'), {
    message: 'INVALID' satisfies ValidationCode,
  });

/** A document in a list: without its text. */
export const DocumentSummary = z.object({
  id: z.uuid(),
  /** `VX-DOC-7`. */
  key: z.string().min(1),
  projectId: z.uuid(),
  projectKey: z.string().min(1),
  number: z.number().int().positive(),
  title: z.string().min(1),
  /** The current version. */
  version: z.number().int().positive(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  /** Who made the current version, and when. */
  updatedBy: z.uuid().nullable(),
  updatedAt: z.iso.datetime(),
  /** When it was deleted; only a list of deleted documents has such. */
  deletedAt: z.iso.datetime().nullable(),
});
export type DocumentSummary = z.infer<typeof DocumentSummary>;

export const Document = DocumentSummary.extend({ body: z.string() });
export type Document = z.infer<typeof Document>;

/** `POST /api/projects/:projectId/documents` (member and above). */
export const CreateDocumentRequest = z.object({
  title: DocumentTitle,
  body: DocumentBody.default(''),
});
export type CreateDocumentRequest = z.infer<typeof CreateDocumentRequest>;

/** `PATCH /api/documents/:documentRef` (member and above): makes the next version. */
export const UpdateDocumentRequest = z
  .object({
    title: DocumentTitle.optional(),
    body: DocumentBody.optional(),
    expectedVersion: ExpectedVersion,
  })
  .refine((r) => r.title !== undefined || r.body !== undefined, {
    message: 'NOTHING_TO_CHANGE' satisfies ValidationCode,
  });
export type UpdateDocumentRequest = z.infer<typeof UpdateDocumentRequest>;

/**
 * `POST /api/documents/:documentRef/restore` (member and above): makes the next version, with the
 * title and text of an earlier one. Nothing in between is lost.
 */
export const RestoreDocumentRequest = z.object({
  version: z.number().int().positive(),
  expectedVersion: ExpectedVersion,
});
export type RestoreDocumentRequest = z.infer<typeof RestoreDocumentRequest>;

/**
 * `GET /api/projects/:projectId/documents` and `GET /api/documents/:documentRef/versions`: newest
 * first. `before` is `nextBefore` of the previous page.
 */
export const DocumentListQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(DOCUMENT_PAGE_SIZE_MAX)
    .default(DOCUMENT_PAGE_SIZE),
  before: z.coerce.number().int().positive().optional(),
});
export type DocumentListQuery = z.infer<typeof DocumentListQuery>;

export const DocumentResponse = z.object({ document: Document });
export type DocumentResponse = z.infer<typeof DocumentResponse>;

const NextBefore = z.number().int().positive().nullable();

export const DocumentListResponse = z.object({
  documents: z.array(DocumentSummary),
  /** Pass as `before` for the next page; `null` on the last one. */
  nextBefore: NextBefore,
});
export type DocumentListResponse = z.infer<typeof DocumentListResponse>;

/**
 * `GET /api/documents`: the documents of every project the caller has a role in, newest first.
 * `project` is one project or several separated by commas, by key or UUID; one the caller cannot see
 * matches nothing. `deleted=true` lists the deleted ones instead, of the projects where the caller
 * may bring them back (member and above). `text` looks in titles, and a
 * document's key or number finds it. `before` is `nextBefore` of the previous page.
 */
export const AllDocumentsQuery = z.object({
  project: commaList(KeyOrId),
  deleted: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  text: SearchText,
  limit: DocumentListQuery.shape.limit,
  before: z.uuid().optional(),
});
export type AllDocumentsQuery = z.infer<typeof AllDocumentsQuery>;

export const AllDocumentsResponse = z.object({
  documents: z.array(DocumentSummary),
  /** Pass as `before` for the next page; `null` on the last one. */
  nextBefore: z.uuid().nullable(),
  /** Everyone with a role in any of the caller's projects: names for the authors. */
  people: z.array(z.object({ userId: z.uuid(), email: z.string() })),
});
export type AllDocumentsResponse = z.infer<typeof AllDocumentsResponse>;

/**
 * `POST /api/documents/:documentRef/undelete` (member and above): brings a deleted document back.
 * `DELETE /api/documents/:documentRef?expectedVersion=1` deletes it. A deleted document answers like
 * one that does not exist, and keeps its key and versions.
 */
export const UndeleteDocumentRequest = z.object({
  expectedVersion: ExpectedVersion,
});
export type UndeleteDocumentRequest = z.infer<typeof UndeleteDocumentRequest>;

/** A version in the history: without its text. */
export const DocumentVersionSummary = z.object({
  version: z.number().int().positive(),
  title: z.string().min(1),
  /** The earlier version this one brought back, if it did. */
  restoredFrom: z.number().int().positive().nullable(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type DocumentVersionSummary = z.infer<typeof DocumentVersionSummary>;

export const DocumentVersion = DocumentVersionSummary.extend({
  body: z.string(),
});
export type DocumentVersion = z.infer<typeof DocumentVersion>;

export const DocumentVersionListResponse = z.object({
  versions: z.array(DocumentVersionSummary),
  nextBefore: NextBefore,
});
export type DocumentVersionListResponse = z.infer<
  typeof DocumentVersionListResponse
>;

/** `GET /api/documents/:documentRef/versions/:version`. */
export const DocumentVersionResponse = z.object({ version: DocumentVersion });
export type DocumentVersionResponse = z.infer<typeof DocumentVersionResponse>;
