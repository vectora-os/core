// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Manual embeddings benchmark (VX-5). Not part of CI or `pnpm verify`: it needs an Ollama you
 * started yourself and Docker for Postgres.
 *
 *   pnpm nx run knowledge:bench
 *
 * Environment:
 *   BENCH_OLLAMA      label=url pairs, default "local=http://127.0.0.1:11434"
 *                     e.g. "gpu=http://127.0.0.1:11434,cpu=http://127.0.0.1:11435"
 *   BENCH_MODELS      default "nomic-embed-text,embeddinggemma,all-minilm"
 *   BENCH_OUT         result file, default eval/results/<date>.json
 *
 * Quality: recall@5, recall@10, MRR@10, nDCG@10 on the golden set for FTS (Postgres), vector
 * (exact cosine) and hybrid (RRF of the FTS and vector top 50). Speed: chunks per second for the
 * whole corpus in batches of 64, p50/p95 of embedding one query.
 */
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { mkdir, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  chunkText,
  loadGoldenSet,
  type GoldenQuery,
} from '../src/testing/golden-set.js';
import {
  createEmbeddingProvider,
  dotProduct,
  meanMetrics,
  percentile,
  queryMetrics,
  rankByCosine,
  reciprocalRankFusion,
  type QueryMetrics,
} from '../src/index.js';

const TOP = 50;
const here = dirname(fileURLToPath(import.meta.url));

type ByType = Record<'all' | GoldenQuery['type'], QueryMetrics>;

interface ModelResult {
  endpoint: string;
  model: string;
  dimension: number;
  chunksPerSecond: number;
  indexSeconds: number;
  queryP50Ms: number;
  queryP95Ms: number;
  /** hybrid: RRF with equal weights (plan); hybridWeighted: FTS at weight 0.5 (comparison). */
  quality: Record<'vector' | 'hybrid' | 'hybridWeighted', ByType>;
}

function summarize(
  queries: GoldenQuery[],
  rankings: Map<string, string[]>,
): ByType {
  const per = (type?: GoldenQuery['type']) =>
    meanMetrics(
      queries
        .filter((q) => !type || q.type === type)
        .map((q) =>
          queryMetrics(
            rankings.get(q.id) ?? [],
            new Map(Object.entries(q.relevant)),
          ),
        ),
    );
  return {
    all: per(),
    lexical: per('lexical'),
    paraphrase: per('paraphrase'),
    'cross-lingual': per('cross-lingual'),
  };
}

/**
 * Baseline FTS (the product's FTS is its own task): chunks are stemmed with the config of their
 * language (english, russian; simple for Ukrainian, which Postgres has no dictionary for). The
 * query's words are OR-ed, stemmed with english and russian (both drop their stop words), plus
 * Cyrillic words of 4+ letters as-is for the Ukrainian chunks. Plain OR over the simple config
 * would match on "the", "how", "що" and flood the ranking.
 */
