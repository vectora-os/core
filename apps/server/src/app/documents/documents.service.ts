// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { authorize, projectScope, type UserPrincipal } from '@vectora-os/authz';
import {
  type AllDocumentsQuery,
  type AllDocumentsResponse,
  type CreateDocumentRequest,
  type Document,
  type DocumentListQuery,
  type DocumentListResponse,
  type DocumentSummary,
  type DocumentVersion,
  type DocumentVersionListResponse,
  type DocumentVersionSummary,
  formatObjectKey,
  isUuid,
  parseObjectKey,
  type RestoreDocumentRequest,
  type UndeleteDocumentRequest,
  type UpdateDocumentRequest,
} from '@vectora-os/contracts';
import {
  type Database,
  document,
  documentVersion,
  project,
} from '@vectora-os/db';
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Executor } from '../database/executor.js';
import { apiError } from '../http/api-error.js';
import { ensureAllowed } from '../http/ensure-allowed.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { ObjectKeysService } from '../object-keys/object-keys.service.js';
import { ProjectsService } from '../projects/projects.service.js';

/** What lists read: everything but the text. */
const SUMMARY = {
  id: document.id,
  projectId: document.projectId,
  projectKey: project.key,
  number: document.number,
  title: documentVersion.title,
  version: document.version,
  createdBy: document.createdBy,
  createdAt: document.createdAt,
  updatedBy: documentVersion.createdBy,
  updatedAt: documentVersion.createdAt,
  deletedAt: document.deletedAt,
};

type SummaryRow = Omit<
  DocumentSummary,
  'key' | 'createdAt' | 'updatedAt' | 'deletedAt'
> & {
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
};

