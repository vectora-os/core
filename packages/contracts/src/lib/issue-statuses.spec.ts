// SPDX-License-Identifier: Apache-2.0
import {
  DEFAULT_ISSUE_STATUSES,
  ISSUE_DEFAULT_STATUS_TYPES,
} from './issue-constants.js';
import {
  CreateIssueStatusRequest,
  DeleteIssueStatusQuery,
  UpdateIssueStatusRequest,
} from './issue-statuses.js';

const STATUS = '0193f4c2-7a1b-7c3d-8e4f-5a6b7c8d9e0f';

describe('issue status contracts', () => {
  it('the default set keeps the invariants: a default first, a done status, unique names', () => {
    const [first] = DEFAULT_ISSUE_STATUSES;
    expect(
      (ISSUE_DEFAULT_STATUS_TYPES as readonly string[]).includes(first.type),
    ).toBe(true);
    expect(DEFAULT_ISSUE_STATUSES.some((s) => s.type === 'done')).toBe(true);
    const names = DEFAULT_ISSUE_STATUSES.map((s) => s.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it('creates a status with a trimmed name, a type and a neutral colour by default', () => {
    expect(
      CreateIssueStatusRequest.parse({ name: '  QA  ', type: 'started' }),
    ).toEqual({ name: 'QA', type: 'started', color: 'neutral' });
    for (const body of [
      { name: ' ', type: 'started' },
      { name: 'QA', type: 'in_progress' },
      { name: 'QA', type: 'started', color: '#ff0000' },
      { name: 'x'.repeat(41), type: 'started' },
      { name: 'QA', type: 'started', position: -1 },
    ]) {
      expect(
        CreateIssueStatusRequest.safeParse(body).success,
        JSON.stringify(body),
      ).toBe(false);
    }
  });

  it('a change needs something to change and the version seen; default can only be set', () => {
    expect(
      UpdateIssueStatusRequest.parse({ isDefault: true, expectedVersion: 1 }),
    ).toEqual({ isDefault: true, expectedVersion: 1 });
    for (const body of [
      { expectedVersion: 1 },
      { name: 'QA' },
      { isDefault: false, expectedVersion: 1 },
      { type: 'todo', expectedVersion: 1 },
    ]) {
      expect(
        UpdateIssueStatusRequest.safeParse(body).success,
        JSON.stringify(body),
      ).toBe(false);
    }
  });

  it('reads a delete query from strings', () => {
    expect(
      DeleteIssueStatusQuery.parse({ expectedVersion: '3', moveTo: STATUS }),
    ).toEqual({ expectedVersion: 3, moveTo: STATUS });
    expect(DeleteIssueStatusQuery.safeParse({}).success).toBe(false);
    expect(
      DeleteIssueStatusQuery.safeParse({ expectedVersion: '1', moveTo: 'x' })
        .success,
    ).toBe(false);
  });
});
