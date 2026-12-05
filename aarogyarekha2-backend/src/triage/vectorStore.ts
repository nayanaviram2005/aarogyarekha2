import type { PoolLike } from './persist.js';

export const VECTOR_DIMENSIONS = 768;

export interface RuleVectorRow { ruleId: string; kind: string; vector: number[] }
export interface RuleHit { ruleId: string; score: number }
export interface VectorStore {
  ready(): Promise<boolean>;
  has(model: string, ruleSet: string, count: number): Promise<boolean>;
  save(model: string, ruleSet: string, rows: RuleVectorRow[]): Promise<void>;
  nearest(model: string, ruleSet: string, query: number[], allowed: readonly string[], limit: number): Promise<RuleHit[]>;
}

const literal = (v: number[]) => `[${v.join(',')}]`;

export function makePgVectorStore(pool: PoolLike): VectorStore {
  let state: Promise<boolean> | null = null;
  const setup = async (): Promise<boolean> => {
    const db = await pool.connect();
    try {
      await db.query('create extension if not exists vector');
      await db.query(`create table if not exists public.triage_rule_vectors (
        model text not null, rule_set text not null, rule_id text not null, kind text not null,
        embedding vector(${VECTOR_DIMENSIONS}) not null, created_at timestamptz not null default now(),
        primary key (model, rule_set, rule_id, kind))`);
      await db.query('create index if not exists triage_rule_vectors_hnsw on public.triage_rule_vectors using hnsw (embedding vector_cosine_ops)');
      return true;
    } catch { return false; } finally { db.release(); }
  };
  const ready = () => (state ??= setup());
  return {
    ready,
    async has(model, ruleSet, count) {
      if (!(await ready())) return false;
      const db = await pool.connect();
      try {
        const r = await db.query('select count(*)::int as n from public.triage_rule_vectors where model = $1 and rule_set = $2', [model, ruleSet]);
        return Number(r.rows[0]?.n ?? 0) >= count;
      } catch { return false; } finally { db.release(); }
    },
    async save(model, ruleSet, rows) {
      if (!(await ready())) return;
      const db = await pool.connect();
      try {
        await db.query('begin');
        await db.query('delete from public.triage_rule_vectors where model = $1 and rule_set = $2', [model, ruleSet]);
        for (const r of rows) {
          if (r.vector.length !== VECTOR_DIMENSIONS) continue;
          await db.query('insert into public.triage_rule_vectors (model, rule_set, rule_id, kind, embedding) values ($1, $2, $3, $4, $5::vector)', [model, ruleSet, r.ruleId, r.kind, literal(r.vector)]);
        }
        await db.query('commit');
      } catch (e) { await db.query('rollback').catch(() => {}); throw e; } finally { db.release(); }
    },
    async nearest(model, ruleSet, query, allowed, limit) {
      const db = await pool.connect();
      try {
        const r = await db.query(
          `select rule_id, max(1 - (embedding <=> $1::vector)) as score
             from public.triage_rule_vectors
            where model = $2 and rule_set = $3 and rule_id = any($4::text[])
            group by rule_id order by score desc limit $5`,
          [literal(query), model, ruleSet, [...allowed], limit]);
        return r.rows.map((x: { rule_id: string; score: number | string }) => ({ ruleId: x.rule_id, score: Number(x.score) }));
      } finally { db.release(); }
    },
  };
}
