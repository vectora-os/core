// SPDX-License-Identifier: Apache-2.0
import {
  CreateIssueRequest,
  IssueListQuery,
  UpdateIssueRequest,
} from './issues.js';

describe('issue contracts', () => {
  it('defaults a new issue to backlog without priority and trims it', () => {
    expect(CreateIssueRequest.parse({ title: '  Fix login  ' })).toEqual({
      title: 'Fix login',
      description: '',
      status: 'backlog',
      priority: 'none',
    });
  });

  it('refuses a blank title, unknown statuses and priorities', () => {
    for (const body of [
      { title: '   ' },
      { title: 'x', status: 'triage' },
      { title: 'x', priority: 'p0' },
      { title: 'x'.repeat(301) },
    ]) {
      expect(
        CreateIssueRequest.safeParse(body).success,
        JSON.stringify(body),
      ).toBe(false);
    }
  });

  it('reads list queries from strings', () => {
    expect(
      IssueListQuery.parse({
        status: 'todo,in_progress',
        limit: '20',
        before: '9',
      }),
    ).toEqual({ status: ['todo', 'in_progress'], limit: 20, before: 9 });
    expect(IssueListQuery.parse({})).toEqual({ status: [], limit: 50 });
    expect(IssueListQuery.safeParse({ status: 'todo,nope' }).success).toBe(
      false,
    );
    expect(IssueListQuery.safeParse({ limit: '500' }).success).toBe(false);
  });

  it('updates need something to change and the version seen', () => {
    expect(
      UpdateIssueRequest.parse({ status: 'done', expectedVersion: 2 }),
    ).toEqual({ status: 'done', expectedVersion: 2 });
    expect(
      UpdateIssueRequest.parse({ assigneeId: null, expectedVersion: 1 }),
    ).toEqual({ assigneeId: null, expectedVersion: 1 });
    for (const body of [
      { expectedVersion: 1 },
      { title: 'x' },
      { title: ' ', expectedVersion: 1 },
      { assigneeId: 'someone', expectedVersion: 1 },
      { status: 'triage', expectedVersion: 1 },
    ]) {
      expect(
        UpdateIssueRequest.safeParse(body).success,
        JSON.stringify(body),
      ).toBe(false);
    }
  });
});
