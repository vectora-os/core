// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthorizeDecision } from '@vectora-os/authz';
import { ensureAllowed as ensure } from '../http/ensure-allowed.js';

export function ensureAllowed(
  decision: AuthorizeDecision,
  what: 'Issue' | 'Project',
): void {
  ensure(decision, what === 'Issue' ? 'ISSUE_NOT_FOUND' : 'PROJECT_NOT_FOUND');
}
