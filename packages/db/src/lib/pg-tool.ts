// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { pgEnvFromUrl } from './pg-env.js';

/** A PostgreSQL client program: `pg_dump` or `pg_restore` from PATH, or a stand-in in tests. */
export interface PgTool {
  command: string;
  args?: string[];
}

const OUTPUT_LIMIT = 2_000;
/** Client certificate settings pass through; mode and root cert go through pgEnvFromUrl. */
const INHERITED_TLS = new Set(['PGSSLCERT', 'PGSSLKEY']);

/** The program could not be started (`exitCode` is `null`) or failed. */
export class PgToolError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = new.target.name;
  }

  /**
   * The program's own error lines. The rest of what it prints may quote rows of the database, so
   * it is not for showing.
   */
  get summary(): string {
    const lines = this.stderr
      .split(/\r?\n/)
      .filter((line) => /^pg_\w+: error: /.test(line));
    return lines.join('; ') || this.message;
  }
}

/** Runs the program with the connection in its environment only; resolves with its stdout. */
export function runPgTool(
  tool: PgTool,
  args: readonly string[],
  databaseUrl: string,
): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The connection comes from the URL only: no DATABASE_URL itself and no stray PG* settings reach
  // the program, except a client certificate. The inherited PGSSLMODE and PGSSLROOTCERT, which
  // node-pg honours too, are mapped to libpq by pgEnvFromUrl.
  delete env['DATABASE_URL'];
  for (const key of Object.keys(env)) {
    if (key.startsWith('PG') && !INHERITED_TLS.has(key)) delete env[key];
  }
  Object.assign(
    env,
    pgEnvFromUrl(databaseUrl, {
      PGSSLMODE: process.env['PGSSLMODE'],
      PGSSLROOTCERT: process.env['PGSSLROOTCERT'],
    }),
  );
  return new Promise((resolve, reject) => {
    const child = spawn(tool.command, [...(tool.args ?? []), ...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < OUTPUT_LIMIT) stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < OUTPUT_LIMIT) stderr += chunk.toString();
    });
    child.on('error', (error) =>
      reject(new PgToolError(error.message, null, '')),
    );
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else {
        reject(
          new PgToolError(
            `exit code ${code}`,
            code,
            stderr.trim().slice(0, OUTPUT_LIMIT),
          ),
        );
      }
    });
  });
}

/** The major version from `--version`: `pg_dump (PostgreSQL) 19.0` → 19. */
export function pgToolMajor(output: string): number | null {
  const match = /(\d+)(?:\.\d+)?/.exec(output.replace(/^[^)]*\)/, ''));
  return match ? Number(match[1]) : null;
}

export async function freeBytes(dir: string): Promise<number> {
  const fs = await statfs(dir);
  return fs.bavail * fs.bsize;
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

/** `20261211T153000Z`, for names of files. */
export function fileTimestamp(date = new Date()): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
}
