// SPDX-License-Identifier: Apache-2.0
/**
 * Machine-readable reasons the API gives, free of zod so the web app can use them. Texts live in
 * `packages/i18n` under `error.<code>` and `validation.<code>`: contracts hold codes only (VX-151).
 */

/** `code` in the body of a refused request. */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'NOT_ALLOWED',
  // Accounts and sessions.
  'SIGN_IN_REQUIRED',
  'INVALID_CREDENTIALS',
  'TOO_MANY_ATTEMPTS',
  'ALREADY_SET_UP',
  'INVALID_SETUP_CODE',
  'ORIGIN_NOT_ALLOWED',
  'JSON_EXPECTED',
  'CSRF_INVALID',
  // Any mutation.
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_CONFLICT',
  'VERSION_CONFLICT',
  'SERVER_BUSY',
  // Projects, departments and members.
  'PROJECT_NOT_FOUND',
  'DEPARTMENT_NOT_FOUND',
  'MEMBER_NOT_FOUND',
  'PROJECT_KEY_TAKEN',
  'DEPARTMENT_KEY_TAKEN',
  'USER_NOT_FOUND',
  'ALREADY_MEMBER',
  'LAST_OWNER',
  // Issues, their relations and statuses.
  'ISSUE_NOT_FOUND',
  'ASSIGNEE_NOT_MEMBER',
  'RELATION_NOT_FOUND',
  'RELATION_CYCLE',
  'RELATION_EXISTS',
  'RELATION_SELF',
  'RELATION_OTHER_PROJECT',
  'STATUS_NOT_FOUND',
  'STATUS_NOT_IN_PROJECT',
  'TOO_MANY_STATUSES',
  'DEFAULT_STATUS_TYPE',
  'DEFAULT_STATUS',
  'STATUS_IN_USE',
  'MOVE_TO_INVALID',
  'LAST_DONE_STATUS',
  'STATUS_NAME_TAKEN',
  // Documents.
  'DOCUMENT_NOT_FOUND',
  'DOCUMENT_VERSION_NOT_FOUND',
  'LINK_NOT_FOUND',
  'LINK_EXISTS',
  'LINK_OTHER_PROJECT',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** `code` of one invalid field. A schema's own check names one as its message. */
export const VALIDATION_CODES = [
  'REQUIRED',
  'INVALID',
  'INVALID_EMAIL',
  'TOO_SHORT',
  'TOO_LONG',
  'TOO_SMALL',
  'TOO_LARGE',
  'NOTHING_TO_CHANGE',
  'PROJECT_KEY_FORMAT',
] as const;
export type ValidationCode = (typeof VALIDATION_CODES)[number];
