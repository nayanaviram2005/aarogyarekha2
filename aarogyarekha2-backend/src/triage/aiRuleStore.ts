import type { AiCheck } from '../ai/draftChecks.js';
import type { Embedder } from '../ai/embed.js';
import type { PoolLike } from './persist.js';
import type { Tier } from './types.js';
import { VECTOR_DIMENSIONS } from './vectorStore.js';

export const REUSE_ANCHOR_SIMILARITY = 0.78;
export const REUSE_FLOOR_SIMILARITY = 0.7;
export type AiRuleStatus = 'unreviewed' | 'approved' | 'rejected';

export interface AiRuleStore {
  recall(query: number[], limit: number, anchor?: number, floor?: number): Promise<AiCheck[]>;
  remember(checks: readonly AiCheck[], embedder: Embedder): Promise<number>;
  counts(): Promise<{ total: number; unreviewed: number; approved: number; rejected: number }>;
}

const literal = (v: number[]) => `[${v.join(',')}]`;
const textOf = (c: AiCheck) => `${c.label}. ${c.question}`;

export function makeAiRuleStore(pool: PoolLike): AiRuleStore {
  const available = async (db: { query(sql: string): Promise<{ rows: { t: string | null }[] }> }) => (await db.query("select to_regclass('public.triage_ai_rules') as t")).rows[0]?.t != null;
  return {
    async recall(query, limit, anchor = REUSE_ANCHOR_SIMILARITY, floor = REUSE_FLOOR_SIMILARITY) {
      if (query.length !== VECTOR_DIMENSIONS) return [];
      const db = await pool.connect();
      try {
        if (!(await available(db))) return [];
        const r = await db.query(
          `select sign, tier, label, question, 1 - (embedding <=> $1::vector) as sim
             from public.triage_ai_rules
            where status <> 'rejected' and 1 - (embedding <=> $1::vector) >= $2
            order by embedding <=> $1::vector limit $3`,
          [literal(query), floor, limit]);
        if (r.rows.length === 0 || Number(r.rows[0].sim) < anchor) return [];
        const signs = r.rows.map((x: { sign: string }) => x.sign);
        if (signs.length) await db.query('update public.triage_ai_rules set uses = uses + 1, last_used_at = now() where sign = any($1::text[])', [signs]);
        return r.rows.map((x: { sign: string; tier: number; label: string; question: string }) => ({ sign: x.sign, tier: x.tier as Tier, label: x.label, question: x.question }));
      } finally { db.release(); }
    },
    async remember(checks, embedder) {
      if (checks.length === 0) return 0;
      const vectors = await embedder.embed(checks.map(textOf), 'document');
      const db = await pool.connect();
      try {
        if (!(await available(db))) return 0;
        let saved = 0;
        for (let i = 0; i < checks.length; i++) {
          const c = checks[i]!; const v = vectors[i];
          if (!v || v.length !== VECTOR_DIMENSIONS) continue;
          const r = await db.query(
            `insert into public.triage_ai_rules (sign, tier, label, question, embedding) values ($1, $2, $3, $4, $5::vector)
             on conflict (sign) do nothing`,
            [c.sign, c.tier, c.label, c.question, literal(v)]);
          saved += (r as unknown as { rowCount?: number }).rowCount ?? 0;
        }
        return saved;
      } finally { db.release(); }
    },
    async counts() {
      const db = await pool.connect();
      try {
        if (!(await available(db))) return { total: 0, unreviewed: 0, approved: 0, rejected: 0 };
        const r = await db.query("select count(*)::int total, count(*) filter (where status = 'unreviewed')::int unreviewed, count(*) filter (where status = 'approved')::int approved, count(*) filter (where status = 'rejected')::int rejected from public.triage_ai_rules");
        return r.rows[0];
      } finally { db.release(); }
    },
  };
}
