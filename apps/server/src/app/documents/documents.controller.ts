// SPDX-License-Identifier: AGPL-3.0-only
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { UserPrincipal } from '@vectora-os/authz';
import {
  AllDocumentsQuery,
  type AllDocumentsResponse,
  CreateDocumentLinkRequest,
  CreateDocumentRequest,
  type DocumentLinkListResponse,
  type DocumentLinkResponse,
  DocumentListQuery,
  type DocumentListResponse,
  type DocumentResponse,
  type DocumentVersionListResponse,
  type DocumentVersionResponse,
  ExpectedVersion,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  isUuid,
  RestoreDocumentRequest,
  UndeleteDocumentRequest,
  UpdateDocumentRequest,
} from '@vectora-os/contracts';
import type { ServerResponse } from 'node:http';
import { apiError } from '../http/api-error.js';
import { parseRequest } from '../http/parse-request.js';
import { IdempotencyKeyGuard } from '../idempotency/idempotency-key.guard.js';
import {
  IdempotencyService,
  type IdempotentResult,
  type Tx,
} from '../idempotency/idempotency.service.js';
import { NoStoreInterceptor } from '../identity/no-store.interceptor.js';
import {
  header,
  SessionGuard,
  type SessionRequest,
} from '../identity/session.guard.js';
import {
  type AllowedCheck,
  ProjectsService,
  type SignedInUser,
} from '../projects/projects.service.js';
import { DELETED, DocumentsService } from './documents.service.js';
import { DocumentLinksService } from './links.service.js';

/** The numbers of versions: 1 and up, as far as the database counts. */
const VERSION = /^[1-9][0-9]{0,8}$/;

/**
 * Documents over REST (VX-16). `:projectId` is a project's key or UUID, `:documentRef` a document's
 * key (`VX-DOC-7`), UUID or old key (VX-ADR-34). Sessions only; mutations need `Idempotency-Key`,
 * changes also `expectedVersion` (VX-ADR-33).
 */
