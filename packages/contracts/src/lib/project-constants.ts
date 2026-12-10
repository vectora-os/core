// SPDX-License-Identifier: Apache-2.0
/**
 * Names and limits of projects (VX-92; VX-ADR-33), kept free of zod so the web app can check its
 * forms with the same rules as the server without bundling the schemas.
 */

/** Header of every REST mutation of domain data (VX-ADR-33). */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
/** Set on a response that repeats the stored result of an earlier request with the same key. */
export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';

/**
 * Human key of a project, used in issue keys such as `VX-12`: 2–10 characters, a capital letter
 * first, then capitals and digits. Set at creation and never changed. `'*'` is not a key.
 */
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;

export const PROJECT_NAME_MAX_LENGTH = 200;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 5000;
