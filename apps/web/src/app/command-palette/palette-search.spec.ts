// SPDX-License-Identifier: AGPL-3.0-only
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { type Found, PaletteSearch } from './palette-search';

describe('PaletteSearch', () => {
  let http: HttpTestingController;
  let search: PaletteSearch;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    search = TestBed.inject(PaletteSearch);
  });

  const request = (path: string) => http.expectOne((r) => r.url === path);

  it('asks for a few issues and documents with the same text', () => {
    const found: Found[] = [];
    search.find('ABC-12').subscribe((f) => found.push(f));
    const both = [request('/api/issues'), request('/api/documents')] as const;
    for (const { request: r } of both) {
      expect([r.params.get('text'), r.params.get('limit')]).toEqual([
        'ABC-12',
        '6',
      ]);
    }
    both[0].flush({ issues: [] });
    expect(found).toEqual([]);
    both[1].flush({ documents: [] });
    expect(found).toEqual([{ issues: [], documents: [] }]);
  });

  it('cancels both requests when nobody waits for them', () => {
    const waiting = search.find('login').subscribe();
    const both = [request('/api/issues'), request('/api/documents')];
    waiting.unsubscribe();
    expect(both.map((r) => r.cancelled)).toEqual([true, true]);
  });

  it('refuses an answer of another shape', () => {
    const failed = vi.fn();
    search.find('login').subscribe({ error: failed });
    request('/api/documents');
    request('/api/issues').flush({ rows: [] });
    expect(failed).toHaveBeenCalledOnce();
  });
});
