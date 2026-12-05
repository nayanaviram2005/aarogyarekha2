import { DEFAULT_EMBED_MODEL, type Embedder } from '../ai/embed.js';
import { systemOf } from './questionBank.js';
import { ageAllowed, askableFloors, QUESTION_MAX, type RelevanceResult } from './relevance.js';
import type { FloorRule, RuleSet, TriageInput } from './types.js';
import type { VectorStore } from './vectorStore.js';
import { layText, wordingText } from './layPhrases.js';
import { CONCEPT_BOOST, type OntologyIndex } from './ontologyIndex.js';

export const SHOWN_FIRST = 4;
export const ASK_MORE = 0;
export const PER_TOPIC_FIRST = 3;
export const RED_SHORTLIST = 20;
export const RED_MAX_GAP = 0.03;
export const ANCHOR_POOL = 24;
export const ANCHOR_MIN_SIMILARITY = 0.76;
const RETRY_AFTER_FAILURE_MS = 30_000;

interface RuleVectors { byRule: Map<string, number[]>; lay: Map<string, number[]> }
const vectors = new Map<string, Promise<RuleVectors>>();
const failedAt = new Map<string, number>();

const unit = (v: number[]): number[] => { const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1; return v.map(x => x / n); };
const dot = (a: number[], b: number[]): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s; };
const topicOf = (f: FloorRule): string => f.topic ?? systemOf(f.sign);

export function resetEmbeddingCache(): void { vectors.clear(); failedAt.clear(); }

async function ruleVectors(embedder: Embedder, rs: RuleSet): Promise<RuleVectors> {
  const key = `${embedder.model}|${rs.name}|${rs.version}`;
  const bad = failedAt.get(key);
  if (bad && Date.now() - bad < RETRY_AFTER_FAILURE_MS) throw new Error('The embedding model was not available a moment ago.');
  let p = vectors.get(key);
  if (!p) {
    const n = rs.floors.length;
    p = embedder.embed([...rs.floors.map(wordingText), ...rs.floors.map(layText)], 'document').then(vs => ({ byRule: new Map(rs.floors.map((f, i) => [f.id, unit(vs[i]!)])), lay: new Map(rs.floors.map((f, i) => [f.id, unit(vs[n + i] ?? vs[i]!)])) }));
    vectors.set(key, p);
    p.catch(() => { vectors.delete(key); failedAt.set(key, Date.now()); });
  }
  return p;
}

export async function warmUp(embedder: Embedder, rs: RuleSet): Promise<void> { await ruleVectors(embedder, rs); }

export interface EmbedPick { sign: string; id: string; tier: number; score: number; topic?: string }

export function eligibleFloors(input: TriageInput, rs: RuleSet): FloorRule[] {
  return askableFloors(input, rs).filter(f => ageAllowed(f, input.ageYears));
}

export function queryText(rs: RuleSet, words: string, input: TriageInput): string {
  const yes = rs.floors.filter(f => input.signs[f.sign] === true).map(f => f.label);
  return [words.trim(), ...yes].filter(Boolean).join('. ');
}

export function pickFromRanked(ranked: EmbedPick[], limit: number): { first: EmbedPick[]; rest: EmbedPick[]; redAdded: EmbedPick | null } {
  const perTopic = new Map<string, number>();
  const first: EmbedPick[] = [];
  for (const r of ranked) {
    if (first.length >= Math.min(SHOWN_FIRST, limit)) break;
    const t = r.topic ?? '';
    if ((perTopic.get(t) ?? 0) >= PER_TOPIC_FIRST) continue;
    perTopic.set(t, (perTopic.get(t) ?? 0) + 1); first.push(r);
  }
  let redAdded: EmbedPick | null = null;
  if (first.length > 0 && !first.some(r => r.tier === 1)) {
    const lowest = first[first.length - 1]!.score;
    const red = ranked.slice(0, RED_SHORTLIST).find(r => r.tier === 1 && !first.includes(r));
    if (red && red.score >= lowest - RED_MAX_GAP) { first[first.length - 1] = red; redAdded = red; }
  }
  const used = new Set(first.map(r => r.sign));
  const rest = ranked.filter(r => !used.has(r.sign)).slice(0, Math.max(0, limit - first.length));
  return { first, rest, redAdded };
}

