// SPDX-License-Identifier: Apache-2.0
import {
  formatCommentRef,
  formatObjectKey,
  isUuid,
  parseCommentRef,
  parseObjectKey,
} from './object-keys.js';

describe('object keys (VX-ADR-34)', () => {
  it('parses every kind, in any case, and formats it back', () => {
    const cases = [
      ['VX-12', { projectKey: 'VX', kind: 'issue', number: 12 }],
      ['vx-adr-18', { projectKey: 'VX', kind: 'decision', number: 18 }],
      ['CORE2-DOC-7', { projectKey: 'CORE2', kind: 'document', number: 7 }],
      ['VX-RUN-42', { projectKey: 'VX', kind: 'run', number: 42 }],
      ['VX-APR-9', { projectKey: 'VX', kind: 'approval', number: 9 }],
    ] as const;
    for (const [text, parsed] of cases) {
      expect(parseObjectKey(text)).toEqual(parsed);
      expect(formatObjectKey(parsed)).toBe(text.toUpperCase());
    }
  });

  it('keeps project keys that look like an infix unambiguous', () => {
    expect(parseObjectKey('ADR-5')).toEqual({
      projectKey: 'ADR',
      kind: 'issue',
      number: 5,
    });
    expect(parseObjectKey('DOC-DOC-3')).toEqual({
      projectKey: 'DOC',
      kind: 'document',
      number: 3,
    });
  });

  it('refuses anything that is not a key', () => {
    for (const text of [
      '',
      'VX',
      'VX-0',
      'VX-012',
      'VX-',
      'V-1',
      '1X-1',
      'VX-XYZ-1',
      'VX-1-2',
      'VX-99999999999',
      'VX 12',
      '../VX-1',
      'VX-1; drop table',
    ]) {
      expect(parseObjectKey(text), text).toBeNull();
    }
  });

  it('parses comment references within their parent', () => {
    const ref = parseCommentRef('vx-123#c5');
    expect(ref).toEqual({
      parent: { projectKey: 'VX', kind: 'issue', number: 123 },
      comment: 5,
    });
    expect(ref && formatCommentRef(ref)).toBe('VX-123#c5');
    expect(parseCommentRef('VX-123#5')).toBeNull();
    expect(parseCommentRef('VX-123#c0')).toBeNull();
  });

  it('tells a UUID from a key', () => {
    expect(isUuid('0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20')).toBe(true);
    expect(isUuid('VX-12')).toBe(false);
  });
});
