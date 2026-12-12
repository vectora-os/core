// SPDX-License-Identifier: AGPL-3.0-only
import { inject } from '@angular/core';
import { type CanActivateFn, Route, Router } from '@angular/router';
import { pageTitle } from '../i18n/page-title';
import { instanceAdminOr } from '../projects/projects.routes';
import { DepartmentsApi } from './departments.api';

/** An owner of the department creates projects in it; others go to the department (VX-ADR-37). */
export const departmentOwner: CanActivateFn = async (route) => {
  const api = inject(DepartmentsApi);
  const router = inject(Router);
  const ref = route.paramMap.get('departmentRef') ?? '';
  const department = await api.get(ref).catch(() => null);
  return (
    department?.role === 'owner' || router.createUrlTree(['/departments', ref])
  );
};

/** The Departments section (VX-133), loaded with it. */
export const departmentsRoutes: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./department-list.page').then((m) => m.DepartmentListPage),
  },
  {
    // The list, with the quick create window over it.
    path: 'new',
    title: pageTitle('departments.new'),
    canActivate: [instanceAdminOr('/departments')],
    data: { create: true },
    loadComponent: () =>
      import('./department-list.page').then((m) => m.DepartmentListPage),
  },
  {
    // The page sets the title to the department's key and name once it loads.
    path: ':departmentRef',
    title: pageTitle('department.page'),
    loadComponent: () =>
      import('./department.page').then((m) => m.DepartmentPage),
  },
  {
    // The department, with the quick create window for a project in it.
    path: ':departmentRef/projects/new',
    title: pageTitle('projects.new'),
    canActivate: [departmentOwner],
    data: { create: true },
    loadComponent: () =>
      import('./department.page').then((m) => m.DepartmentPage),
  },
];
