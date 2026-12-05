// SPDX-License-Identifier: Apache-2.0
/**
 * Human keys of objects (VX-ADR-34): the UUID stays the internal id, people and agents see and type
 * keys. Kept free of zod so the web app can parse keys without bundling the schemas.
 *
 * - issue `VX-123`; decision `VX-ADR-18`; document `VX-DOC-7`; agent run `VX-RUN-42`;
 *   approval request `VX-APR-9`;
 * - a comment `VX-123#c5`: a number within its parent, never a key of its own.
 *
 * Numbers count per project and kind from 1 and are never reused.
 */

/** Kinds of objects with a key of their own, and the infix of their keys (none for issues). */
export const OBJECT_KEY_KINDS = {
  issue: '',
  decision: 'ADR',
  document: 'DOC',
  run: 'RUN',
  approval: 'APR',
} as const;

export type ObjectKeyKind = keyof typeof OBJECT_KEY_KINDS;

export const OBJECT_KEY_KIND_NAMES = Object.keys(
  OBJECT_KEY_KINDS,
) as ObjectKeyKind[];

export interface ObjectKey {
  readonly projectKey: string;
  readonly kind: ObjectKeyKind;
  readonly number: number;
}

export interface CommentRef {
  readonly parent: ObjectKey;
  readonly comment: number;
}

/** Longest number we accept: past this a "number" is junk, not an object. */
const MAX_NUMBER = 2_147_483_647;
const KEY = /^([A-Z][A-Z0-9]{1,9})-(?:(ADR|DOC|RUN|APR)-)?([1-9][0-9]{0,9})$/;
const COMMENT = /^(.+)#C([1-9][0-9]{0,9})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KIND_BY_INFIX = new Map<string, ObjectKeyKind>(
  OBJECT_KEY_KIND_NAMES.map((kind) => [OBJECT_KEY_KINDS[kind], kind]),
);

/** True for a UUID: the internal id, accepted wherever a key is. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** `VX-12`, `vx-adr-3` (any case) → its parts; anything else → `null`. */
export function parseObjectKey(value: string): ObjectKey | null {
  const match = KEY.exec(value.trim().toUpperCase());
  if (!match) return null;
  const [, projectKey, infix = '', digits] = match;
  const number = Number(digits);
  const kind = KIND_BY_INFIX.get(infix);
  if (!projectKey || !kind || number > MAX_NUMBER) return null;
  return { projectKey, kind, number };
}

/** The canonical, upper-case form: `VX-12`, `VX-ADR-3`. */
export function formatObjectKey(key: ObjectKey): string {
  const infix = OBJECT_KEY_KINDS[key.kind];
  return `${key.projectKey}-${infix ? `${infix}-` : ''}${key.number}`;
}

/** `VX-12#c3` → the parent and the comment number; anything else → `null`. */
export function parseCommentRef(value: string): CommentRef | null {
  const match = COMMENT.exec(value.trim().toUpperCase());
  if (!match) return null;
  const parent = parseObjectKey(match[1] ?? '');
  const comment = Number(match[2]);
  if (!parent || comment > MAX_NUMBER) return null;
  return { parent, comment };
}

export function formatCommentRef(ref: CommentRef): string {
  return `${formatObjectKey(ref.parent)}#c${ref.comment}`;
}
