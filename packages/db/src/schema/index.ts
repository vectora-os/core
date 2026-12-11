// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Drizzle schema (spec §5). Each server module owns its tables and adds them here with its own
 * task; `pnpm nx run db:generate` turns schema changes into SQL migrations in `drizzle/`.
 */
export * from './documents.js';
export * from './identity.js';
export * from './idempotency.js';
export * from './issues.js';
export * from './object-keys.js';
export * from './projects.js';
