// SPDX-License-Identifier: AGPL-3.0-only
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { DocumentSummary, Issue } from '@vectora-os/contracts';
import { type Observable, forkJoin, map } from 'rxjs';
import { summary } from '../documents/documents.api';
import { issue } from '../issues/issues.api';

/** How long typing must pause before a search. */
export const PALETTE_DELAY_MS = 150;
/** As many of each kind as fit on the screen with the other. */
const SHOWN = 6;

export interface Found {
  readonly issues: readonly Issue[];
  readonly documents: readonly DocumentSummary[];
}

const listOf = <T>(body: unknown, name: string, read: (v: unknown) => T) => {
  const values = (body as Record<string, unknown> | null)?.[name];
  if (!Array.isArray(values)) throw new Error('Unexpected search response');
  return values.map(read);
};

/**
 * Issues and documents by words or by key, over REST and so with its permissions (VX-160). Leaving
 * the result before it comes cancels the requests.
 */
@Injectable({ providedIn: 'root' })
export class PaletteSearch {
  private readonly http = inject(HttpClient);

  find(text: string): Observable<Found> {
    const params = { text, limit: SHOWN };
    return forkJoin({
      issues: this.http
        .get('/api/issues', { params })
        .pipe(map((body) => listOf(body, 'issues', issue))),
      documents: this.http
        .get('/api/documents', { params })
        .pipe(map((body) => listOf(body, 'documents', summary))),
    });
  }
}
