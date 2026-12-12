// SPDX-License-Identifier: AGPL-3.0-only
import { type DynamicModule, Module } from '@nestjs/common';
import { DepartmentsController } from './departments.controller.js';
import { DepartmentsService } from './departments.service.js';
import { KeysController } from './keys.controller.js';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

/**
 * Projects (spec §4, VX-92): projects, departments, their members and the roles `authorize()`
 * works with. Owns `project`, `project_member`, `department` and `department_member`. Needs the database, Identity (sessions, users) and idempotency.
 */
@Module({})
export class ProjectsModule {
  static forRoot(enabled: boolean): DynamicModule {
    if (!enabled) return { module: ProjectsModule };
    return {
      module: ProjectsModule,
      global: true,
      controllers: [ProjectsController, DepartmentsController, KeysController],
      providers: [ProjectsService, DepartmentsService],
      exports: [ProjectsService],
    };
  }
}
