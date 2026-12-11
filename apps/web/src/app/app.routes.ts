// SPDX-License-Identifier: AGPL-3.0-only
import { pageTitle } from './i18n/page-title';
import { Route } from '@angular/router';
import { setupPending, signedIn, signedOut } from './auth/auth.guards';
import { NAV_ITEMS } from './navigation';

const placeholder = () =>
  import('./pages/placeholder.page').then((m) => m.PlaceholderPage);

/** Sections whose module has shipped its screens; the rest show the placeholder. */
const MODULES: Readonly<Record<string, Route['loadChildren']>> = {
  projects: () =>
    import('./projects/projects.routes').then((m) => m.projectsRoutes),
  issues: () => import('./issues/issues.routes').then((m) => m.issuesRoutes),
  documents: () =>
    import('./documents/documents.routes').then((m) => m.documentsRoutes),
  departments: () =>
    import('./departments/departments.routes').then((m) => m.departmentsRoutes),
};

/** Route data for screens shown without the shell (header, sidebar). */
export const BARE = { bare: true } as const;

/**
 * Sign-in and setup stand alone; everything else lives in the shell and needs a session.
 * Every section loads lazily. Until a module ships its own routes (`loadChildren`), its section
 * shows a placeholder; `**` keeps deep links such as /projects/1 inside the shell.
 */
export const appRoutes: Route[] = [
  {
    path: 'sign-in',
    title: pageTitle('auth.signInPage'),
    data: BARE,
    canActivate: [signedOut],
    loadComponent: () =>
      import('./auth/sign-in.page').then((m) => m.SignInPage),
  },
  {
    path: 'setup',
    title: pageTitle('auth.setupPage'),
    data: BARE,
    canActivate: [setupPending],
    loadComponent: () => import('./auth/setup.page').then((m) => m.SetupPage),
  },
  {
    path: '',
    canActivateChild: [signedIn],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'projects' },
      ...NAV_ITEMS.map((item): Route => ({
        path: item.path,
        title: pageTitle(item.labelKey),
        ...(MODULES[item.path]
          ? { loadChildren: MODULES[item.path] }
          : { data: { section: item.labelKey }, loadComponent: placeholder }),
      })),
      {
        path: '**',
        title: pageTitle('page.notFound'),
        loadComponent: () =>
          import('./pages/not-found.page').then((m) => m.NotFoundPage),
      },
    ],
  },
];