function toSummary(row: SummaryRow): DocumentSummary {
  return {
    id: row.id,
    key: formatObjectKey({
      projectKey: row.projectKey,
      kind: 'document',
      number: row.number,
    }),
    projectId: row.projectId,
    projectKey: row.projectKey,
    number: row.number,
    title: row.title,
    version: row.version,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/** Documents that are there, and those that were deleted. */
export const LIVE = isNull(document.deletedAt);
export const DELETED = isNotNull(document.deletedAt);

/** The versions of a document, as its history lists them. */
const VERSION = {
  version: documentVersion.version,
  title: documentVersion.title,
  restoredFrom: documentVersion.restoredFrom,
  createdBy: documentVersion.createdBy,
  createdAt: documentVersion.createdAt,
};

const toVersion = (
  row: Omit<DocumentVersionSummary, 'createdAt'> & { createdAt: Date },
): DocumentVersionSummary => ({
  version: row.version,
  title: row.title,
  restoredFrom: row.restoredFrom,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
});

/**
 * The documents with these words in the title, each as the beginning of a word; all without words.
 * What is typed is only ever text: `%` and `_` are no wildcards.
 */
const titled = (text: string | undefined) => {
  if (text === undefined) return undefined;
  const words = and(
    ...text.split(/\s+/).map((word) => {
      const start = word.replace(/[\\%_]/g, '\\$&');
      return sql`' ' || ${documentVersion.title} ilike ${`% ${start}%`}`;
    }),
  );
  // One word may be the document's key (`VX-DOC-7`, any case) or its number.
  const key = /^(?:([a-z][a-z0-9]*)-doc-)?(\d{1,9})$/i.exec(text);
  if (!key?.[2]) return words;
  const number = eq(document.number, Number(key[2]));
  return or(
    words,
    key[1] ? and(eq(project.key, key[1].toUpperCase()), number) : number,
  );
};

/**
 * Documents module (VX-16): owns `document` and `document_version`. A document is found by key
 * (`VX-DOC-7`, any case), UUID or old key; each operation is authorized on its project
 * (`document.read`, `document.write`), and a forbidden document answers like a missing one. A change
 * adds a version; a version is never changed. A deleted document is like a missing one until it is
 * brought back.
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger('Documents');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(ObjectKeysService) private readonly keys: ObjectKeysService,
  ) {}

  /** Newest first; `nextBefore` continues below the last number of this page. */
  async list(
    principal: UserPrincipal,
    projectId: string,
    query: DocumentListQuery,
  ): Promise<DocumentListResponse> {
    ensureAllowed(
      authorize(principal, { action: 'document.read', projectId }),
      'PROJECT_NOT_FOUND',
    );
    const rows = await this.db
      .select(SUMMARY)
      .from(document)
      .innerJoin(project, eq(project.id, document.projectId))
      .innerJoin(documentVersion, this.current())
      .where(
        and(
          eq(document.projectId, projectId),
          isNull(document.deletedAt),
          query.before === undefined
            ? undefined
            : lt(document.number, query.before),
        ),
      )
      .orderBy(desc(document.number))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      documents: page.map(toSummary),
      nextBefore:
        rows.length > query.limit ? (page.at(-1)?.number ?? null) : null,
    };
  }

  /**
   * The documents of every project the caller can read, newest first: ids are UUIDv7, so they sort
   * by creation. Deleted ones are for those who may bring them back.
   */
  async listAll(
    principal: UserPrincipal,
    query: AllDocumentsQuery,
  ): Promise<AllDocumentsResponse> {
    const projects = (action: 'document.read' | 'document.write') => {
      const scope = projectScope(principal, action);
      // A user's scope is always a list; anything else shows nothing rather than all.
      return scope.kind === 'projects' ? scope.projectIds : [];
    };
    let projectIds = projects(
      query.deleted ? 'document.write' : 'document.read',
    );
    if (query.project.length > 0) {
      const found = await Promise.all(
        query.project.map((ref) => this.projects.resolveId(ref)),
      );
      projectIds = projectIds.filter((id) => found.includes(id));
    }
    const people = await this.projects.peopleOf(projects('document.read'));
    if (projectIds.length === 0) {
      return { documents: [], nextBefore: null, people };
    }
    const rows = await this.db
      .select(SUMMARY)
      .from(document)
      .innerJoin(project, eq(project.id, document.projectId))
      .innerJoin(documentVersion, this.current())
      .where(
        and(
          inArray(document.projectId, projectIds),
          query.deleted
            ? isNotNull(document.deletedAt)
            : isNull(document.deletedAt),
          titled(query.text),
          query.before === undefined
            ? undefined
            : lt(document.id, query.before.toLowerCase()),
        ),
      )
      .orderBy(desc(document.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      documents: page.map(toSummary),
      nextBefore: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      people,
    };
  }

  async get(principal: UserPrincipal, ref: string): Promise<Document> {
    return this.readable(principal, ref);
  }

  /**
   * The id for a key, UUID or old key, or `undefined`; no authorization (idempotency scope). Also of a
   * deleted document, so a repeat of its deletion finds the stored answer.
   */
  async idOf(ref: string): Promise<string | undefined> {
    return (
      (await this.find(ref, this.db)) ??
      (await this.find(ref, this.db, DELETED))
    )?.id;
  }

  async versions(
    principal: UserPrincipal,
    ref: string,
    query: DocumentListQuery,
  ): Promise<DocumentVersionListResponse> {
    const { id } = await this.readable(principal, ref);
    const rows = await this.db
      .select(VERSION)
      .from(documentVersion)
      .where(
        and(
          eq(documentVersion.documentId, id),
          query.before === undefined
            ? undefined
            : lt(documentVersion.version, query.before),
        ),
      )
      .orderBy(desc(documentVersion.version))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      versions: page.map(toVersion),
      nextBefore:
        rows.length > query.limit ? (page.at(-1)?.version ?? null) : null,
    };
  }

  async version(
    principal: UserPrincipal,
    ref: string,
    version: number,
  ): Promise<DocumentVersion> {
    const { id } = await this.readable(principal, ref);
    const row = await this.loadVersion(this.db, id, version);
    return { ...toVersion(row), body: row.body };
  }

  checkCanCreate(principal: UserPrincipal, projectId: string): void {
    ensureAllowed(
      authorize(principal, { action: 'document.write', projectId }),
      'PROJECT_NOT_FOUND',
    );
  }

  /** The document if the principal may change it; 404 and 403 otherwise. */
  async writable(
    principal: UserPrincipal,
    ref: string,
    db: Executor,
    which: SQL = LIVE,
  ): Promise<Document> {
    const found = await this.readable(principal, ref, db, which);
    ensureAllowed(
      authorize(principal, {
        action: 'document.write',
        projectId: found.projectId,
      }),
      'DOCUMENT_NOT_FOUND',
    );
    return found;
  }

  async create(
    tx: Tx,
    principal: UserPrincipal,
    projectId: string,
    input: CreateDocumentRequest,
  ): Promise<Document> {
    this.checkCanCreate(principal, projectId);
    if (!(await this.projects.find(projectId, tx))) {
      throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    }
    const number = await this.keys.allocate(tx, projectId, 'document');
    const [row] = await tx
      .insert(document)
      .values({ projectId, number, createdBy: principal.userId })
      .returning({ id: document.id });
    if (!row) throw new Error('document insert returned no row');
    await tx.insert(documentVersion).values({
      documentId: row.id,
      version: 1,
      title: input.title,
      body: input.body,
      createdBy: principal.userId,
    });
    // Ids only: titles and texts never go to logs.
    this.logger.log(
      `document ${row.id} created in project ${projectId} by user ${principal.userId}`,
    );
    return this.load(tx, row.id);
  }

  async update(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    input: UpdateDocumentRequest,
  ): Promise<Document> {
    const { id } = await this.writable(principal, ref, tx);
    const current = await this.lock(tx, id, input.expectedVersion);
    return this.save(tx, principal, current, {
      title: input.title ?? current.title,
      body: input.body ?? current.body,
      restoredFrom: null,
    });
  }

  /** The next version, with the title and text of an earlier one. */
  async restore(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    input: RestoreDocumentRequest,
  ): Promise<Document> {
    const { id } = await this.writable(principal, ref, tx);
    const current = await this.lock(tx, id, input.expectedVersion);
    const { title, body, version } = await this.loadVersion(
      tx,
      id,
      input.version,
    );
    return this.save(tx, principal, current, {
      title,
      body,
      restoredFrom: version,
    });
  }

  async delete(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    expectedVersion: number,
  ): Promise<void> {
    const { id } = await this.writable(principal, ref, tx);
    await this.lock(tx, id, expectedVersion);
    await tx
      .update(document)
      .set({ deletedAt: sql`now()`, deletedBy: principal.userId })
      .where(eq(document.id, id));
    this.logger.log(`document ${id} deleted by user ${principal.userId}`);
  }

  async undelete(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    input: UndeleteDocumentRequest,
  ): Promise<Document> {
    const { id } = await this.writable(principal, ref, tx, DELETED);
    await this.lock(tx, id, input.expectedVersion, DELETED);
    await tx
      .update(document)
      .set({ deletedAt: null, deletedBy: null })
      .where(eq(document.id, id));
    this.logger.log(`document ${id} brought back by user ${principal.userId}`);
    return this.load(tx, id);
  }

  /**
   * Adds a version to a locked document. One that says the same as the current adds nothing: the
   * history shows changes.
   */
  private async save(
    tx: Tx,
    principal: UserPrincipal,
    current: Document,
    next: { title: string; body: string; restoredFrom: number | null },
  ): Promise<Document> {
    if (next.title === current.title && next.body === current.body) {
      return current;
    }
    const version = current.version + 1;
    await tx.insert(documentVersion).values({
      documentId: current.id,
      version,
      ...next,
      createdBy: principal.userId,
    });
    await tx
      .update(document)
      .set({ version })
      .where(eq(document.id, current.id));
    this.logger.log(
      `document ${current.id} version ${version} by user ${principal.userId}` +
        (next.restoredFrom === null ? '' : `, from ${next.restoredFrom}`),
    );
    return this.load(tx, current.id);
  }

  /** Keeps others from changing the document until the transaction ends, at the version seen. */
  private async lock(
    tx: Tx,
    id: string,
    expectedVersion: number,
    which: SQL = LIVE,
  ): Promise<Document> {
    await tx
      .select({ id: document.id })
      .from(document)
      .where(eq(document.id, id))
      .for('no key update');
    const current = await this.load(tx, id, which);
    if (current.version !== expectedVersion) {
      throw apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
        extra: { currentVersion: current.version },
      });
    }
    return current;
  }

  private async load(
    db: Executor,
    id: string,
    which: SQL = LIVE,
  ): Promise<Document> {
    const found = await this.one(db, and(eq(document.id, id), which));
    if (!found) throw apiError(HttpStatus.NOT_FOUND, 'DOCUMENT_NOT_FOUND');
    return found;
  }

  private async loadVersion(db: Executor, id: string, version: number) {
    const [row] = await db
      .select({ ...VERSION, body: documentVersion.body })
      .from(documentVersion)
      .where(
        and(
          eq(documentVersion.documentId, id),
          eq(documentVersion.version, version),
        ),
      );
    if (!row) {
      throw apiError(HttpStatus.NOT_FOUND, 'DOCUMENT_VERSION_NOT_FOUND');
    }
    return row;
  }

  /** The document if the principal may read it; missing and forbidden both answer 404. */
  private async readable(
    principal: UserPrincipal,
    ref: string,
    db: Executor = this.db,
    which: SQL = LIVE,
  ): Promise<Document> {
    const found = await this.find(ref, db, which);
    if (
      !found ||
      !authorize(principal, {
        action: 'document.read',
        projectId: found.projectId,
      }).allowed
    ) {
      throw apiError(HttpStatus.NOT_FOUND, 'DOCUMENT_NOT_FOUND');
    }
    return found;
  }

  /** By key, UUID or old key. No authorization: callers authorize what they get. */
  private async find(
    ref: string,
    db: Executor,
    which: SQL = LIVE,
  ): Promise<Document | undefined> {
    const key = parseObjectKey(ref);
    if (key?.kind === 'document') {
      const hit = await this.one(
        db,
        and(
          eq(project.key, key.projectKey),
          eq(document.number, key.number),
          which,
        ),
      );
      if (hit) return hit;
      // Not current: maybe the key the document had before it moved (VX-ADR-34).
      const target = await this.keys.resolveAlias(ref, 'document', db);
      return target
        ? this.one(db, and(eq(document.id, target), which))
        : undefined;
    }
    return isUuid(ref)
      ? this.one(db, and(eq(document.id, ref.toLowerCase()), which))
      : undefined;
  }

  /** A document with the title and text of its current version. */
  private async one(
    db: Executor,
    where: SQL | undefined,
  ): Promise<Document | undefined> {
    const [row] = await db
      .select({ ...SUMMARY, body: documentVersion.body })
      .from(document)
      .innerJoin(project, eq(project.id, document.projectId))
      .innerJoin(documentVersion, this.current())
      .where(where)
      .limit(1);
    return row && { ...toSummary(row), body: row.body };
  }

  private current(): SQL | undefined {
    return and(
      eq(documentVersion.documentId, document.id),
      eq(documentVersion.version, document.version),
    );
  }
}
