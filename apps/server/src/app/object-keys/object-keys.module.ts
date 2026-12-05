// SPDX-License-Identifier: AGPL-3.0-only
import { type DynamicModule, Module } from '@nestjs/common';
import { ObjectKeysService } from './object-keys.service.js';

/**
 * Shared server infrastructure (VX-ADR-34): owns `object_key_counter` and `object_key_alias`;
 * domain modules number their objects through ObjectKeysService. Off without a database.
 */
@Module({})
export class ObjectKeysModule {
  static forRoot(enabled: boolean): DynamicModule {
    if (!enabled) return { module: ObjectKeysModule };
    return {
      module: ObjectKeysModule,
      global: true,
      providers: [ObjectKeysService],
      exports: [ObjectKeysService],
    };
  }
}