@Controller()
@UseGuards(SessionGuard, IdempotencyKeyGuard)
@UseInterceptors(NoStoreInterceptor)
export class DocumentsController {
  constructor(
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    @Inject(DocumentLinksService) private readonly links: DocumentLinksService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('projects/:projectId/documents')
  async list(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Query() query: unknown,
  ): Promise<DocumentListResponse> {
    const parsed = parseRequest(DocumentListQuery, query);
    const projectId = await this.projectId(projectRef);
    return this.documents.list(await this.principal(req), projectId, parsed);
  }

  @Post('projects/:projectId/documents')
  async create(
    @Req() req: SessionRequest,
    @Param('projectId') projectRef: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DocumentResponse> {
    const input = parseRequest(CreateDocumentRequest, body);
    const projectId = await this.projectId(projectRef);
    return this.mutate(
      req,
      res,
      `documents.create:${projectId}`,
      input,
      (p) => this.documents.checkCanCreate(p, projectId),
      async (tx, p) => ({
        status: HttpStatus.CREATED,
        body: {
          document: await this.documents.create(tx, p, projectId, input),
        },
      }),
    );
  }

  @Get('documents')
  async listAll(
    @Req() req: SessionRequest,
    @Query() query: unknown,
  ): Promise<AllDocumentsResponse> {
    const parsed = parseRequest(AllDocumentsQuery, query);
    return this.documents.listAll(await this.principal(req), parsed);
  }

  @Get('documents/:documentRef')
  async get(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
  ): Promise<DocumentResponse> {
    return {
      document: await this.documents.get(await this.principal(req), ref),
    };
  }

  @Patch('documents/:documentRef')
  async update(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DocumentResponse> {
    const input = parseRequest(UpdateDocumentRequest, body);
    const id = await this.documentId(ref);
    return this.mutate(
      req,
      res,
      `documents.update:${id}`,
      input,
      this.canWrite(id),
      async (tx, p) => ({
        status: HttpStatus.OK,
        body: { document: await this.documents.update(tx, p, id, input) },
      }),
    );
  }

  @Delete('documents/:documentRef')
  async delete(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
    @Query('expectedVersion') expected: string | undefined,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    const expectedVersion = parseRequest(
      ExpectedVersion,
      expected === undefined ? undefined : Number(expected),
    );
    const id = await this.documentId(ref);
    await this.mutate(
      req,
      res,
      `documents.delete:${id}`,
      { expectedVersion },
      this.canWrite(id),
      async (tx, p) => {
        await this.documents.delete(tx, p, id, expectedVersion);
        return { status: HttpStatus.NO_CONTENT, body: undefined };
      },
    );
  }

  @Post('documents/:documentRef/undelete')
  async undelete(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DocumentResponse> {
    const input = parseRequest(UndeleteDocumentRequest, body);
    const id = await this.documentId(ref);
    return this.mutate(
      req,
      res,
      `documents.undelete:${id}`,
      input,
      async (p, tx) => {
        await this.documents.writable(p, id, tx, DELETED);
      },
      async (tx, p) => ({
        status: HttpStatus.OK,
        body: { document: await this.documents.undelete(tx, p, id, input) },
      }),
    );
  }

  @Get('documents/:documentRef/versions')
  async versions(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
    @Query() query: unknown,
  ): Promise<DocumentVersionListResponse> {
    const parsed = parseRequest(DocumentListQuery, query);
    return this.documents.versions(await this.principal(req), ref, parsed);
  }

  @Get('documents/:documentRef/versions/:version')
  async version(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
    @Param('version') version: string,
  ): Promise<DocumentVersionResponse> {
    // Before the document is looked up, so the answer says nothing about whether it exists.
    if (!VERSION.test(version)) {
      throw apiError(HttpStatus.NOT_FOUND, 'DOCUMENT_VERSION_NOT_FOUND');
    }
    return {
      version: await this.documents.version(
        await this.principal(req),
        ref,
        Number(version),
      ),
    };
  }

  @Post('documents/:documentRef/restore')
  async restore(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DocumentResponse> {
    const input = parseRequest(RestoreDocumentRequest, body);
    const id = await this.documentId(ref);
    return this.mutate(
      req,
      res,
      `documents.restore:${id}`,
      input,
      this.canWrite(id),
      async (tx, p) => ({
        status: HttpStatus.OK,
        body: { document: await this.documents.restore(tx, p, id, input) },
      }),
    );
  }

  @Get('documents/:documentRef/issues')
  async issues(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
  ): Promise<DocumentLinkListResponse> {
    return {
      links: await this.links.ofDocument(await this.principal(req), ref),
    };
  }

  @Get('issues/:issueRef/documents')
  async documentsOfIssue(
    @Req() req: SessionRequest,
    @Param('issueRef') ref: string,
  ): Promise<DocumentLinkListResponse> {
    return { links: await this.links.ofIssue(await this.principal(req), ref) };
  }

  @Post('documents/:documentRef/issues')
  async link(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<DocumentLinkResponse> {
    const input = parseRequest(CreateDocumentLinkRequest, body);
    const id = await this.documentId(ref);
    return this.mutate(
      req,
      res,
      `documents.link:${id}`,
      input,
      this.canWrite(id),
      async (tx, p) => ({
        status: HttpStatus.CREATED,
        body: { link: await this.links.add(tx, p, id, input) },
      }),
    );
  }

  @Delete('documents/:documentRef/issues/:linkId')
  async unlink(
    @Req() req: SessionRequest,
    @Param('documentRef') ref: string,
    @Param('linkId') linkId: string,
    @Query('expectedVersion') expected: string | undefined,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<void> {
    const expectedVersion = parseRequest(
      ExpectedVersion,
      expected === undefined ? undefined : Number(expected),
    );
    // Before the document is looked up, so the answer says nothing about whether it exists.
    if (!isUuid(linkId)) throw apiError(HttpStatus.NOT_FOUND, 'LINK_NOT_FOUND');
    const id = await this.documentId(ref);
    await this.mutate(
      req,
      res,
      `documents.unlink:${linkId.toLowerCase()}`,
      { expectedVersion },
      this.canWrite(id),
      async (tx, p) => {
        await this.links.remove(tx, p, id, linkId, expectedVersion);
        return { status: HttpStatus.NO_CONTENT, body: undefined };
      },
    );
  }

  private async projectId(ref: string): Promise<string> {
    const projectId = await this.projects.resolveId(ref);
    if (!projectId) throw apiError(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND');
    return projectId;
  }

  /** The id scopes the idempotency key, so the key and the UUID path are one operation. */
  private async documentId(ref: string): Promise<string> {
    const id = await this.documents.idOf(ref);
    if (!id) throw apiError(HttpStatus.NOT_FOUND, 'DOCUMENT_NOT_FOUND');
    return id;
  }

  private canWrite(id: string): AllowedCheck {
    return async (principal, tx) => {
      await this.documents.writable(principal, id, tx);
    };
  }

  private user(req: SessionRequest): SignedInUser {
    const active = req.vectoraSession;
    if (!active) throw new Error('SessionGuard did not run');
    return active.user;
  }

  private principal(req: SessionRequest): Promise<UserPrincipal> {
    return this.projects.principalFor(this.user(req));
  }

  /** Runs one mutation idempotently and writes its status; a repeat gets the stored result. */
  private async mutate<T>(
    req: SessionRequest,
    res: ServerResponse,
    operation: string,
    request: unknown,
    allowed: AllowedCheck,
    work: (tx: Tx, principal: UserPrincipal) => Promise<IdempotentResult<T>>,
  ): Promise<T> {
    const user = this.user(req);
    const result = await this.idempotency.run(
      {
        principal: `user:${user.id}`,
        operation,
        key: header(req, IDEMPOTENCY_KEY_HEADER),
        request,
      },
      async (tx) => work(tx, await this.projects.actingAs(tx, user, allowed)),
    );
    res.statusCode = result.status;
    if (result.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return result.body;
  }
}
