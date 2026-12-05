// SPDX-License-Identifier: Apache-2.0
import { CreateIssueRelationRequest } from './issue-relations.js';

describe('issue relation contracts', () => {
  it('takes a type and the other issue, trimmed', () => {
    expect(
      CreateIssueRelationRequest.parse({
        type: 'blocked_by',
        target: ' vx-12 ',
      }),
    ).toEqual({ type: 'blocked_by', target: 'vx-12' });
  });

  it('refuses unknown types and an empty or oversized target', () => {
    for (const body of [
      { type: 'parent', target: 'VX-1' },
      { type: 'blocks', target: '  ' },
      { type: 'blocks', target: 'X'.repeat(65) },
      { type: 'blocks' },
    ]) {
      expect(
        CreateIssueRelationRequest.safeParse(body).success,
        JSON.stringify(body),
      ).toBe(false);
    }
  });
});
