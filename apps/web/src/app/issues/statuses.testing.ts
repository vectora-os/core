// SPDX-License-Identifier: AGPL-3.0-only
import {
  DEFAULT_ISSUE_STATUSES,
  type IssueHistoryStatus,
  type IssueStatus,
  type IssueStatusRef,
} from '@vectora-os/contracts';

/**
 * For specs: a project's statuses as a new project gets them (VX-130), named by the codes of the
 * former fixed set so tests read as before.
 */
export const STATUS_PROJECT_ID = '0b6f3c1e-7a52-4d8e-9f1a-3c5e7b9d1f20';

const CODES = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'canceled',
] as const;
export type StatusCode = (typeof CODES)[number];

export const STATUSES: IssueStatus[] = DEFAULT_ISSUE_STATUSES.map(
  (s, position) => ({
    id: `5a7e0000-0000-4000-8000-00000000000${position}`,
    projectId: STATUS_PROJECT_ID,
    name: s.name,
    type: s.type,
    color: s.color,
    position,
    isDefault: position === 0,
    version: 1,
  }),
);

export const S = Object.fromEntries(
  CODES.map((code, i) => [code, STATUSES[i] as IssueStatus]),
) as Record<StatusCode, IssueStatus>;

/** The status as an issue carries it. */
export function ref(code: StatusCode): IssueStatusRef {
  const { id, name, type, color } = S[code];
  return { id, name, type, color };
}

/** The status as the history keeps it. */
export function hist(code: StatusCode): IssueHistoryStatus {
  const { id, name, type } = S[code];
  return { id, name, type };
}

/** The code of a status id, for fakes that answer a change. */
export function codeOf(id: string | undefined): StatusCode | undefined {
  return CODES.find((code) => S[code].id === id);
}
