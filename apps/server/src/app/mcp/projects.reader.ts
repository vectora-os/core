// SPDX-License-Identifier: AGPL-3.0-only
import type { ProjectSummary } from '@vectora-os/contracts';

export const PROJECTS_READER = Symbol('ProjectsReader');

/**
 * Read port to the Projects module. With a database it is the Projects service; without one
 * (the spike setup, the MCP tests) a fixture with the `demo` project.
 */
export interface ProjectsReader {
  /** A project by its id or key (any case), without authorization: the caller authorizes it. */
  get(ref: string): Promise<ProjectSummary | undefined>;
}

export class FixtureProjectsReader implements ProjectsReader {
  private readonly projects: ProjectSummary[] = [
    {
      id: 'demo',
      key: 'DEMO',
      name: 'Demo project',
      description:
        'Fixture served by the MCP spike (VX-4) until the Projects module exists.',
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ];

  async get(ref: string): Promise<ProjectSummary | undefined> {
    return this.projects.find(
      (project) => project.id === ref || project.key === ref.toUpperCase(),
    );
  }
}
