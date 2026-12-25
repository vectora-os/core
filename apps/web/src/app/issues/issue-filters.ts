// SPDX-License-Identifier: AGPL-3.0-only
import type { ParamMap } from '@angular/router';
import {
  ISSUE_PRIORITIES,
  ISSUE_STATUS_TYPES,
  PROJECT_KEY_PATTERN,
  isUuid,
} from '@vectora-os/contracts';
import type { AllIssuesFilters } from './issues.api';

export type FilterId = keyof AllIssuesFilters;

export const isFilterId = (id: string): id is FilterId => id in PARAMS;

/** Each filter's name in the address: `status` for what a person calls a status. */
export const PARAMS: Record<FilterId, string> = {
  project: 'project',
  department: 'department',
  statusType: 'status',
  priority: 'priority',
  assignee: 'assignee',
  creator: 'creator',
};

const isKey = (v: string) => PROJECT_KEY_PATTERN.test(v);
const ALLOWED: Record<FilterId, (value: string) => boolean> = {
  project: isKey,
  department: isKey,
  statusType: (v) => (ISSUE_STATUS_TYPES as readonly string[]).includes(v),
  priority: (v) => (ISSUE_PRIORITIES as readonly string[]).includes(v),
  assignee: (v) => v === 'me' || v === 'none' || isUuid(v),
  creator: (v) => v === 'me' || isUuid(v),
};

/** The filters in an address; values that cannot be ones are ignored, so an old link still opens. */
export function parseFilters(params: Pick<ParamMap, 'get'>): AllIssuesFilters {
  const of = (id: FilterId) => [
    ...new Set(
      (params.get(PARAMS[id]) ?? '').split(',').filter((v) => ALLOWED[id](v)),
    ),
  ];
  return {
    project: of('project'),
    department: of('department'),
    statusType: of('statusType'),
    priority: of('priority'),
    assignee: of('assignee'),
    creator: of('creator'),
  };
}
