// SPDX-License-Identifier: AGPL-3.0-only
import {
  HttpErrorResponse,
  provideHttpClient,
  withXsrfConfiguration,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { CSRF_COOKIE, CSRF_HEADER } from '@vectora-os/contracts';
import { safeReturnUrl } from './auth.guards';
import { AuthService } from './auth.service';
import { currentUser } from './auth.service';
import { en, loadCatalog, translator } from '@vectora-os/i18n';
import { errorMessage } from './error-message';
import type { CurrentUser } from '@vectora-os/contracts';

describe('currentUser', () => {
  it('copies every field of the contract type', () => {
    // A field added to CurrentUser (required or optional) fails this line until copied here too.
    const fields: Record<keyof CurrentUser, true> = {
      id: true,
      email: true,
      instanceAdmin: true,
    };
    expect(
      Object.keys(currentUser({ user: { ...USER, extra: 1 } })).sort(),
    ).toEqual(Object.keys(fields).sort());
  });
});

const USER = {
  id: '7d3f8a52-1c3e-4b8f-9a4e-2f6d1c0b5e91',
  email: 'admin@example.test',
  instanceAdmin: true,
};

describe('AuthService', () => {
  let auth: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(
          withXsrfConfiguration({
            cookieName: CSRF_COOKIE,
            headerName: CSRF_HEADER,
          }),
        ),
        provideHttpClientTesting(),
      ],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks the server once and remembers the user', async () => {
    const first = auth.session();
    const second = auth.session();
    http.expectOne('/api/auth/me').flush({ user: USER });
    expect(await first).toEqual(USER);
    expect(await second).toEqual(USER);
    expect(await auth.session()).toEqual(USER);
    expect(auth.user()).toEqual(USER);
  });

  it('treats 401 from /me as signed out', async () => {
    const session = auth.session();
    http
      .expectOne('/api/auth/me')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(await session).toBeNull();
    expect(auth.user()).toBeNull();
  });

  it('rejects a response that does not match the contract', async () => {
    const session = auth.session();
    http.expectOne('/api/auth/me').flush({ user: { email: 'x' } });
    await expect(session).rejects.toThrow();
  });

  it('signs in with the contract request and keeps only contract fields', async () => {
    const signIn = auth.signIn({ email: 'a@b.test', password: 'pw' });
    const req = http.expectOne('/api/auth/login');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ email: 'a@b.test', password: 'pw' });
    req.flush({ user: { ...USER, passwordHash: 'leak' } });
    expect(await signIn).toEqual(USER);
    expect(auth.user()).toEqual(USER);
  });

  it('stays signed in when the server does not confirm sign-out', async () => {
    const session = auth.session();
    http.expectOne('/api/auth/me').flush({ user: USER });
    await session;
    for (const status of [500, 403, 0]) {
      const signOut = auth.signOut();
      http
        .expectOne('/api/auth/logout')
        .flush(null, { status, statusText: 'Failed' });
      await expect(signOut).rejects.toBeInstanceOf(HttpErrorResponse);
      expect(auth.user()).toEqual(USER);
    }
  });

  it('leaves no drafts for the next person in the tab', async () => {
    sessionStorage.setItem('vectora.draft.issue:VX', '{"title":"mine"}');
    const signIn = auth.signIn({ email: 'a@b.test', password: 'pw' });
    http.expectOne('/api/auth/login').flush({ user: USER });
    await signIn;
    expect(sessionStorage.getItem('vectora.draft.issue:VX')).toBeNull();

    sessionStorage.setItem('vectora.draft.issue:VX', '{"title":"mine"}');
    const signOut = auth.signOut();
    http
      .expectOne('/api/auth/logout')
      .flush(null, { status: 204, statusText: 'No Content' });
    await signOut;
    expect(sessionStorage.getItem('vectora.draft.issue:VX')).toBeNull();

    // A refused sign-out keeps them: the person is still signed in.
    sessionStorage.setItem('vectora.draft.issue:VX', '{"title":"mine"}');
    const refused = auth.signOut();
    http
      .expectOne('/api/auth/logout')
      .flush(null, { status: 500, statusText: 'Failed' });
    await expect(refused).rejects.toBeInstanceOf(HttpErrorResponse);
    expect(sessionStorage.getItem('vectora.draft.issue:VX')).not.toBeNull();
    sessionStorage.clear();
  });

  it('treats 2xx and 401 from logout as signed out', async () => {
    const ok = auth.signOut();
    http
      .expectOne('/api/auth/logout')
      .flush(null, { status: 204, statusText: 'No Content' });
    await ok;
    expect(auth.user()).toBeNull();
    const gone = auth.signOut();
    http
      .expectOne('/api/auth/logout')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    await gone;
    expect(auth.user()).toBeNull();
  });

  it('sessionEnded asks the server and forgets the user only on 401', async () => {
    const alive = auth.sessionEnded();
    http.expectOne('/api/auth/me').flush({ user: USER });
    expect(await alive).toBe(false);
    const broken = auth.sessionEnded();
    http
      .expectOne('/api/auth/me')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    expect(await broken).toBe(false);
    const gone = auth.sessionEnded();
    http
      .expectOne('/api/auth/me')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(await gone).toBe(true);
    expect(auth.user()).toBeNull();
  });

  it('reads whether setup is still needed', async () => {
    const required = auth.setupRequired();
    http.expectOne('/api/auth/setup').flush({ setupRequired: true });
    expect(await required).toBe(true);
  });
});

