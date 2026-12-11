// SPDX-License-Identifier: AGPL-3.0-only
import type { ProjectScope } from '@vectora-os/authz';
import type { Issue, IssueSearchInput } from '@vectora-os/contracts';

export const ISSUES_READER = Symbol('IssuesReader');

/** Read port to the Issues module; `null` without a database, and then there are no issue tools. */
export interface IssuesReader {
  /** The issues of the projects in `scope`, newest first. The scope is the authorization. */
  search(
    scope: ProjectScope,
    query: Omit<IssueSearchInput, 'project'>,
  ): Promise<{ issues: Issue[]; nextBefore: string | null }>;
  /** An issue by its key (any case, also an old one) or id. The caller authorizes its project. */
  find(ref: string): Promise<Issue | undefined>;
}
