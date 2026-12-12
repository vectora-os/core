// SPDX-License-Identifier: AGPL-3.0-only
import { clearDrafts, readDraft, writeDraft } from './drafts';

describe('drafts', () => {
  beforeEach(() => sessionStorage.clear());

  it('keeps a draft in this tab and forgets it with null', () => {
    writeDraft(window, 'issue:VX', { title: 'Half' });
    expect(readDraft(window, 'issue:VX')).toEqual({ title: 'Half' });
    writeDraft(window, 'issue:VX', null);
    expect(readDraft(window, 'issue:VX')).toBeNull();
  });

  it('reads nothing from what it cannot parse', () => {
    sessionStorage.setItem('vectora.draft.issue:VX', '{broken');
    expect(readDraft(window, 'issue:VX')).toBeNull();
  });

  it('clears every draft and nothing else', () => {
    writeDraft(window, 'issue:VX', { title: 'a' });
    writeDraft(window, 'issue:*', { title: 'b' });
    sessionStorage.setItem('other', 'stays');
    clearDrafts(window);
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem('other')).toBe('stays');
  });

  it('works without storage', () => {
    const blocked = {
      get sessionStorage(): Storage {
        throw new Error('blocked');
      },
    };
    expect(() => writeDraft(blocked, 'x', { a: 1 })).not.toThrow();
    expect(readDraft(blocked, 'x')).toBeNull();
    expect(() => clearDrafts(blocked)).not.toThrow();
  });
});
