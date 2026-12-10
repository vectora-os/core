// SPDX-License-Identifier: AGPL-3.0-only
import { TestBed } from '@angular/core/testing';
import type { ResolveFn } from '@angular/router';
import { en } from '@vectora-os/i18n';
import type { Route } from '@angular/router';
import { BARE, appRoutes } from './app.routes';
import { setupPending, signedIn, signedOut } from './auth/auth.guards';
import { NAV_ITEMS } from './navigation';

const shell = appRoutes.find((r) => r.path === '' && r.children) as Route;
const children = shell.children ?? [];

describe('appRoutes', () => {
  it('puts every shell page behind the session guard', () => {
    expect(shell.canActivateChild).toEqual([signedIn]);
  });

  it('serves sign-in and setup bare, each with its own guard', () => {
    const signIn = appRoutes.find((r) => r.path === 'sign-in');
    const setup = appRoutes.find((r) => r.path === 'setup');
    expect(signIn).toMatchObject({ data: BARE, canActivate: [signedOut] });
    expect(setup).toMatchObject({ data: BARE, canActivate: [setupPending] });
    expect(signIn?.loadComponent).toBeTypeOf('function');
    expect(setup?.loadComponent).toBeTypeOf('function');
  });

  it('redirects the root to Projects', () => {
    expect(children[0]).toMatchObject({
      path: '',
      pathMatch: 'full',
      redirectTo: 'projects',
    });
  });

  it('gives every sidebar section a lazy route with a title', () => {
    for (const item of NAV_ITEMS) {
      const route = children.find((r) => r.path === item.path);
      expect(route?.loadComponent ?? route?.loadChildren).toBeTypeOf(
        'function',
      );
      expect(route?.component).toBeUndefined();
      const title = route?.title as ResolveFn<string>;
      expect(
        TestBed.runInInjectionContext(() => title({} as never, {} as never)),
      ).toBe(`${en[item.labelKey]} · Vectora OS`);
    }
  });

  it('ends the shell with a lazy catch-all, so deep links stay in the shell', () => {
    const last = children.at(-1);
    expect(last?.path).toBe('**');
    expect(last?.loadComponent).toBeTypeOf('function');
  });
});
