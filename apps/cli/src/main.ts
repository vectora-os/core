#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { terminalLocale, translator } from '@vectora-os/i18n';
import { CATALOGS } from '@vectora-os/i18n/catalogs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { CliError, run } from './cli.js';
import {
  PasswordsDiffer,
  pipedPassword,
  typedPassword,
} from './password-input.js';

const locale = terminalLocale(process.env);
const t = translator(locale, CATALOGS[locale]);

process.exitCode = await run(process.argv.slice(2), {
  env: process.env,
  t,
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  newPassword: async () => {
    if (!process.stdin.isTTY) return pipedPassword(process.stdin);
    try {
      return await typedPassword(process.stdin, process.stderr, t);
    } catch (error) {
      if (error instanceof PasswordsDiffer) {
        throw new CliError(t('cli.passwordsDiffer'));
      }
      throw error;
    }
  },
  pgDumpMajor: async () => {
    try {
      const { stdout } = await promisify(execFile)('pg_dump', ['--version']);
      return Number(/\(PostgreSQL\) (\d+)/.exec(stdout)?.[1] ?? NaN) || null;
    } catch {
      return null;
    }
  },
  serverHealthy: async () => {
    try {
      const port = process.env['PORT'] || '8080';
      const reply = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(5_000),
      });
      return reply.ok;
    } catch {
      return false;
    }
  },
});
