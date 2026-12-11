// SPDX-License-Identifier: AGPL-3.0-only
import { createDatabase } from '@vectora-os/db';
import type { Translate } from '@vectora-os/i18n';
import pg from 'pg';
import { accountCommand } from './accounts.js';
import { doctor } from './doctor.js';
import { PromptCancelled } from './password-input.js';

/** What a command may touch, so tests run it without a process or a terminal. */
export interface Cli {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly t: Translate;
  /** Results. */
  out(line: string): void;
  /** Errors. */
  err(line: string): void;
  /** Asks for a new password; it never comes from the command line (AGENTS.md). */
  newPassword(): Promise<string>;
  /** The major version of `pg_dump` here, or `null` without one. */
  pgDumpMajor(): Promise<number | null>;
  /** Whether the server in this container answers its health check. */
  serverHealthy(): Promise<boolean>;
}

/** A refusal whose text is for the person at the terminal. */
export class CliError extends Error {}

const CONNECT_TIMEOUT_MS = 5_000;

export function openPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    application_name: 'vectora-cli',
  });
  // A connection lost while idle would otherwise crash the process; the next query reports it.
  pool.on('error', () => undefined);
  return pool;
}

/**
 * What to show of a database error: its code (`ECONNREFUSED`, `28P01`), never its message, which
 * may carry the connection string or data.
 */
export function errorCode(error: unknown): string {
  for (const e of [error, (error as { cause?: unknown } | null)?.cause]) {
    const code = (e as { code?: unknown } | null | undefined)?.code;
    if (typeof code === 'string') return code;
  }
  return 'unknown';
}

/** Runs one command; returns the exit code. */
export async function run(args: readonly string[], cli: Cli): Promise<number> {
  const [command, ...rest] = args;
  switch (command) {
    case 'doctor':
      return rest.length === 0 ? doctor(cli) : usage(cli);
    case 'create-admin':
    case 'reset-password': {
      const [email, ...more] = rest;
      // One argument only: a password typed after the email must not look accepted.
      if (!email || more.length > 0) return usage(cli);
      return account(command, email, cli);
    }
    case 'backup':
    case 'restore':
      cli.err(cli.t('cli.notImplemented', { command }));
      return 1;
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      cli.out(cli.t('cli.usage'));
      return 0;
    default:
      return usage(cli);
  }
}

function usage(cli: Cli): number {
  cli.err(cli.t('cli.usage'));
  return 1;
}

async function account(
  command: 'create-admin' | 'reset-password',
  email: string,
  cli: Cli,
): Promise<number> {
  const url = cli.env['DATABASE_URL']?.trim();
  if (!url) {
    cli.err(cli.t('cli.noDatabase'));
    return 1;
  }
  let pool: pg.Pool | undefined;
  try {
    pool = openPool(url);
    cli.out(await accountCommand(command, email, createDatabase(pool), cli));
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      cli.err(error.message);
      return 1;
    }
    if (error instanceof PromptCancelled) return 130;
    cli.err(cli.t('cli.databaseFailed', { code: errorCode(error) }));
    return 1;
  } finally {
    await pool?.end();
  }
}
