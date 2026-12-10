// SPDX-License-Identifier: AGPL-3.0-only
import type { ProjectRole } from '@vectora-os/contracts';
import type { PlainKey } from '@vectora-os/i18n';

/** Names of roles, as message keys. */
export const ROLE_LABEL: Record<ProjectRole, PlainKey> = {
  owner: 'role.owner',
  maintainer: 'role.maintainer',
  member: 'role.member',
  viewer: 'role.viewer',
};
