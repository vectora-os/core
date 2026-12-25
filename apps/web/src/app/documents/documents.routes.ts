// SPDX-License-Identifier: AGPL-3.0-only
import type { CanDeactivateFn, Route } from '@angular/router';
import { pageTitle } from '../i18n/page-title';

/** A page where something may be written that is not saved yet; it may save it before it lets go. */
export interface MayLeave {
  mayLeave(): boolean | Promise<boolean>;
}

export const unsaved: CanDeactivateFn<MayLeave> = (page) => page.mayLeave();

/** The Documents section (VX-16). */
export const documentsRoutes: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./documents.page').then((m) => m.DocumentsPage),
  },
  {
    path: 'new',
    title: pageTitle('documents.new'),
    canDeactivate: [unsaved],
    loadComponent: () =>
      import('./document-new.page').then((m) => m.DocumentNewPage),
  },
  {
    // The page sets the title to the document's once it loads.
    path: ':documentRef',
    title: pageTitle('document.page'),
    canDeactivate: [unsaved],
    loadComponent: () => import('./document.page').then((m) => m.DocumentPage),
  },
];
