// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from '@vectora-os/db';

/** An open transaction of the Drizzle client. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Where a read runs: the pool, or the caller's open transaction. A read made while a transaction is
 * open must run on it: a second connection from the pool waits forever once concurrent
 * transactions hold every connection, and it would not see the transaction's own writes.
 */
export type Executor = Database | Transaction;
