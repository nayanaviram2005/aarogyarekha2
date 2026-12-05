import { createHash } from 'node:crypto';
import type { Embedder } from '../ai/embed.js';
import { CONCEPTS, conceptText, systemsFor } from './ontology.js';
import type { PoolLike } from './persist.js';
import type { System } from './questionBank.js';
import { VECTOR_DIMENSIONS } from './vectorStore.js';

export const CONCEPT_BOOST = 0.06;

export interface OntologyIndex { systemsNear(query: number[]): Promise<Set<System>> }

const unit = (v: number[]) => { const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1; return v.map(x => x / n); };
const dot = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s; };
const literal = (v: number[]) => `[${v.join(',')}]`;
const hashOf = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16);

export function makeMemoryOntology(embedder: Embedder): OntologyIndex {
  let vectors: Promise<{ id: string; v: number[] }[]> | null = null;
  const load = () => (vectors ??= embedder.embed(CONCEPTS.map(conceptText), 'document').then(vs => CONCEPTS.map((c, i) => ({ id: c.id, v: unit(vs[i]!) }))));
  return {
    async systemsNear(query) {
      const q = unit(query);
      const best = (await load()).reduce((a, b) => (dot(q, b.v) > dot(q, a.v) ? b : a));
      return systemsFor([best.id]);
    },
  };
}

const NEAR_SQL = `
with recursive nearest as (select id from public.triage_concepts order by embedding <=> $1::vector limit 1),
up as (
  select c.id, c.parent, c.system from public.triage_concepts c where c.id in (select id from nearest)
  union select p.id, p.parent, p.system from public.triage_concepts p join up on p.id = up.parent
),
down as (
  select c.id, c.parent, c.system from public.triage_concepts c where c.id in (select id from nearest)
  union select k.id, k.parent, k.system from public.triage_concepts k join down on k.parent = down.id
)
select system from up union select system from down`;

export function makePgOntology(pool: PoolLike, embedder: Embedder): OntologyIndex {
  const fallback = makeMemoryOntology(embedder);
  let ready: Promise<boolean> | null = null;
  const ensure = async (): Promise<boolean> => {
    const db = await pool.connect();
    try {
      if ((await db.query("select to_regclass('public.triage_concepts') as t")).rows[0]?.t == null) return false;
      const have = new Map<string, string>((await db.query('select id, text_hash from public.triage_concepts')).rows.map((r: { id: string; text_hash: string }) => [r.id, r.text_hash]));
      const stale = CONCEPTS.filter(c => have.get(c.id) !== hashOf(conceptText(c)));
      if (stale.length === 0) return true;
      const vectors = await embedder.embed(stale.map(conceptText), 'document');
      await db.query('begin');
      for (let i = 0; i < stale.length; i++) {
        const c = stale[i]!; const v = vectors[i];
        if (!v || v.length !== VECTOR_DIMENSIONS) { await db.query('rollback'); return false; }
        await db.query(
          `insert into public.triage_concepts (id, system, parent, label, synonyms, text_hash, embedding) values ($1, $2, $3, $4, $5, $6, $7::vector)
           on conflict (id) do update set system = excluded.system, parent = excluded.parent, label = excluded.label, synonyms = excluded.synonyms, text_hash = excluded.text_hash, embedding = excluded.embedding`,
          [c.id, c.system, c.parent, c.label, c.synonyms, hashOf(conceptText(c)), literal(v)]);
      }
      await db.query('commit');
      return true;
    } catch { await db.query('rollback').catch(() => {}); return false; } finally { db.release(); }
  };
  return {
    async systemsNear(query) {
      if (!(await (ready ??= ensure())) || query.length !== VECTOR_DIMENSIONS) return fallback.systemsNear(query);
      const db = await pool.connect();
      try {
        const r = await db.query(NEAR_SQL, [literal(query)]);
        return new Set<System>(r.rows.map((x: { system: System }) => x.system));
      } catch { return fallback.systemsNear(query); } finally { db.release(); }
    },
  };
}
