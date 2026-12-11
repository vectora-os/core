// SPDX-License-Identifier: AGPL-3.0-only
import {
  createDatabase,
  MigrationError,
  type PgTool,
  PgToolError,
} from '@vectora-os/db';
import type { Translate } from '@vectora-os/i18n';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { accountCommand } from './accounts.js';
import { backup } from './backup.js';
import { doctor } from './doctor.js';
import { PromptCancelled } from './prompts.js';
import { restore } from './restore.js';

/** What a command may touch, so tests run it without a process or a terminal. */
export interface Cli {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly t: Translate;
  /** Results. */
  out(line: string): void;
  /** Errors and progress. */
  err(line: string): void;
  /** Asks for a new password; it never comes from the command line (AGENTS.md). */
  newPassword(): Promise<string>;
  /** Asks before something that cannot be taken back; `false` without anyone to ask. */
  confirm(question: string): Promise<boolean>;
  readonly pgDump: PgTool;
  readonly pgRestore: PgTool;
  /** Whether the server in this container answers its health check. */
  serverHealthy(): Promise<boolean>;
}

/** A refusal whose text is for the person at the terminal. */
export class CliError extends Error {}

export const CONNECT_TIMEOUT_MS = 5_000;

/** The data folder, as the server has it. */
export function dataDir(env: Cli['env']): string {
  return resolve(env['VECTORA_DATA_DIR'] ?? '.vectora-data');
}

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
 * What to show of an unexpected error: its code (`ECONNREFUSED`, `28P01`), never its message, which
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
      return withDatabaseUrl(cli, async (url) => {
        const pool = openPool(url);
        try {
          cli.out(
            await accountCommand(command, email, createDatabase(pool), cli),
          );
        } finally {
          await pool.end();
        }
      });
    }
    case 'backup':
      if (rest.length > 0) return usage(cli);
      return withDatabaseUrl(cli, (url) => backup(cli, url));
    case 'restore': {
      const parsed = restoreArgs(rest);
      if (!parsed) return usage(cli);
      return withDatabaseUrl(cli, (url) =>
        restore(cli, url, parsed.backup, parsed),
      );
    }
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

function restoreArgs(args: string[]) {
  try {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: { yes: { type: 'boolean' }, 'no-backup': { type: 'boolean' } },
    });
    const [backup, ...more] = positionals;
    return backup && more.length === 0
      ? {
          backup,
          yes: values.yes === true,
          backupFirst: values['no-backup'] !== true,
        }
      : null;
  } catch {
    return null;
  }
}

/** Runs the work of a command and turns what goes wrong into a text and an exit code. */
async function withDatabaseUrl(
  cli: Cli,
  work: (databaseUrl: string) => Promise<void>,
): Promise<number> {
  const url = cli.env['DATABASE_URL']?.trim();
  if (!url) {
    cli.err(cli.t('cli.noDatabase'));
    return 1;
  }
  try {
    await work(url);
    return 0;
  } catch (error) {
    if (error instanceof PromptCancelled) return 130;
    if (error instanceof CliError || error instanceof MigrationError) {
      // MigrationError: the text is the runner's own and carries no data (packages/db).
      cli.err(error.message);
    } else if (error instanceof PgToolError) {
      cli.err(cli.t('backup.toolFailed', { detail: error.summary }));
    } else {
      cli.err(cli.t('cli.databaseFailed', { code: errorCode(error) }));
    }
    return 1;
  }
}
