// SPDX-License-Identifier: AGPL-3.0-only
import { type DynamicModule, Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

/**
 * Documents (spec §4, VX-16): owns `document` and `document_version`. Needs the database, Identity
 * (sessions), Projects (roles, keys), object keys (numbers) and idempotency.
 */
@Module({})
export class DocumentsModule {
  static forRoot(enabled: boolean): DynamicModule {
    if (!enabled) return { module: DocumentsModule };
    return {
      module: DocumentsModule,
      global: true,
      controllers: [DocumentsController],
      providers: [DocumentsService],
      exports: [DocumentsService],
    };
  }
}
