// SPDX-License-Identifier: AGPL-3.0-only
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import pg from 'pg';
import { STORAGE_PROTOTYPE_SQL } from '../../testing/storage-prototype.sql.js';
import {
  createEmbeddingIndexSql,
  dropEmbeddingIndexSql,
  embeddingIndexName,
  embeddingIndexStateSql,
  nearestChunksSql,
  toVectorLiteral,
} from './storage.js';

/** The Postgres that ships (deploy/docker-compose.yml). */
const POSTGRES_IMAGE = 'pgvector/pgvector:1.0.0-pg19-bookworm';

let container: StartedPostgreSqlContainer;
let db: pg.Client;

/** A deterministic unit vector "about" a topic: topics differ in which axis dominates. */
function topicVector(topic: number, dimension: number, noise = 0): number[] {
  const v = Array.from({ length: dimension }, (_, i) =>
    i === topic % dimension ? 1 : 0.05 * Math.sin(i + noise),
  );
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / n);
}

async function createSet(
  client: pg.ClientBase,
  model: string,
  dimension: number,
  status: 'building' | 'active',
): Promise<number> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO embedding_set (provider, model, dimension, status, activated_at)
     VALUES ('ollama', $1, $2, $3, CASE WHEN $3 = 'active' THEN now() END) RETURNING id`,
    [model, dimension, status],
  );
  return Number(rows[0]?.id);
}

async function addChunk(body: string): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `WITH s AS (INSERT INTO knowledge_source (title) VALUES ('doc') RETURNING id),
          v AS (INSERT INTO source_version (source_id) SELECT id FROM s RETURNING id)
     INSERT INTO knowledge_chunk (version_id, ord, body) SELECT id, 0, $1 FROM v RETURNING id`,
    [body],
  );
  return Number(rows[0]?.id);
}

async function embed(
  client: pg.ClientBase,
  setId: number,
  chunkId: number,
  vector: number[],
): Promise<void> {
  await client.query(
    'INSERT INTO knowledge_embedding (set_id, chunk_id, embedding) VALUES ($1, $2, $3::vector)',
    [setId, chunkId, toVectorLiteral(vector)],
  );
  await client.query(
    'UPDATE source_version SET set_id = $1 WHERE id = (SELECT version_id FROM knowledge_chunk WHERE id = $2)',
    [setId, chunkId],
  );
}

async function nearest(
  client: pg.ClientBase,
  setId: number,
  dimension: number,
  query: number[],
  limit = 3,
): Promise<number[]> {
  const { rows } = await client.query<{ chunk_id: string }>(
    nearestChunksSql(setId, dimension),
    [toVectorLiteral(query), limit],
  );
  return rows.map((r) => Number(r.chunk_id));
}

async function activeSet(client: pg.ClientBase): Promise<number | null> {
  const { rows } = await client.query<{ id: string }>(
    "SELECT id FROM embedding_set WHERE status = 'active'",
  );
  return rows[0] ? Number(rows[0].id) : null;
}

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  db = new pg.Client({ connectionString: container.getConnectionUri() });
  await db.connect();
  await db.query(STORAGE_PROTOTYPE_SQL);
}, 180_000);

afterAll(async () => {
  await db?.end();
  await container?.stop();
});

describe('embedding storage prototype (pgvector 0.8.7, PG 19)', () => {
  const chunks: number[] = [];
  let setA = 0;
  let setB = 0;

  it('searches with FTS when no embedding set exists (embeddings off)', async () => {
    for (const body of [
      'Upgrades run database migrations under an advisory lock.',
      'Agent tokens are hashed and can be revoked.',
      'The healthcheck waits for the pre-migration backup.',
      'Approvals come only from a human with a role.',
    ]) {
      chunks.push(await addChunk(body));
    }
    expect(await activeSet(db)).toBeNull();
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM knowledge_chunk WHERE tsv @@ websearch_to_tsquery('simple', $1)
       ORDER BY ts_rank_cd(tsv, websearch_to_tsquery('simple', $1)) DESC`,
      ['advisory lock'],
    );
    expect(rows.map((r) => Number(r.id))).toEqual([chunks[0]]);
  });

  it('set A (8 dims): embeds, builds its partial HNSW index concurrently, the planner uses it', async () => {
    setA = await createSet(db, 'model-a', 8, 'active');
    for (const [i, id] of chunks.entries())
      await embed(db, setA, id, topicVector(i, 8));
    await db.query(createEmbeddingIndexSql(setA, 8));

    expect(await nearest(db, setA, 8, topicVector(2, 8, 0.3), 1)).toEqual([
      chunks[2],
    ]);

    await db.query('BEGIN');
    try {
      // Few rows: force the index to prove the query expression matches the partial index.
      await db.query('SET LOCAL enable_seqscan = off');
      const { rows } = await db.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN ${nearestChunksSql(setA, 8).replace('$2', '3')}`,
        [toVectorLiteral(topicVector(1, 8))],
      );
      expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toContain(
        embeddingIndexName(setA),
      );
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('rejects a vector of another dimension in a set: the trigger first, the partial index too', async () => {
    const id = await addChunk('stray');
    await expect(embed(db, setA, id, topicVector(0, 12))).rejects.toThrow(
      /embedding set \d+ expects 8 dimensions, got 12/,
    );
    await db.query(
      'ALTER TABLE knowledge_embedding DISABLE TRIGGER knowledge_embedding_dimension',
    );
    try {
      await expect(embed(db, setA, id, topicVector(0, 12))).rejects.toThrow(
        /expected 8 dimensions, not 12/,
      );
    } finally {
      await db.query(
        'ALTER TABLE knowledge_embedding ENABLE TRIGGER knowledge_embedding_dimension',
      );
    }
    await db.query('DELETE FROM knowledge_chunk WHERE id = $1', [id]);
  });

  it('a building set without an index still refuses a wrong dimension', async () => {
    const building = await createSet(db, 'model-w', 8, 'building');
    try {
      await expect(
        embed(db, building, chunks[0] ?? 0, topicVector(0, 5)),
      ).rejects.toThrow(/expects 8 dimensions, got 5/);
    } finally {
      await db.query('DELETE FROM embedding_set WHERE id = $1', [building]);
    }
  });

  it('detects an INVALID index left by a failed concurrent build and rebuilds it', async () => {
    const setW = await createSet(db, 'model-w', 8, 'building');
    try {
      for (const [i, id] of chunks.entries()) {
        await embed(db, setW, id, topicVector(i, 8));
      }
      // A wrong vector that got in some other way (here: the trigger switched off).
      await db.query(
        'ALTER TABLE knowledge_embedding DISABLE TRIGGER knowledge_embedding_dimension',
      );
      await db.query(
        'UPDATE knowledge_embedding SET embedding = $1::vector WHERE set_id = $2 AND chunk_id = $3',
        [toVectorLiteral(topicVector(0, 6)), setW, chunks[0]],
      );
      await db.query(
        'ALTER TABLE knowledge_embedding ENABLE TRIGGER knowledge_embedding_dimension',
      );

      await expect(db.query(createEmbeddingIndexSql(setW, 8))).rejects.toThrow(
        /expected 8 dimensions, not 6/,
      );
      expect((await db.query(embeddingIndexStateSql(setW))).rows).toEqual([
        { valid: false },
      ]);
      // A retried job: IF NOT EXISTS skips the invalid index silently.
      await db.query(
        'DELETE FROM knowledge_embedding WHERE set_id = $1 AND chunk_id = $2',
        [setW, chunks[0]],
      );
      await db.query(createEmbeddingIndexSql(setW, 8));
      expect((await db.query(embeddingIndexStateSql(setW))).rows).toEqual([
        { valid: false },
      ]);
      // What the reindex job does before a switch: drop the invalid index and build it again.
      await db.query(dropEmbeddingIndexSql(setW));
      expect((await db.query(embeddingIndexStateSql(setW))).rows).toEqual([]);
      await db.query(createEmbeddingIndexSql(setW, 8));
      expect((await db.query(embeddingIndexStateSql(setW))).rows).toEqual([
        { valid: true },
      ]);
    } finally {
      await db.query(dropEmbeddingIndexSql(setW));
      await db.query('DELETE FROM embedding_set WHERE id = $1', [setW]);
    }
  });

  it('allows only one active set', async () => {
    await expect(createSet(db, 'model-x', 8, 'active')).rejects.toThrow(
      /embedding_set_one_active/,
    );
  });

  it('reindex to set B (12 dims): dual writes, backfill, index, atomic switch, old set dropped later', async () => {
    setB = await createSet(db, 'model-b', 12, 'building');

    // A chunk added during the reindex is written to both sets.
    const added = await addChunk(
      'Partial HNSW indexes keep embedding sets apart.',
    );
    await embed(db, setA, added, topicVector(4, 8));
    await embed(db, setB, added, topicVector(4, 12));
    chunks.push(added);

    // Backfill: every current version not yet in set B (the queue job knowledge.reindex).
    const { rows: todo } = await db.query<{ id: string }>(
      `SELECT c.id FROM knowledge_chunk c JOIN source_version v ON v.id = c.version_id
       WHERE v.set_id IS DISTINCT FROM $1 ORDER BY c.id`,
      [setB],
    );
    expect(todo.map((r) => Number(r.id))).toEqual(chunks.slice(0, 4));
    for (const { id } of todo) {
      await embed(
        db,
        setB,
        Number(id),
        topicVector(chunks.indexOf(Number(id)), 12),
      );
    }
    await db.query(createEmbeddingIndexSql(setB, 12));
    // Switch only onto a valid index.
    expect((await db.query(embeddingIndexStateSql(setB))).rows).toEqual([
      { valid: true },
    ]);

    // Readers keep using A until the switch.
    expect(await activeSet(db)).toBe(setA);

    // A reader whose transaction started before the switch keeps a consistent view.
    const reader = new pg.Client({
      connectionString: container.getConnectionUri(),
    });
    await reader.connect();
    try {
      await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      expect(await activeSet(reader)).toBe(setA);

      await db.query('BEGIN');
      await db.query(
        "UPDATE embedding_set SET status = 'retired', retired_at = now() WHERE id = $1",
        [setA],
      );
      await db.query(
        "UPDATE embedding_set SET status = 'active', activated_at = now() WHERE id = $1",
        [setB],
      );
      await db.query('COMMIT');

      expect(await activeSet(reader)).toBe(setA);
      expect(await nearest(reader, setA, 8, topicVector(4, 8), 1)).toEqual([
        added,
      ]);
      await reader.query('COMMIT');
    } finally {
      await reader.end();
    }

    expect(await activeSet(db)).toBe(setB);
    expect(await nearest(db, setB, 12, topicVector(4, 12, 0.7), 1)).toEqual([
      added,
    ]);

    // After a pause, the retired set goes: index first (concurrently), then its vectors.
    await db.query(dropEmbeddingIndexSql(setA));
    await db.query('DELETE FROM embedding_set WHERE id = $1', [setA]);
    const { rows: left } = await db.query<{ set_id: string; n: string }>(
      'SELECT set_id, count(*)::text AS n FROM knowledge_embedding GROUP BY set_id',
    );
    expect(left).toEqual([{ set_id: String(setB), n: '5' }]);
    const { rows: indexes } = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename = 'knowledge_embedding' AND indexname LIKE '%hnsw'",
    );
    expect(indexes.map((r) => r.indexname)).toEqual([embeddingIndexName(setB)]);
  });

  it('stores and indexes 2001–4000 dimensions as halfvec', async () => {
    const setC = await createSet(db, 'model-c', 3072, 'building');
    for (const [i, id] of chunks.entries()) {
      await db.query(
        'INSERT INTO knowledge_embedding (set_id, chunk_id, embedding) VALUES ($1, $2, $3::vector)',
        [setC, id, toVectorLiteral(topicVector(i * 100, 3072))],
      );
    }
    await db.query(createEmbeddingIndexSql(setC, 3072));
    expect(
      await nearest(db, setC, 3072, topicVector(300, 3072, 0.2), 1),
    ).toEqual([chunks[3]]);
    // vector(3072) cannot be indexed by HNSW: why halfvec is needed.
    await expect(
      db.query(
        `CREATE INDEX ON knowledge_embedding USING hnsw ((embedding::vector(3072)) vector_cosine_ops) WHERE set_id = ${setC}`,
      ),
    ).rejects.toThrow(/2000 dimensions/);
  });
});
