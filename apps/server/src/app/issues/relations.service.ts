// SPDX-License-Identifier: AGPL-3.0-only
import {
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { authorize, type UserPrincipal } from '@vectora-os/authz';
import {
  ISSUE_RELATION_TYPES,
  type CreateIssueRelationRequest,
  type IssueRelation,
  type IssueRelationType,
} from '@vectora-os/contracts';
import {
  type Database,
  issue,
  issueRelation,
  issueStatus,
  project,
} from '@vectora-os/db';
import { and, eq, or, sql } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Executor } from '../database/executor.js';
import type { Tx } from '../idempotency/idempotency.service.js';
import { ensureAllowed } from './access.js';
import { IssuesService } from './issues.service.js';
import { toStatusRef } from './statuses.service.js';

type StoredType = 'blocks' | 'relates' | 'duplicates';

/**
 * How a relation requested from one issue is stored: `blocked_by` and `duplicated_by` turn around,
 * `relates` puts the smaller id first (VX-125, migration 0005).
 */
export function toStored(
  type: IssueRelationType,
  self: string,
  other: string,
): { type: StoredType; from: string; to: string } {
  switch (type) {
    case 'blocks':
    case 'duplicates':
      return { type, from: self, to: other };
    case 'blocked_by':
      return { type: 'blocks', from: other, to: self };
    case 'duplicated_by':
      return { type: 'duplicates', from: other, to: self };
    case 'relates':
      return self < other
        ? { type, from: self, to: other }
        : { type, from: other, to: self };
  }
}

/** A stored relation as seen from `self`. */
export function fromStored(
  type: StoredType,
  from: string,
  self: string,
): IssueRelationType {
  if (type === 'relates' || from === self) return type;
  return type === 'blocks' ? 'blocked_by' : 'duplicated_by';
}

function unprocessable(code: string, message: string): never {
  throw new UnprocessableEntityException({
    statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
    error: 'Unprocessable Entity',
    code,
    message,
  });
}

/**
 * Relations between issues of one project (VX-125): the Issues module owns `issue_relation`. Reading
 * needs `issue.read` on the issue, adding and removing `issue.write`; the other issue must be
 * readable too and in the same project, else it answers like a missing issue.
 */
