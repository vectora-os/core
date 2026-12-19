// SPDX-License-Identifier: AGPL-3.0-only
import { pageTitle } from '../i18n/page-title';
import { inject } from '@angular/core';
import { type CanActivateFn, Route, Router } from '@angular/router';
import { AuthService } from '../auth/auth.service';

/** Creating projects is for instance admins (VX-ADR-31); others go back to the list. */
export const instanceAdminOr =
  (elsewhere: string): CanActivateFn =>
  async () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const user = await auth.session().catch(() => null);
    return user?.instanceAdmin === true || router.parseUrl(elsewhere);
  };

export const instanceAdmin = instanceAdminOr('/projects');

/** The Projects module's screens (VX-93), loaded with the section. */
export const projectsRoutes: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./project-list.page').then((m) => m.ProjectListPage),
  },
  {
    // The list, with the quick create window over it.
    path: 'new',
    title: pageTitle('projects.new'),
    canActivate: [instanceAdmin],
    data: { create: true },
    loadComponent: () =>
      import('./project-list.page').then((m) => m.ProjectListPage),
  },
  {
    // The page sets the title to the project's key and name once it loads.
    path: ':projectId',
    title: pageTitle('project.page'),
    loadComponent: () => import('./project.page').then((m) => m.ProjectPage),
  },
  {
    // The page sets the title to the project's key once it loads (VX-123).
    path: ':projectId/issues',
    title: pageTitle('issues.title'),
    loadComponent: () =>
      import('../issues/project-issues.page').then((m) => m.ProjectIssuesPage),
  },
];
