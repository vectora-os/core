// SPDX-License-Identifier: AGPL-3.0-only
import { pageTitle } from '../i18n/page-title';
import { Route } from '@angular/router';

/** The Issues section: the issues of all projects (VX-129). An issue opens by its key (VX-124). */
export const issuesRoutes: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./all-issues.page').then((m) => m.AllIssuesPage),
  },
  {
    // The page sets the title to the key and title once the issue loads (VX-124).
    path: ':issueRef',
    title: pageTitle('issue.page'),
    loadComponent: () => import('./issue.page').then((m) => m.IssuePage),
  },
];
