// SPDX-License-Identifier: AGPL-3.0-only
import { fileURLToPath } from 'node:url';

export * from './lib/database.js';
export * from './lib/drizzle-step.js';
export * from './lib/errors.js';
export * from './lib/pg-dump.js';
export * from './lib/pg-env.js';
export * from './lib/pg-tool.js';
export * from './lib/runner.js';
export * from './lib/steps.js';
export * from './schema/index.js';

/** SQL migrations of this build: `packages/db/drizzle`, next to both `src/` and `dist/`. */
export const MIGRATIONS_FOLDER = fileURLToPath(
  new URL('../drizzle', import.meta.url),
);
