// SPDX-License-Identifier: AGPL-3.0-only
import { Route } from '@angular/router';

/** The Issues section (VX-123): the way into a project's issues. The issue page comes with VX-124. */
export const issuesRoutes: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./issues-home.page').then((m) => m.IssuesHomePage),
  },
  {
    // Rows link here; until the issue page ships (VX-124) it shows the placeholder.
    path: ':issueRef',
    title: 'Issue · Vectora OS',
    data: { section: 'Issue' },
    loadComponent: () =>
      import('../pages/placeholder.page').then((m) => m.PlaceholderPage),
  },
];
