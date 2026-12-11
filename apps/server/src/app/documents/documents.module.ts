// SPDX-License-Identifier: AGPL-3.0-only
import { type DynamicModule, Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { DocumentLinksService } from './links.service.js';

/**
 * Documents (spec §4, VX-16): owns `document`, `document_version` and `document_issue`. Needs the
 * database, Identity (sessions), Projects (roles, keys), Issues (links to them), object keys (numbers)
 * and idempotency.
 */
@Module({})
export class DocumentsModule {
  static forRoot(enabled: boolean): DynamicModule {
    if (!enabled) return { module: DocumentsModule };
    return {
      module: DocumentsModule,
      global: true,
      controllers: [DocumentsController],
      providers: [DocumentsService, DocumentLinksService],
      exports: [DocumentsService],
    };
  }
}
