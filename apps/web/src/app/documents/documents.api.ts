// SPDX-License-Identifier: AGPL-3.0-only
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  type AllDocumentsResponse,
  type CreateDocumentLinkRequest,
  type CreateDocumentRequest,
  type Document,
  type DocumentLink,
  type DocumentSummary,
  type DocumentVersion,
  type DocumentVersionListResponse,
  type DocumentVersionSummary,
  IDEMPOTENCY_KEY_HEADER,
  type RestoreDocumentRequest,
  type UndeleteDocumentRequest,
  type UpdateDocumentRequest,
} from '@vectora-os/contracts';
import { firstValueFrom } from 'rxjs';
import { statusRef } from '../issues/issues.api';

const API = '/api/documents';

const isString = (v: unknown): v is string => typeof v === 'string';
const isNullableString = (v: unknown): v is string | null =>
  v === null || isString(v);
const isPositive = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0;
const isNullablePositive = (v: unknown): v is number | null =>
  v === null || isPositive(v);

const unexpected = () => new Error('Unexpected documents response');

/**
 * A document from a response, with only the contract's fields. Types come from `packages/contracts`;
 * the zod schemas stay out of the browser bundle, so the shape is checked by hand.
 */
export function summary(value: unknown): DocumentSummary {
  const d = value as Partial<DocumentSummary> | null;
  if (
    !isString(d?.id) ||
    !isString(d.key) ||
    !isString(d.projectId) ||
    !isString(d.projectKey) ||
    !isPositive(d.number) ||
    !isString(d.title) ||
    !isPositive(d.version) ||
    !isNullableString(d.createdBy) ||
    !isString(d.createdAt) ||
    !isNullableString(d.updatedBy) ||
    !isString(d.updatedAt) ||
    !isNullableString(d.deletedAt)
  ) {
    throw unexpected();
  }
  return {
    id: d.id,
    key: d.key,
    projectId: d.projectId,
    projectKey: d.projectKey,
    number: d.number,
    title: d.title,
    version: d.version,
    createdBy: d.createdBy,
    createdAt: d.createdAt,
    updatedBy: d.updatedBy,
    updatedAt: d.updatedAt,
    deletedAt: d.deletedAt,
  };
}

function body(value: unknown): string {
  const text = (value as { body?: unknown } | null)?.body;
  if (!isString(text)) throw unexpected();
  return text;
}

function document(response: unknown): Document {
  const value = (response as { document?: unknown } | null)?.document;
  return { ...summary(value), body: body(value) };
}

function versionSummary(value: unknown): DocumentVersionSummary {
  const v = value as Partial<DocumentVersionSummary> | null;
  if (
    !isPositive(v?.version) ||
    !isString(v.title) ||
    !isNullablePositive(v.restoredFrom) ||
    !isNullableString(v.createdBy) ||
    !isString(v.createdAt)
  ) {
    throw unexpected();
  }
  return {
    version: v.version,
    title: v.title,
    restoredFrom: v.restoredFrom,
    createdBy: v.createdBy,
    createdAt: v.createdAt,
  };
}

function linked(value: unknown): { id: string; key: string; title: string } {
  const v = value as { id?: unknown; key?: unknown; title?: unknown } | null;
  if (!isString(v?.id) || !isString(v.key) || !isString(v.title)) {
    throw unexpected();
  }
  return { id: v.id, key: v.key, title: v.title };
}

function documentLink(value: unknown): DocumentLink {
  const l = value as Partial<DocumentLink> | null;
  if (
    !isString(l?.id) ||
    !isPositive(l.version) ||
    !isNullableString(l.createdBy) ||
    !isString(l.createdAt)
  ) {
    throw unexpected();
  }
  return {
    id: l.id,
    document: linked(l.document),
    issue: { ...linked(l.issue), status: statusRef(l.issue?.status) },
    version: l.version,
    createdBy: l.createdBy,
    createdAt: l.createdAt,
  };
}

/** What a person writes. */
export interface DocumentText {
  readonly title: string;
  readonly body: string;
}

export interface DocumentFilters {
  /** Project keys; none lets every project through. */
  readonly project: readonly string[];
  /** The deleted ones instead. */
  readonly deleted: boolean;
}

/** Documents REST API (VX-16), sessions only; CSRF comes from `withXsrfConfiguration`. */
@Injectable({ providedIn: 'root' })
export class DocumentsApi {
  private readonly http = inject(HttpClient);

