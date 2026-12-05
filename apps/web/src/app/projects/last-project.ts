// SPDX-License-Identifier: AGPL-3.0-only
import { Injectable, inject } from '@angular/core';
import { AuthService } from '../auth/auth.service';

const PREFIX = 'vectora.lastProject:';

/**
 * The key of the project the user last opened, so the Issues section can go straight to its issues
 * (VX-123). Kept per user in this browser only; the key is checked against the user's projects
 * before it is used, so a stale one is ignored.
 */
@Injectable({ providedIn: 'root' })
export class LastProject {
  private readonly auth = inject(AuthService);

  get(): string | null {
    const user = this.auth.user()?.id;
    if (!user) return null;
    try {
      return localStorage.getItem(PREFIX + user);
    } catch {
      return null;
    }
  }

  set(key: string): void {
    const user = this.auth.user()?.id;
    if (!user) return;
    try {
      localStorage.setItem(PREFIX + user, key);
    } catch {
      // Storage may be full or blocked; the section then asks which project.
    }
  }
}