describe('safeReturnUrl', () => {
  it('keeps paths inside the app', () => {
    expect(safeReturnUrl('/issues?id=3#top')).toBe('/issues?id=3#top');
  });

  it('refuses anything that could leave the instance or loop back to auth', () => {
    for (const next of [
      null,
      undefined,
      '',
      'https://evil.test',
      '//evil.test',
      '/\\evil.test',
      'javascript:alert(1)',
      '/\t/evil.test',
      '/\n/evil.test',
      '/ /evil.test',
      '/a\\b',
      '/x\u0000',
      '/sign-in',
      '/setup?x=1',
    ]) {
      expect(safeReturnUrl(next)).toBe('/');
    }
  });
});

describe('errorMessage', () => {
  const t = translator('en', en);
  const http = (status: number, error: unknown = null) =>
    new HttpErrorResponse({ status, error });

  it('uses the first field issue, then the API message', () => {
    expect(
      errorMessage(
        t,
        http(400, {
          statusCode: 400,
          message: 'Invalid request',
          issues: [{ path: 'password', message: 'Too short' }],
        }),
        'fallback',
      ),
    ).toBe('Too short');
    expect(
      errorMessage(
        t,
        http(401, {
          statusCode: 401,
          error: 'Unauthorized',
          message: 'Invalid email or password',
        }),
        'fallback',
      ),
    ).toBe('Invalid email or password');
  });

  it('says what a code means in the language on screen, whatever the server wrote', async () => {
    const taken = http(409, {
      statusCode: 409,
      code: 'PROJECT_KEY_TAKEN',
      params: { key: 'VX' },
      message: 'Key VX is taken',
    });
    expect(errorMessage(t, taken, 'x')).toBe('Key VX is taken');
    expect(
      errorMessage(translator('ru', await loadCatalog('ru')), taken, 'x'),
    ).toBe('Ключ VX уже занят');
    const unknown = http(409, { code: 'SOMETHING_NEW', message: 'New' });
    expect(errorMessage(t, unknown, 'x')).toBe('New');
  });

  it('explains rate limits and lost connections, and falls back otherwise', () => {
    expect(errorMessage(t, http(429), 'x')).toMatch(/Too many attempts/);
    expect(errorMessage(t, http(0), 'x')).toMatch(/Cannot reach the server/);
    expect(errorMessage(t, http(500, '<html>'), 'fallback')).toBe('fallback');
    expect(errorMessage(t, new Error('boom'), 'fallback')).toBe('fallback');
  });
});