async function ftsRankings(
  db: pg.Client,
  queries: GoldenQuery[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const q of queries) {
    const cyrillic = (q.query.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [])
      .filter((w) => w.length >= 4 && /[а-яіїєґ]/.test(w))
      .map((w) => w.replace(/'/g, ''));
    const { rows } = await db.query<{ id: string }>(
      `WITH q AS (
         SELECT (replace(plainto_tsquery('english', $1)::text, '&', '|'))::tsquery
             || (replace(plainto_tsquery('russian', $1)::text, '&', '|'))::tsquery
             || (replace(plainto_tsquery('simple', $2)::text, '&', '|'))::tsquery AS tsq)
       SELECT id FROM chunk, q WHERE tsv @@ q.tsq
       ORDER BY ts_rank_cd(tsv, q.tsq, 1) DESC, id LIMIT ${TOP}`,
      [q.query, cyrillic.join(' ')],
    );
    out.set(
      q.id,
      rows.map((r) => r.id),
    );
  }
  return out;
}

async function main(): Promise<void> {
  const endpoints = (
    process.env['BENCH_OLLAMA'] ?? 'local=http://127.0.0.1:11434'
  )
    .split(',')
    .map((pair) => {
      const [label, url] = pair.split('=');
      if (!label || !url) throw new Error(`BENCH_OLLAMA: bad pair "${pair}"`);
      return { label, url };
    });
  const models = (
    process.env['BENCH_MODELS'] ?? 'nomic-embed-text,embeddinggemma,all-minilm'
  ).split(',');
  const { chunks, queries } = await loadGoldenSet();
  console.log(`golden set: ${chunks.length} chunks, ${queries.length} queries`);

  const container = await new PostgreSqlContainer(
    'pgvector/pgvector:1.0.0-pg19-bookworm',
  ).start();
  const db = new pg.Client({ connectionString: container.getConnectionUri() });
  await db.connect();
  let fts: ByType;
  let ftsLists: Map<string, string[]>;
  try {
    await db.query(
      `CREATE TABLE chunk (id text PRIMARY KEY, lang text, body text, tsv tsvector)`,
    );
    for (const c of chunks) {
      const config =
        c.lang === 'en' ? 'english' : c.lang === 'ru' ? 'russian' : 'simple';
      await db.query(
        `INSERT INTO chunk VALUES ($1, $2, $3, to_tsvector($4::regconfig, $3))`,
        [c.id, c.lang, chunkText(c), config],
      );
    }
    ftsLists = await ftsRankings(db, queries);
    fts = summarize(queries, ftsLists);
  } finally {
    await db.end();
    await container.stop();
  }

  const results: ModelResult[] = [];
  const adapterChecks: { model: string; minCosine: number }[] = [];
  for (const endpoint of endpoints) {
    for (const model of models) {
      const provider = await createEmbeddingProvider({
        provider: 'ollama',
        baseUrl: endpoint.url,
        model,
      });
      if (!provider) throw new Error('unexpected: provider is off');
      const texts = chunks.map(chunkText);
      // Warm-up with a full batch: loads the model and the batch path; not timed.
      await provider.embed(texts.slice(0, 64), 'document');

      const started = performance.now();
      const vectors = await provider.embed(texts, 'document');
      const indexSeconds = (performance.now() - started) / 1000;
      const docs = new Map(
        chunks.map((c, i) => [c.id, vectors[i] ?? new Float32Array()]),
      );

      const latencies: number[] = [];
      const vectorLists = new Map<string, string[]>();
      const hybridLists = new Map<string, string[]>();
      const weightedLists = new Map<string, string[]>();
      const queryVectors: Float32Array[] = [];
      for (const q of queries) {
        const t = performance.now();
        const [qv = new Float32Array()] = await provider.embed(
          [q.query],
          'query',
        );
        latencies.push(performance.now() - t);
        queryVectors.push(qv);
        const ranked = rankByCosine(qv, docs).slice(0, TOP);
        vectorLists.set(q.id, ranked);
        hybridLists.set(
          q.id,
          reciprocalRankFusion([ftsLists.get(q.id) ?? [], ranked]),
        );
        weightedLists.set(
          q.id,
          reciprocalRankFusion(
            [ftsLists.get(q.id) ?? [], ranked],
            60,
            [0.5, 1],
          ),
        );
      }
      const result: ModelResult = {
        endpoint: endpoint.label,
        model,
        dimension: provider.dimension,
        chunksPerSecond: chunks.length / indexSeconds,
        indexSeconds,
        queryP50Ms: percentile(latencies, 0.5),
        queryP95Ms: percentile(latencies, 0.95),
        quality: {
          vector: summarize(queries, vectorLists),
          hybrid: summarize(queries, hybridLists),
          hybridWeighted: summarize(queries, weightedLists),
        },
      };
      results.push(result);
      console.log(
        `${endpoint.label} ${model} (${provider.dimension}d): ${result.chunksPerSecond.toFixed(1)} chunks/s, ` +
          `query p50 ${result.queryP50Ms.toFixed(1)} ms p95 ${result.queryP95Ms.toFixed(1)} ms, ` +
          `hybrid nDCG@10 ${result.quality.hybrid.all.ndcg10.toFixed(3)}`,
      );

      // The BYOK adapter against Ollama's own OpenAI-compatible endpoint: same vectors expected.
      if (endpoint === endpoints[0]) {
        const byok = await createEmbeddingProvider({
          provider: 'openai-compatible',
          baseUrl: `${endpoint.url}/v1`,
          model,
        });
        const sample = queries.slice(0, 10).map((q) => q.query);
        if (!byok) throw new Error('unexpected: provider is off');
        const viaOpenAi = await byok.embed(sample, 'query');
        let minCosine = 1;
        viaOpenAi.forEach((v, i) => {
          const native = queryVectors[i] ?? new Float32Array(v.length);
          minCosine = Math.min(minCosine, dotProduct(v, native));
        });
        adapterChecks.push({ model, minCosine });
        console.log(
          `  openai-compatible adapter vs native: min cosine ${minCosine.toFixed(5)}`,
        );
      }
    }
  }

  const machine = {
    platform: `${platform()} ${release()} ${arch()}`,
    cpu: cpus()[0]?.model.trim(),
    cpuThreads: cpus().length,
    memoryGb: Math.round(totalmem() / 1024 ** 3),
    node: process.version,
    date: new Date().toISOString(),
  };
  const out =
    process.env['BENCH_OUT'] ??
    join(here, 'results', `${machine.date.slice(0, 10)}.json`);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(
    out,
    JSON.stringify(
      {
        machine,
        corpus: { chunks: chunks.length, queries: queries.length },
        fts,
        results,
        adapterChecks,
      },
      null,
      2,
    ),
  );
  console.log(`\nwritten ${out}`);

  const fmt = (m: QueryMetrics) =>
    [m.recall5, m.recall10, m.mrr10, m.ndcg10]
      .map((x) => x.toFixed(3))
      .join(' | ');
  console.log(
    '\n| Mode | Model | R@5 | R@10 | MRR@10 | nDCG@10 |\n| --- | --- | --- | --- | --- | --- |',
  );
  console.log(`| FTS | — | ${fmt(fts.all)} |`);
  for (const r of results.filter((x) => x.endpoint === endpoints[0]?.label)) {
    for (const mode of ['vector', 'hybrid', 'hybridWeighted'] as const) {
      console.log(`| ${mode} | ${r.model} | ${fmt(r.quality[mode].all)} |`);
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
