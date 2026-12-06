// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MIGRATIONS_FOLDER } from '../index.js';
import {
  MemoryLogger,
  PostgresTestbed,
  writeMigrations,
} from '../testing/postgres.testing.js';
import { drizzleStep } from './drizzle-step.js';
import { runMigrations } from './runner.js';

/**
 * Migration 0006 (VX-130) on a database with data: the fixed statuses become per-project ones and
 * issues and their history move to them without loss.
 */
const testbed = new PostgresTestbed();

const OLD_TO_NEW: Record<string, { name: string; type: string }> = {
  backlog: { name: 'Backlog', type: 'backlog' },
  todo: { name: 'Todo', type: 'unstarted' },
  in_progress: { name: 'In progress', type: 'started' },
  in_review: { name: 'In review', type: 'started' },
  done: { name: 'Done', type: 'done' },
  canceled: { name: 'Canceled', type: 'canceled' },
};

interface JournalEntry {
  tag: string;
  when: number;
}

/** The bundled migrations up to and including `lastTag`, as they are. */
async function bundledUpTo(lastTag: string) {
  const journal = JSON.parse(
    await readFile(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: JournalEntry[] };
  const end = journal.entries.findIndex((e) => e.tag === lastTag);
  expect(end).toBeGreaterThanOrEqual(0);
  return Promise.all(
    journal.entries.slice(0, end + 1).map(async (e) => ({
      tag: e.tag,
      when: e.when,
      sql: await readFile(join(MIGRATIONS_FOLDER, `${e.tag}.sql`), 'utf8'),
    })),
  );
}

async function migrate(url: string, folder: string): Promise<void> {
  await runMigrations({
    databaseUrl: url,
    steps: [drizzleStep(folder)],
    backup: null,
    logger: new MemoryLogger(),
  });
}

beforeAll(async () => {
  await testbed.start();
}, 120_000);

afterAll(async () => {
  await testbed.stop();
});

describe('migration 0006_issue_statuses (PG 19, Testcontainers)', () => {
  it('moves issues and their history to per-project statuses without loss', async () => {
    const url = await testbed.database();
    const before = await writeMigrations(
      await testbed.tempDir('vectora-0005-'),
      await bundledUpTo('0005_issue_relations'),
    );
    await migrate(url, before);

    // Two projects; VX has an issue in every former status with a history, CORE one issue and none.
    await testbed.query(
      url,
      `INSERT INTO app_user (id, email, password_hash) VALUES
         ('00000000-0000-7000-8000-000000000001', 'ada@example.test', 'x');
       INSERT INTO project (id, key, name) VALUES
         ('00000000-0000-7000-8000-0000000000a1', 'VX', 'Vectora'),
         ('00000000-0000-7000-8000-0000000000a2', 'CORE', 'Core'),
         ('00000000-0000-7000-8000-0000000000a3', 'EMPTY', 'No issues');
       INSERT INTO issue (project_id, number, title, status, created_by)
         SELECT '00000000-0000-7000-8000-0000000000a1', n, 'Issue ' || n, s,
                '00000000-0000-7000-8000-000000000001'
         FROM unnest(ARRAY['backlog','todo','in_progress','in_review','done','canceled'])
           WITH ORDINALITY AS t(s, n);
       INSERT INTO issue (project_id, number, title, status)
         VALUES ('00000000-0000-7000-8000-0000000000a2', 1, 'Core issue', 'in_review');
       INSERT INTO issue_status_history (issue_id, from_status, to_status, changed_by)
         SELECT id, NULL, 'backlog', created_by FROM issue;
       INSERT INTO issue_status_history (issue_id, from_status, to_status)
         SELECT id, 'backlog', status FROM issue WHERE status <> 'backlog';`,
    );
    const issuesBefore = await testbed.query<{ id: string; status: string }>(
      url,
      'SELECT id, status FROM issue ORDER BY id',
    );
    const historyBefore = await testbed.query<{
      id: string;
      from_status: string | null;
      to_status: string;
    }>(url, 'SELECT id, from_status, to_status FROM issue_status_history');

    await migrate(url, MIGRATIONS_FOLDER);

    // Every project, with or without issues, has the six statuses in order, Backlog the default.
    const statuses = await testbed.query<{
      key: string;
      names: string[];
      types: string[];
      defaults: string[];
    }>(
      url,
      `SELECT p.key,
              array_agg(s.name ORDER BY s.position) AS names,
              array_agg(s.type ORDER BY s.position) AS types,
              array_agg(s.name) FILTER (WHERE s.is_default) AS defaults
       FROM project p JOIN issue_status s ON s.project_id = p.id
       GROUP BY p.key ORDER BY p.key`,
    );
    expect(statuses.map((s) => s.key)).toEqual(['CORE', 'EMPTY', 'VX']);
    for (const s of statuses) {
      expect(s.names).toEqual(Object.values(OLD_TO_NEW).map((v) => v.name));
      expect(s.types).toEqual(Object.values(OLD_TO_NEW).map((v) => v.type));
      expect(s.defaults).toEqual(['Backlog']);
    }

    // Each issue is in the same status as before, of its own project.
    const issuesAfter = await testbed.query<{
      id: string;
      name: string;
      own: boolean;
    }>(
      url,
      `SELECT i.id, s.name, s.project_id = i.project_id AS own
       FROM issue i JOIN issue_status s ON s.id = i.status_id ORDER BY i.id`,
    );
    expect(issuesAfter).toEqual(
      issuesBefore.map((i) => ({
        id: i.id,
        name: OLD_TO_NEW[i.status]?.name,
        own: true,
      })),
    );

    // The history keeps every entry, with the status, its name and type of that moment.
    const historyAfter = await testbed.query<{
      id: string;
      from_name: string | null;
      from_type: string | null;
      from_ok: boolean | null;
      to_name: string;
      to_type: string;
      to_ok: boolean;
    }>(
      url,
      `SELECT h.id,
              h.from_status_name AS from_name, h.from_status_type AS from_type,
              fs.name = h.from_status_name AND fs.project_id = i.project_id AS from_ok,
              h.to_status_name AS to_name, h.to_status_type AS to_type,
              ts.name = h.to_status_name AND ts.project_id = i.project_id AS to_ok
       FROM issue_status_history h
       JOIN issue i ON i.id = h.issue_id
       LEFT JOIN issue_status fs ON fs.id = h.from_status_id
       JOIN issue_status ts ON ts.id = h.to_status_id`,
    );
    expect(historyAfter).toHaveLength(historyBefore.length);
    const byId = new Map(historyAfter.map((h) => [h.id, h]));
    for (const h of historyBefore) {
      const after = byId.get(h.id);
      const from = h.from_status ? OLD_TO_NEW[h.from_status] : undefined;
      const to = OLD_TO_NEW[h.to_status];
      expect(after).toEqual({
        id: h.id,
        from_name: from?.name ?? null,
        from_type: from?.type ?? null,
        from_ok: from ? true : null,
        to_name: to?.name,
        to_type: to?.type,
        to_ok: true,
      });
    }

    // The old text columns are gone, and an issue cannot take another project's status.
    const columns = await testbed.query<{ column_name: string }>(
      url,
      `SELECT column_name FROM information_schema.columns
       WHERE table_name IN ('issue', 'issue_status_history')
         AND column_name IN ('status', 'from_status', 'to_status')`,
    );
    expect(columns).toEqual([]);
    await expect(
      testbed.query(
        url,
        `UPDATE issue SET status_id = (
           SELECT s.id FROM issue_status s JOIN project p ON p.id = s.project_id
           WHERE p.key = 'CORE' LIMIT 1)
         WHERE project_id = '00000000-0000-7000-8000-0000000000a1'`,
      ),
    ).rejects.toThrow(/issue_status_id_fk/);
  });
});