  /** The documents of every project the user has a role in, newest first. */
  async listAll(
    filters: DocumentFilters,
    before?: string,
    text?: string,
  ): Promise<AllDocumentsResponse> {
    let params = new HttpParams();
    if (filters.project.length > 0) {
      params = params.set('project', filters.project.join(','));
    }
    if (text) params = params.set('text', text);
    if (filters.deleted) params = params.set('deleted', 'true');
    if (before !== undefined) params = params.set('before', before);
    const reply = (await firstValueFrom(
      this.http.get(API, { params }),
    )) as Partial<Record<keyof AllDocumentsResponse, unknown>> | null;
    if (
      !Array.isArray(reply?.documents) ||
      !isNullableString(reply.nextBefore) ||
      !Array.isArray(reply.people)
    ) {
      throw unexpected();
    }
    return {
      documents: reply.documents.map(summary),
      nextBefore: reply.nextBefore,
      people: reply.people.map((value: unknown) => {
        const p = value as { userId?: unknown; email?: unknown } | null;
        if (!isString(p?.userId) || !isString(p.email)) throw unexpected();
        return { userId: p.userId, email: p.email };
      }),
    };
  }

  /** By key in any case, UUID or an old key; the answer carries the current key. */
  async get(ref: string): Promise<Document> {
    return document(await firstValueFrom(this.http.get(this.url(ref))));
  }

  async create(
    project: string,
    request: CreateDocumentRequest,
    key: string,
  ): Promise<Document> {
    return document(
      await firstValueFrom(
        this.http.post(
          `/api/projects/${encodeURIComponent(project)}/documents`,
          request,
          this.keyed(key),
        ),
      ),
    );
  }

  async update(
    ref: string,
    request: UpdateDocumentRequest,
    key: string,
  ): Promise<Document> {
    return document(
      await firstValueFrom(
        this.http.patch(this.url(ref), request, this.keyed(key)),
      ),
    );
  }

  async delete(
    ref: string,
    expectedVersion: number,
    key: string,
  ): Promise<void> {
    await firstValueFrom(
      this.http.delete(this.url(ref), {
        ...this.keyed(key),
        params: new HttpParams().set('expectedVersion', expectedVersion),
      }),
    );
  }

  /** Brings a deleted document back. */
  async undelete(
    ref: string,
    request: UndeleteDocumentRequest,
    key: string,
  ): Promise<Document> {
    return this.post(`${this.url(ref)}/undelete`, request, key);
  }

  /** Makes the next version with the title and text of an earlier one. */
  async restore(
    ref: string,
    request: RestoreDocumentRequest,
    key: string,
  ): Promise<Document> {
    return this.post(`${this.url(ref)}/restore`, request, key);
  }

  /** A page of versions, newest first. */
  async versions(
    ref: string,
    before?: number,
  ): Promise<DocumentVersionListResponse> {
    const params =
      before === undefined ? undefined : new HttpParams().set('before', before);
    const reply = (await firstValueFrom(
      this.http.get(`${this.url(ref)}/versions`, { params }),
    )) as { versions?: unknown; nextBefore?: unknown } | null;
    if (
      !Array.isArray(reply?.versions) ||
      !isNullablePositive(reply.nextBefore)
    ) {
      throw unexpected();
    }
    return {
      versions: reply.versions.map(versionSummary),
      nextBefore: reply.nextBefore,
    };
  }

  async version(ref: string, version: number): Promise<DocumentVersion> {
    const reply = (await firstValueFrom(
      this.http.get(`${this.url(ref)}/versions/${version}`),
    )) as { version?: unknown } | null;
    return { ...versionSummary(reply?.version), body: body(reply?.version) };
  }

  /** The issues a document is linked to. */
  issuesOf(documentRef: string): Promise<DocumentLink[]> {
    return this.links(`${this.url(documentRef)}/issues`);
  }

  /** The documents an issue is linked to. */
  documentsOf(issueRef: string): Promise<DocumentLink[]> {
    return this.links(`/api/issues/${encodeURIComponent(issueRef)}/documents`);
  }

  async link(
    documentRef: string,
    request: CreateDocumentLinkRequest,
    key: string,
  ): Promise<DocumentLink> {
    const reply = (await firstValueFrom(
      this.http.post(
        `${this.url(documentRef)}/issues`,
        request,
        this.keyed(key),
      ),
    )) as { link?: unknown } | null;
    return documentLink(reply?.link);
  }

  async unlink(
    documentRef: string,
    linkId: string,
    expectedVersion: number,
    key: string,
  ): Promise<void> {
    await firstValueFrom(
      this.http.delete(
        `${this.url(documentRef)}/issues/${encodeURIComponent(linkId)}`,
        {
          ...this.keyed(key),
          params: new HttpParams().set('expectedVersion', expectedVersion),
        },
      ),
    );
  }

  private async links(url: string): Promise<DocumentLink[]> {
    const reply = (await firstValueFrom(this.http.get(url))) as {
      links?: unknown;
    } | null;
    if (!Array.isArray(reply?.links)) throw unexpected();
    return reply.links.map(documentLink);
  }

  private async post(
    url: string,
    request: object,
    key: string,
  ): Promise<Document> {
    return document(
      await firstValueFrom(this.http.post(url, request, this.keyed(key))),
    );
  }

  private url(ref: string): string {
    return `${API}/${encodeURIComponent(ref)}`;
  }

  private keyed(key: string) {
    return { headers: new HttpHeaders({ [IDEMPOTENCY_KEY_HEADER]: key }) };
  }
}
