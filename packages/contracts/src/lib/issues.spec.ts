// SPDX-License-Identifier: Apache-2.0
import {
  AllIssuesQuery,
  CreateIssueRequest,
  IssueListQuery,
  UpdateIssueRequest,
} from './issues.js';

const STATUS = '0193f4c2-7a1b-7c3d-8e4f-5a6b7c8d9e0f';
const OTHER = '0193f4c2-7a1b-7c3d-8e4f-5a6b7c8d9e10';

describe('issue contracts', () => {
  it('leaves the status to the project default and trims the title', () => {
    expect(CreateIssueRequest.parse({ title: '  Fix login  ' })).toEqual({
      title: 'Fix login',
      description: '',
      priority: 'none',
    });
    expect(
      CreateIssueRequest.parse({ title: 'x', statusId: STATUS }).statusId,
    ).toBe(STATUS);
  });

  it('takes an assignee by id, or null for none', () => {
    expect(
      CreateIssueRequest.parse({ title: 'x', assigneeId: OTHER }).assigneeId,
    ).toBe(OTHER);
    expect(
      CreateIssueRequest.parse({ title: 'x', assigneeId: null }).assigneeId,
    ).toBeNull();
    expect(
      CreateIssueRequest.safeParse({ title: 'x', assigneeId: 'me' }).success,
    ).toBe(false);
  });

  it('refuses a blank title, status names instead of ids and unknown priorities', () => {
    for (const body of [
      { title: '   ' },
      { title: 'x', statusId: 'backlog' },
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
        status: `${STATUS},${OTHER}`,
        statusType: 'started,unstarted',
        priority: 'urgent,none',
        assignee: `me,none,${OTHER}`,
        creator: 'me',
        limit: '20',
        before: '9',
      }),
    ).toEqual({
      status: [STATUS, OTHER],
      statusType: ['started', 'unstarted'],
      priority: ['urgent', 'none'],
      assignee: ['me', 'none', OTHER],
      creator: ['me'],
      limit: 20,
      before: 9,
    });
    expect(IssueListQuery.parse({})).toEqual({
      status: [],
      statusType: [],
      priority: [],
      assignee: [],
      creator: [],
      limit: 50,
    });
    for (const query of [
      { status: 'todo' },
      { statusType: 'started,nope' },
      { statusType: 'in_progress' },
      { priority: 'p0' },
      { assignee: 'you' },
      { creator: 'none' },
      { limit: '500' },
    ]) {
      expect(
        IssueListQuery.safeParse(query).success,
        JSON.stringify(query),
      ).toBe(false);
    }
  });

  it('reads the filters across projects and refuses unknown values', () => {
    expect(
      AllIssuesQuery.parse({
        project: `VX,${STATUS}`,
        department: 'eng',
        statusType: 'started',
        priority: 'urgent,none',
        assignee: `me,none,${OTHER}`,
        creator: 'me',
        before: OTHER,
      }),
    ).toEqual({
      project: ['VX', STATUS],
      department: ['eng'],
      statusType: ['started'],
      priority: ['urgent', 'none'],
      assignee: ['me', 'none', OTHER],
      creator: ['me'],
      sort: '-created',
      limit: 50,
      before: OTHER,
    });
    for (const query of [
      { sort: 'assignee' },
      { offset: '-1' },
      { offset: '10001' },
      { project: 'a b' },
      { statusType: 'todo' },
      { priority: 'p0' },
      { assignee: 'you' },
      { creator: 'none' },
      { before: '9' },
    ]) {
      expect(
        AllIssuesQuery.safeParse(query).success,
        JSON.stringify(query),
      ).toBe(false);
    }
  });

  it('updates need something to change and the version seen', () => {
    expect(
      UpdateIssueRequest.parse({ statusId: STATUS, expectedVersion: 2 }),
    ).toEqual({ statusId: STATUS, expectedVersion: 2 });
    expect(
      UpdateIssueRequest.parse({ assigneeId: null, expectedVersion: 1 }),
    ).toEqual({ assigneeId: null, expectedVersion: 1 });
    for (const body of [
      { expectedVersion: 1 },
      { title: 'x' },
      { title: ' ', expectedVersion: 1 },
      { assigneeId: 'someone', expectedVersion: 1 },
      { statusId: 'done', expectedVersion: 1 },
    ]) {
      expect(
        UpdateIssueRequest.safeParse(body).success,
        JSON.stringify(body),
      ).toBe(false);
    }
  });
});