@Injectable()
export class IssueRelationsService {
  private readonly logger = new Logger('IssueRelations');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(IssuesService) private readonly issues: IssuesService,
  ) {}

  async list(principal: UserPrincipal, ref: string): Promise<IssueRelation[]> {
    const { row } = await this.issues.readable(principal, ref);
    return this.relationsOf(row.id);
  }

  async add(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    input: CreateIssueRelationRequest,
  ): Promise<IssueRelation> {
    const { row: self } = await this.issues.readable(principal, ref, tx);
    ensureAllowed(
      authorize(principal, {
        action: 'issue.write',
        projectId: self.projectId,
      }),
      'Issue',
    );
    const { row: other } = await this.issues.readable(
      principal,
      input.target,
      tx,
    );
    if (other.projectId !== self.projectId) {
      unprocessable(
        'RELATION_OTHER_PROJECT',
        'Issues can be related only within one project',
      );
    }
    if (other.id === self.id) {
      unprocessable('RELATION_SELF', 'An issue cannot be related to itself');
    }
    const stored = toStored(input.type, self.id, other.id);
    // One writer of `blocks` per project at a time, so two requests cannot close a cycle together.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`issue_relation:${self.projectId}`}, 0))`,
    );
    if (
      stored.type === 'blocks' &&
      (await this.blocks(tx, stored.to, stored.from))
    ) {
      unprocessable(
        'RELATION_CYCLE',
        'This would make the issues block each other',
      );
    }
    const [inserted] = await tx
      .insert(issueRelation)
      .values({
        fromIssueId: stored.from,
        toIssueId: stored.to,
        type: stored.type,
        createdBy: principal.userId,
      })
      .onConflictDoNothing()
      .returning();
    if (!inserted) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        code: 'RELATION_EXISTS',
        message: 'These issues already have this relation',
      });
    }
    // Ids only: titles never go to logs.
    this.logger.log(
      `relation ${inserted.id} (${stored.type}) added by user ${principal.userId}`,
    );
    const [relation] = (await this.relationsOf(self.id, tx)).filter(
      (r) => r.id === inserted.id,
    );
    if (!relation) throw new Error('relation insert not readable');
    return relation;
  }

  async remove(
    tx: Tx,
    principal: UserPrincipal,
    ref: string,
    relationId: string,
    expectedVersion: number,
  ): Promise<void> {
    const { row: self } = await this.issues.readable(principal, ref, tx);
    ensureAllowed(
      authorize(principal, {
        action: 'issue.write',
        projectId: self.projectId,
      }),
      'Issue',
    );
    const ofThisIssue = and(
      eq(issueRelation.id, relationId),
      or(
        eq(issueRelation.fromIssueId, self.id),
        eq(issueRelation.toIssueId, self.id),
      ),
    );
    const [deleted] = await tx
      .delete(issueRelation)
      .where(and(ofThisIssue, eq(issueRelation.version, expectedVersion)))
      .returning({ id: issueRelation.id });
    if (deleted) {
      this.logger.log(
        `relation ${deleted.id} removed by user ${principal.userId}`,
      );
      return;
    }
    const [current] = await tx
      .select({ version: issueRelation.version })
      .from(issueRelation)
      .where(ofThisIssue)
      .limit(1);
    if (!current) throw new NotFoundException('Relation not found');
    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      error: 'Conflict',
      code: 'VERSION_CONFLICT',
      message: 'The relation changed meanwhile',
      currentVersion: current.version,
    });
  }

  /** Whether `start` already blocks `target`, directly or through other issues. */
  private async blocks(db: Executor, start: string, target: string) {
    const result = await db.execute<{ found: boolean }>(sql`
      with recursive reach(id) as (
        select ${issueRelation.toIssueId} from ${issueRelation}
        where ${issueRelation.type} = 'blocks' and ${issueRelation.fromIssueId} = ${start}
        union
        select r.to_issue_id from issue_relation r
        join reach on r.from_issue_id = reach.id
        where r.type = 'blocks'
      )
      select exists (select 1 from reach where id = ${target}) as found
    `);
    return result.rows[0]?.found === true;
  }

  /** The issue's relations from its side, by type in contract order, then by the other issue's number. */
  private async relationsOf(
    issueId: string,
    db: Executor = this.db,
  ): Promise<IssueRelation[]> {
    const otherId = sql<string>`case when ${issueRelation.fromIssueId} = ${issueId} then ${issueRelation.toIssueId} else ${issueRelation.fromIssueId} end`;
    const rows = await db
      .select({
        relation: issueRelation,
        other: {
          id: issue.id,
          number: issue.number,
          title: issue.title,
        },
        status: issueStatus,
        projectKey: project.key,
      })
      .from(issueRelation)
      .innerJoin(issue, eq(issue.id, otherId))
      .innerJoin(project, eq(project.id, issue.projectId))
      .innerJoin(issueStatus, eq(issueStatus.id, issue.statusId))
      .where(
        or(
          eq(issueRelation.fromIssueId, issueId),
          eq(issueRelation.toIssueId, issueId),
        ),
      );
    return rows
      .map(({ relation, other, projectKey, status }) => ({
        number: other.number,
        relation: {
          id: relation.id,
          type: fromStored(
            relation.type as StoredType,
            relation.fromIssueId,
            issueId,
          ),
          issue: {
            id: other.id,
            key: `${projectKey}-${other.number}`,
            title: other.title,
            status: toStatusRef(status),
          },
          version: relation.version,
          createdBy: relation.createdBy,
          createdAt: relation.createdAt.toISOString(),
        } satisfies IssueRelation,
      }))
      .sort(
        (a, b) =>
          ISSUE_RELATION_TYPES.indexOf(a.relation.type) -
            ISSUE_RELATION_TYPES.indexOf(b.relation.type) ||
          a.number - b.number,
      )
      .map(({ relation }) => relation);
  }
}
