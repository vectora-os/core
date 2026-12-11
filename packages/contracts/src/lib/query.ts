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

/** Words to look for; all of them have to be there, each as the beginning of a word. */
export const SearchText = z.string().trim().min(1).max(200).optional();

/** A project or department by its key, in any case, or its UUID. */
export const KeyOrId = z.string().regex(/^[0-9a-z-]{1,36}$/i);
