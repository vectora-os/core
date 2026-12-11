// SPDX-License-Identifier: AGPL-3.0-only
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { UserPrincipal } from '@vectora-os/authz';
import {
  type CreateDocumentLinkRequest,
  type DocumentLink,
  formatObjectKey,
} from '@vectora-os/contracts';
import {
  type Database,
  document,
  documentIssue,
  documentVersion,
  issue,
  issueStatus,
  project,
} from '@vectora-os/db';
import { and, asc, eq, type SQL } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Executor } from '../database/executor.js';
import { apiError } from '../http/api-error.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { IssuesService } from '../issues/issues.service.js';
import { toStatusRef } from '../issues/statuses.service.js';
import { DocumentsService, LIVE } from './documents.service.js';

/**
 * Links between documents and issues (VX-16): owns `document_issue`. Both ends are in one project,
 * so whoever may read one may read the other; a deleted document's links are out of sight with it.
 */
@Injectable()
export class DocumentLinksService {
  private readonly logger = new Logger('Documents');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    @Inject(IssuesService) private readonly issues: IssuesService,
  ) {}

  async ofDocument(
    principal: UserPrincipal,
    ref: string,
  ): Promise<DocumentLink[]> {
    const { id } = await this.documents.get(principal, ref);
    return this.select(this.db, eq(documentIssue.documentId, id));
  }

  async ofIssue(
    principal: UserPrincipal,
    ref: string,
  ): Promise<DocumentLink[]> {
    const { row } = await this.issues.readable(principal, ref);
    return this.select(this.db, eq(documentIssue.issueId, row.id));
  }

  async add(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    input: CreateDocumentLinkRequest,
  ): Promise<DocumentLink> {
    const target = await this.documents.writable(principal, ref, tx);
    const { row } = await this.issues.writable(principal, input.issue, tx);
    if (row.projectId !== target.projectId) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'LINK_OTHER_PROJECT');
    }
    const [inserted] = await tx
      .insert(documentIssue)
      .values({
        documentId: target.id,
        issueId: row.id,
        createdBy: principal.userId,
      })
      .onConflictDoNothing()
      .returning({ id: documentIssue.id });
    if (!inserted) throw apiError(HttpStatus.CONFLICT, 'LINK_EXISTS');
    this.logger.log(
      `document ${target.id} linked to issue ${row.id} by user ${principal.userId}`,
    );
    const [link] = await this.select(tx, eq(documentIssue.id, inserted.id));
    if (!link) throw new Error('link insert not readable');
    return link;
  }

  async remove(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    linkId: string,
    expectedVersion: number,
  ): Promise<void> {
    const { id } = await this.documents.writable(principal, ref, tx);
    const ofThisDocument = and(
      eq(documentIssue.id, linkId),
      eq(documentIssue.documentId, id),
    );
    const [deleted] = await tx
      .delete(documentIssue)
      .where(and(ofThisDocument, eq(documentIssue.version, expectedVersion)))
      .returning({ issueId: documentIssue.issueId });
    if (deleted) {
      this.logger.log(
        `document ${id} unlinked from issue ${deleted.issueId} by user ${principal.userId}`,
      );
      return;
    }
    const [current] = await tx
      .select({ version: documentIssue.version })
      .from(documentIssue)
      .where(ofThisDocument);
    if (!current) throw apiError(HttpStatus.NOT_FOUND, 'LINK_NOT_FOUND');
    throw apiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', {
      extra: { currentVersion: current.version },
    });
  }

  private async select(db: Executor, where: SQL): Promise<DocumentLink[]> {
    const rows = await db
      .select({
        link: documentIssue,
        document: { id: document.id, number: document.number },
        title: documentVersion.title,
        issue: { id: issue.id, number: issue.number, title: issue.title },
        status: issueStatus,
        projectKey: project.key,
      })
      .from(documentIssue)
      .innerJoin(document, eq(document.id, documentIssue.documentId))
      .innerJoin(
        documentVersion,
        and(
          eq(documentVersion.documentId, document.id),
          eq(documentVersion.version, document.version),
        ),
      )
      .innerJoin(issue, eq(issue.id, documentIssue.issueId))
      .innerJoin(issueStatus, eq(issueStatus.id, issue.statusId))
      .innerJoin(project, eq(project.id, document.projectId))
      .where(and(where, LIVE))
      .orderBy(asc(issue.number), asc(document.number));
    return rows.map(({ projectKey, ...row }) => ({
      id: row.link.id,
      document: {
        id: row.document.id,
        key: formatObjectKey({
          projectKey,
          kind: 'document',
          number: row.document.number,
        }),
        title: row.title,
      },
      issue: {
        id: row.issue.id,
        key: formatObjectKey({
          projectKey,
          kind: 'issue',
          number: row.issue.number,
        }),
        title: row.issue.title,
        status: toStatusRef(row.status),
      },
      version: row.link.version,
      createdBy: row.link.createdBy,
      createdAt: row.link.createdAt.toISOString(),
    }));
  }
}
