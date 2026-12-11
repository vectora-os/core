// SPDX-License-Identifier: AGPL-3.0-only
// Test-only stand-in for pg_dump and pg_restore: runs the real ones inside the Testcontainers
// Postgres, so tests need no PostgreSQL client on the host. argv: <tool> <its arguments…>. The
// connection comes from PGUSER/PGPASSWORD/PGDATABASE, which `docker exec -e NAME` copies from this
// process's environment; files of the host travel through stdin and stdout.
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const container = process.env.VECTORA_TEST_PG_CONTAINER;
const [tool, ...args] = process.argv.slice(2);
const output = args.find((a) => a.startsWith('--file='))?.slice(7);
const input =
  tool === 'pg_restore' && !args.at(-1)?.startsWith('--') ? args.at(-1) : null;
const connects = !args.includes('--version') && !args.includes('--list');

const child = spawn(
  'docker',
  [
    'exec',
    '-i',
    '-e',
    'PGUSER',
    '-e',
    'PGPASSWORD',
    '-e',
    'PGDATABASE',
    container,
    tool,
    ...(connects ? ['-h', '127.0.0.1', '-p', '5432'] : []),
    ...args.filter((a) => !a.startsWith('--file=') && a !== input),
  ],
  { stdio: ['pipe', output ? 'pipe' : 'inherit', 'inherit'] },
);
const exited = new Promise((resolve) => child.on('close', resolve));
const copies = [];
if (input) {
  // pg_restore may stop reading early, at the first error.
  copies.push(
    pipeline(createReadStream(input), child.stdin).catch(() => undefined),
  );
} else child.stdin.end();
if (output) {
  copies.push(pipeline(child.stdout, createWriteStream(output)));
}
const [code] = await Promise.all([exited, ...copies]);
process.exit(code ?? 1);
