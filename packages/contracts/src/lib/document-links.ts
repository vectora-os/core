// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { RelatedIssue } from './issue-relations.js';

/**
 * Links between a document and the issues it is about (VX-16), of one project. A link is seen from
 * both: `GET /api/documents/:documentRef/issues` and `GET /api/issues/:issueRef/documents`.
 */
export const DocumentLink = z.object({
  id: z.uuid(),
  document: z.object({
    id: z.uuid(),
    key: z.string().min(1),
    title: z.string().min(1),
  }),
  issue: RelatedIssue,
  /** Links do not change; the version guards removal (VX-ADR-33). */
  version: z.number().int().positive(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type DocumentLink = z.infer<typeof DocumentLink>;

/**
 * `POST /api/documents/:documentRef/issues` (member and above): `issue` is the issue's key (`VX-12`,
 * any case) or UUID. `DELETE /api/documents/:documentRef/issues/:linkId?expectedVersion=1` unlinks.
 */
export const CreateDocumentLinkRequest = z.object({
  issue: z.string().trim().min(1).max(64),
});
export type CreateDocumentLinkRequest = z.infer<
  typeof CreateDocumentLinkRequest
>;

export const DocumentLinkResponse = z.object({ link: DocumentLink });
export type DocumentLinkResponse = z.infer<typeof DocumentLinkResponse>;

/** In the order of the keys of what is linked. */
export const DocumentLinkListResponse = z.object({
  links: z.array(DocumentLink),
});
export type DocumentLinkListResponse = z.infer<typeof DocumentLinkListResponse>;
