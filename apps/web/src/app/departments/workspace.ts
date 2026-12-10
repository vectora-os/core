// SPDX-License-Identifier: AGPL-3.0-only
import { Injectable, computed, inject, signal } from '@angular/core';
import type { Department, Project } from '@vectora-os/contracts';
import { ProjectsApi } from '../projects/projects.api';
import { DepartmentsApi } from './departments.api';

/** Projects of one department, or of none (`department: null`). */
export interface ProjectGroup {
  readonly department: Pick<Department, 'id' | 'key' | 'name'> | null;
  readonly projects: readonly Project[];
}

/** Every department the user has a role in, by key, then the projects outside them. */
export function groupProjects(
  projects: readonly Project[],
  departments: readonly Department[],
): ProjectGroup[] {
  const known = new Set(departments.map((d) => d.id));
  const inside = departments.map((department) => ({
    department,
    projects: projects.filter((p) => p.department?.id === department.id),
  }));
  const outside = projects.filter(
    (p) => !p.department || !known.has(p.department.id),
  );
  return outside.length > 0
    ? [...inside, { department: null, projects: outside }]
    : inside;
}

/**
 * The projects and departments of the sidebar (VX-133). Pages call `refresh()` after they create,
 * rename or move one; a failed load leaves what is there, the pages report their own errors.
 */
@Injectable({ providedIn: 'root' })
export class Workspace {
  private readonly projectsApi = inject(ProjectsApi);
  private readonly departmentsApi = inject(DepartmentsApi);
  private readonly state = signal<{
    projects: readonly Project[];
    departments: readonly Department[];
  }>({ projects: [], departments: [] });
  private sequence = 0;

  readonly projects = computed(() => this.state().projects);
  readonly groups = computed(() =>
    groupProjects(this.state().projects, this.state().departments),
  );

  async refresh(): Promise<void> {
    const seq = ++this.sequence;
    try {
      const [projects, departments] = await Promise.all([
        this.projectsApi.list(),
        this.departmentsApi.list(),
      ]);
      if (seq === this.sequence) this.state.set({ projects, departments });
    } catch {
      // Stays as it is: the sidebar is navigation, not the place for an error.
    }
  }
}
