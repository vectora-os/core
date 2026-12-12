// SPDX-License-Identifier: AGPL-3.0-only
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import type {
  CurrentUser,
  LoginRequest,
  SessionResponse,
  SetupRequest,
  SetupStatusResponse,
} from '@vectora-os/contracts';
import { type Observable, firstValueFrom } from 'rxjs';
import { clearDrafts } from '../drafts';

const API = '/api/auth';

/**
 * The user from a session response, with only the contract's fields. Types come from
 * `packages/contracts`; the zod schemas stay out of the browser bundle, so this checks the shape
 * by hand and refuses anything else.
 */
export function currentUser(body: unknown): CurrentUser {
  const user = (body as Partial<SessionResponse> | null)?.user;
  if (
    typeof user?.id !== 'string' ||
    typeof user.email !== 'string' ||
    typeof user.instanceAdmin !== 'boolean'
  ) {
    throw new Error('Unexpected session response');
  }
  return { id: user.id, email: user.email, instanceAdmin: user.instanceAdmin };
}

/**
 * The browser session (VX-12, VX-ADR-32). The session cookie is HttpOnly, so the app learns who is
 * signed in from `GET /api/auth/me`.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly view = inject(DOCUMENT).defaultView;
  /** `undefined` until the first check, then the user or `null` (signed out). */
  private readonly current = signal<CurrentUser | null | undefined>(undefined);
  private pending: Promise<CurrentUser | null> | undefined;

  readonly user = this.current.asReadonly();

  /** The signed-in user, asking the server once per page load. */
  session(): Promise<CurrentUser | null> {
    const known = this.current();
    if (known !== undefined) return Promise.resolve(known);
    this.pending ??= this.fetchMe().finally(() => (this.pending = undefined));
    return this.pending;
  }

  async setupRequired(): Promise<boolean> {
    const body = await firstValueFrom(
      this.http.get<SetupStatusResponse>(`${API}/setup`),
    );
    if (typeof body?.setupRequired !== 'boolean') {
      throw new Error('Unexpected setup status response');
    }
    return body.setupRequired;
  }

  signIn(request: LoginRequest): Promise<CurrentUser> {
    return this.establish(this.http.post(`${API}/login`, request));
  }

  setUp(request: SetupRequest): Promise<CurrentUser> {
    return this.establish(this.http.post(`${API}/setup`, request));
  }

  /**
   * Ends the session on the server. Fails closed: the app forgets the user only when the server
   * confirms (2xx) or says the session is already gone (401). Any other failure is thrown, and the
   * user stays signed in on screen, because the session cookie may still be valid.
   */
  async signOut(): Promise<void> {
    try {
      await firstValueFrom(this.http.post(`${API}/logout`, {}));
    } catch (error) {
      if (!(error instanceof HttpErrorResponse && error.status === 401)) {
        throw error;
      }
    }
    // What this person was writing is not left for the next one in the tab.
    clearDrafts(this.view);
    this.current.set(null);
  }

  /**
   * Another request answered 401: asks the server whether the session really ended. `true` (and the
   * user forgotten) only when `/me` answers 401; a live session or an error is `false`.
   */
  async sessionEnded(): Promise<boolean> {
    try {
      currentUser(await firstValueFrom(this.http.get(`${API}/me`)));
      return false;
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        clearDrafts(this.view);
        this.current.set(null);
        return true;
      }
      return false;
    }
  }

  private async establish(request: Observable<unknown>): Promise<CurrentUser> {
    const user = currentUser(await firstValueFrom(request));
    // A fresh sign-in starts with no drafts, whoever wrote the ones in this tab.
    clearDrafts(this.view);
    this.current.set(user);
    return user;
  }

  private async fetchMe(): Promise<CurrentUser | null> {
    try {
      const user = currentUser(
        await firstValueFrom(this.http.get(`${API}/me`)),
      );
      this.current.set(user);
      return user;
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        this.current.set(null);
        return null;
      }
      throw error;
    }
  }
}