export function anchorPool(ranked: EmbedPick[], shownFirst: readonly EmbedPick[], model: string): EmbedPick[] {
  if (model !== DEFAULT_EMBED_MODEL) return [];
  const shown = new Set(shownFirst.map(r => r.sign));
  return ranked.filter(r => !shown.has(r.sign) && r.score >= ANCHOR_MIN_SIMILARITY).slice(0, ANCHOR_POOL);
}

export interface EmbedSelectArgs { input: TriageInput; rs: RuleSet; words: string; keep: readonly string[]; answered: number; anyYes: boolean; store?: VectorStore; ontology?: OntologyIndex }

async function rankInStore(store: VectorStore, model: string, rs: RuleSet, byRule: Map<string, number[]>, lay: Map<string, number[]>, qv: number[], cands: FloorRule[]): Promise<EmbedPick[] | null> {
  if (!(await store.ready())) return null;
  const key = `${rs.name}@${rs.version}`;
  if (!(await store.has(model, key, byRule.size * 2))) await store.save(model, key, rs.floors.filter(f => byRule.has(f.id)).flatMap(f => [{ ruleId: f.id, kind: 'wording', vector: byRule.get(f.id)! }, { ruleId: f.id, kind: 'lay', vector: lay.get(f.id) ?? byRule.get(f.id)! }]));
  const hits = await store.nearest(model, key, qv, cands.map(f => f.id), cands.length);
  const byId = new Map(cands.map(f => [f.id, f]));
  return hits.flatMap(h => { const f = byId.get(h.ruleId); return f ? [{ sign: f.sign, id: f.id, tier: f.tier, topic: topicOf(f), score: h.score }] : []; });
}

export async function selectByEmbedding(embedder: Embedder, a: EmbedSelectArgs): Promise<RelevanceResult> {
  const { input, rs } = a;
  const eligible = eligibleFloors(input, rs);
  const open = new Set(eligible.map(f => f.sign));
  const reasons: Record<string, string> = {};
  const chosen: string[] = [];
  for (const s of a.keep) if (open.has(s) && !chosen.includes(s)) { chosen.push(s); reasons[s] = 'Still open from the earlier check.'; }

  const limit = a.answered > 0 ? (a.anyYes ? chosen.length + Math.max(0, QUESTION_MAX - a.answered) : chosen.length) : SHOWN_FIRST + ASK_MORE;
  if (chosen.length >= limit || eligible.length === 0) return { signs: chosen, source: 'embedding', reasons };

  const { byRule, lay } = await ruleVectors(embedder, rs);
  const q = (await embedder.embed([queryText(rs, a.words, input)], 'query'))[0];
  if (!q) throw new Error('The embedding model returned nothing.');
  const qv = unit(q);
  const candidates = eligible.filter(f => !chosen.includes(f.sign) && byRule.has(f.id));
  const viaStore = a.store ? await rankInStore(a.store, embedder.model, rs, byRule, lay, qv, candidates).catch(() => null) : null;
  const ranked = (viaStore ?? candidates.map((f): EmbedPick => ({ sign: f.sign, id: f.id, tier: f.tier, topic: topicOf(f), score: Math.max(dot(qv, byRule.get(f.id)!), dot(qv, lay.get(f.id) ?? byRule.get(f.id)!)) })))
    .sort((x, y) => y.score - x.score || x.tier - y.tier);

  const room = limit - chosen.length;
  const boosted = a.ontology ? await a.ontology.systemsNear(qv).catch(() => null) : null;
  const pickRank = boosted && boosted.size > 0 ? ranked.map(r => ({ ...r, score: r.score + (boosted.has(systemOf(r.sign)) ? CONCEPT_BOOST : 0) })).sort((x, y) => y.score - x.score || x.tier - y.tier) : ranked;
  const { first, rest, redAdded } = pickFromRanked(pickRank, room);
  for (const r of first) { chosen.push(r.sign); reasons[r.sign] = r === redAdded ? 'A serious sign that is close to what was described, so it is checked early.' : 'Closely matches what the patient described.'; }
  for (const r of rest) { chosen.push(r.sign); reasons[r.sign] = 'A further check related to what the patient described.'; }
  const pool = anchorPool(ranked, first, embedder.model).map(r => r.sign);
  const scores = Object.fromEntries(ranked.slice(0, 40).map(r => [r.sign, r.score]));
  return { signs: chosen, source: 'embedding', reasons, pool, scores };
}
