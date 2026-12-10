// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './auth-constants.js';

export * from './auth-constants.js';

/** Schemas of `/api/auth` (VX-12; VX-ADR-32). Names and limits: `auth-constants.ts`. */

export const Email = z.string().trim().max(254).pipe(z.email());

export const Password = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH);

const ErrorParams = z.record(z.string(), z.union([z.string(), z.number()]));

/**
 * Error body of REST endpoints: a reason (`code`), its text in the language of the request
 * (`Accept-Language`), plus the same for each invalid field. Request values never come back.
 */
export const ApiError = z.object({
  statusCode: z.number().int(),
  error: z.string().optional(),
  message: z.string(),
  /** Machine-readable reason, e.g. `VERSION_CONFLICT` (`error-codes.ts`). */
  code: z.string().optional(),
  /** Values in the text, e.g. `{ key: 'VX' }`. */
  params: ErrorParams.optional(),
  /** With `VERSION_CONFLICT`: the version the record has now. */
  currentVersion: z.number().int().optional(),
  issues: z
    .array(
      z.object({
        path: z.string(),
        message: z.string(),
        code: z.string().optional(),
        params: ErrorParams.optional(),
      }),
    )
    .optional(),
});
export type ApiError = z.infer<typeof ApiError>;

/** `GET /api/auth/setup`: whether the instance still needs its first admin. */
export const SetupStatusResponse = z.object({ setupRequired: z.boolean() });
export type SetupStatusResponse = z.infer<typeof SetupStatusResponse>;

/** `POST /api/auth/setup`: creates the first instance admin with the one-time code from the server log. */
export const SetupRequest = z.object({
  setupCode: z.string().trim().min(1).max(64),
  email: Email,
  password: Password,
});
export type SetupRequest = z.infer<typeof SetupRequest>;

/** `POST /api/auth/login`. The password is not checked for length here: old passwords must still work. */
export const LoginRequest = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

export const CurrentUser = z.object({
  id: z.uuid(),
  email: z.string(),
  instanceAdmin: z.boolean(),
});
export type CurrentUser = z.infer<typeof CurrentUser>;

/** Response of `POST /api/auth/setup`, `POST /api/auth/login` and `GET /api/auth/me`. */
export const SessionResponse = z.object({ user: CurrentUser });
export type SessionResponse = z.infer<typeof SessionResponse>;
