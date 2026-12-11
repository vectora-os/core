// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';

/** Parts of the queries of lists across projects. */

/** `a,b,c` → `[a, b, c]`; absent or empty → `[]`. */
export function commaList<T extends z.ZodType<unknown, string>>(item: T) {
  return z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',') : []))
    .pipe(z.array(item));
}

/** A project or department by its key, in any case, or its UUID. */
export const KeyOrId = z.string().regex(/^[0-9a-z-]{1,36}$/i);
