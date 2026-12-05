import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Embedder } from '../src/ai/embed.js';
import { makeOllamaEmbedder } from '../src/ai/embed.js';
import { ANCHOR_MIN_SIMILARITY, ANCHOR_POOL, ASK_MORE, PER_TOPIC_FIRST, anchorPool, pickFromRanked, resetEmbeddingCache, SHOWN_FIRST, selectByEmbedding, type EmbedPick } from '../src/triage/embedSelector.js';
import { QUESTION_MAX } from '../src/triage/relevance.js';
import { RULESET_V1 } from '../src/triage/ruleset.v1.js';
import type { TriageInput } from '../src/triage/types.js';

const rs = { ...RULESET_V1, status: 'approved' as const };
const adult = (over: Partial<TriageInput> = {}): TriageInput => ({ ageYears: 34, pregnant: false, vitals: {}, signs: {}, ...over });
const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'of', 'to', 'and', 'in', 'on', 'for', 'has', 'have', 'does', 'did', 'or', 'with', 'there', 'patient']);

function words(t: string): string[] { return t.toLowerCase().replace(/^search_(query|document): /, '').split(/[^a-z]+/).filter(w => w.length > 2 && !STOP.has(w)); }
function vec(t: string): number[] {
  const v = new Array<number>(256).fill(0);
  for (const w of words(t)) { let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 256; v[h]! += 1; }
  return v;
}
const fake = (): Embedder & { calls: { texts: string[]; kind: string }[] } => {
  const calls: { texts: string[]; kind: string }[] = [];
  return { name: 'local', model: 'fake', calls, embed: async (texts, kind) => { calls.push({ texts, kind }); return texts.map(vec); } };
};

beforeEach(() => resetEmbeddingCache());

describe('first round', () => {
  it('returns only the four closest questions, all different, each with a reason', async () => {
    const r = await selectByEmbedding(fake(), { input: adult(), rs, words: 'fever with chills and a stiff neck', keep: [], answered: 0, anyYes: false });
    expect(r.source).toBe('embedding'); expect(r.signs).toHaveLength(SHOWN_FIRST + ASK_MORE); expect(new Set(r.signs).size).toBe(r.signs.length);
    for (const s of r.signs) expect(r.reasons[s], s).toBeTruthy();
    expect(r.signs.slice(0, SHOWN_FIRST).every(s => /Closely matches|serious sign/.test(r.reasons[s]!))).toBe(true);
    expect(ASK_MORE).toBe(0); expect(r.signs).toHaveLength(4);
  });
  it('puts questions about the complaint first', async () => {
    const r = await selectByEmbedding(fake(), { input: adult(), rs, words: 'loose motions and vomiting since yesterday', keep: [], answered: 0, anyYes: false });
    const topics = r.signs.slice(0, SHOWN_FIRST).map(s => rs.floors.find(f => f.sign === s)!.topic);
    expect(topics.some(t => t === 'Stomach and bowel')).toBe(true);
  });
  it('never offers a child question to an adult, a pregnancy question to someone not pregnant, or an age-limited question out of range', async () => {
    const r = await selectByEmbedding(fake(), { input: adult({ pregnant: false }), rs, words: 'baby breathing fast and chest pulling in, pregnant, bleeding', keep: [], answered: 0, anyYes: false });
    for (const s of r.signs) { const f = rs.floors.find(x => x.sign === s)!; expect(['child', 'child_under_5', 'pregnant'], f.id).not.toContain(f.population); }
    const k = await selectByEmbedding(fake(), { input: adult({ ageYears: 3 }), rs, words: 'fast breathing', keep: [], answered: 0, anyYes: false });
    for (const s of k.signs) expect(rs.floors.find(x => x.sign === s)!.population).not.toBe('adult');
  });
  it('does not ask a question that was already answered', async () => {
    const first = await selectByEmbedding(fake(), { input: adult(), rs, words: 'cough and fever', keep: [], answered: 0, anyYes: false });
    const done = first.signs[0]!;
    const again = await selectByEmbedding(fake(), { input: adult({ signs: { [done]: false } }), rs, words: 'cough and fever', keep: [], answered: 0, anyYes: false });
    expect(again.signs).not.toContain(done);
  });
  it('embeds the 203 rules once, as wording and as lay phrases, and reuses them, then embeds only the complaint', async () => {
    const e = fake();
    await selectByEmbedding(e, { input: adult(), rs, words: 'fever', keep: [], answered: 0, anyYes: false });
    await selectByEmbedding(e, { input: adult(), rs, words: 'cough', keep: [], answered: 0, anyYes: false });
    const docs = e.calls.filter(c => c.kind === 'document'); const queries = e.calls.filter(c => c.kind === 'query');
    expect(docs).toHaveLength(1); expect(docs[0]!.texts).toHaveLength(406); expect(queries).toHaveLength(2);
  });
});

describe('follow-up rounds', () => {
  const asked = ['chest_pain', 'unable_to_drink_or_breastfeed'];
  it('with every answer a No, adds nothing new and keeps what is still open', async () => {
    const r = await selectByEmbedding(fake(), { input: adult({ signs: { x: false } }), rs, words: 'fever', keep: ['chest_pain'], answered: 3, anyYes: false });
    expect(r.signs).toEqual(['chest_pain']); expect(r.reasons['chest_pain']).toMatch(/Still open/);
  });
  it('after a Yes, keeps the open ones and adds new ones up to the cap, using the Yes answer in the search', async () => {
    const e = fake();
    const yes = rs.floors.find(f => f.sign === 'chest_pain')!;
    const r = await selectByEmbedding(e, { input: adult({ signs: { chest_pain: true } }), rs, words: 'tired', keep: ['severe_flu_or_coughing_blood'], answered: 2, anyYes: true });
    expect(r.signs[0]).toBe('severe_flu_or_coughing_blood'); expect(r.signs.length).toBe(1 + (QUESTION_MAX - 2)); expect(r.signs).not.toContain('chest_pain');
    expect(e.calls.find(c => c.kind === 'query')!.texts[0]).toContain(yes.label);
    void asked;
  });
});

describe('top four rules', () => {
  const pick = (sign: string, topic: string, score: number, tier = 3): EmbedPick => ({ sign, id: sign, tier, score, topic });
  it('allows up to three from one body area in the first four, but never all four', () => {
    const ranked = [pick('a1', 'A', 0.9), pick('a2', 'A', 0.89), pick('a3', 'A', 0.88), pick('a4', 'A', 0.87), pick('b1', 'B', 0.7), pick('c1', 'C', 0.6), pick('d1', 'D', 0.5)];
    const { first, rest } = pickFromRanked(ranked, 12);
    expect(PER_TOPIC_FIRST).toBe(3);
    expect(first.map(p => p.sign)).toEqual(['a1', 'a2', 'a3', 'b1']); expect(rest.map(p => p.sign)).toEqual(['a4', 'c1', 'd1']);
  });
  it('swaps in a top-level question only when it is nearly as close as the fourth pick', () => {
    const close = [pick('a', 'A', 0.9), pick('b', 'B', 0.8), pick('c', 'C', 0.7), pick('d', 'D', 0.6), pick('r', 'E', 0.58, 1)];
    expect(pickFromRanked(close, 12).first.map(p => p.sign)).toEqual(['a', 'b', 'c', 'r']); expect(pickFromRanked(close, 12).redAdded?.sign).toBe('r');
    const far = [pick('a', 'A', 0.9), pick('b', 'B', 0.8), pick('c', 'C', 0.7), pick('d', 'D', 0.6), pick('r', 'E', 0.4, 1)];
    expect(pickFromRanked(far, 12).first.map(p => p.sign)).toEqual(['a', 'b', 'c', 'd']); expect(pickFromRanked(far, 12).redAdded).toBeNull();
  });
  it('leaves the picks alone when one is already top level, and ignores a top-level question outside the shortlist', () => {
    const has = [pick('a', 'A', 0.9, 1), pick('b', 'B', 0.8), pick('c', 'C', 0.7), pick('d', 'D', 0.6), pick('r', 'E', 0.59, 1)];
    expect(pickFromRanked(has, 12).redAdded).toBeNull();
    const deep = [...Array.from({ length: 20 }, (_, i) => pick('s' + i, 'T' + i, 0.9 - i * 0.001)), pick('r', 'Z', 0.88, 1)];
    expect(pickFromRanked(deep, 12).redAdded).toBeNull();
  });
});

describe('failure', () => {
  it('rejects when the model is down, and does not hammer it straight away', async () => {
    const embed = vi.fn().mockRejectedValue(new Error('down'));
    const e: Embedder = { name: 'local', model: 'down', embed };
    await expect(selectByEmbedding(e, { input: adult(), rs, words: 'fever', keep: [], answered: 0, anyYes: false })).rejects.toThrow();
    await new Promise(r => setTimeout(r, 0));
    await expect(selectByEmbedding(e, { input: adult(), rs, words: 'fever', keep: [], answered: 0, anyYes: false })).rejects.toThrow(/not available/);
    expect(embed).toHaveBeenCalledTimes(1);
  });
});

describe('local embedding model client', () => {
  const reply = (embeddings: unknown) => (async () => new Response(JSON.stringify({ embeddings }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  it('calls the local server root, adds the right prefix, and returns the vectors', async () => {
    const calls: { url: string; body: { model: string; input: string[] } }[] = [];
    const f = (async (url: string, init: RequestInit) => { calls.push({ url, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify({ embeddings: [[1, 0], [0, 1]] }), { status: 200 }); }) as unknown as typeof fetch;
    const v = await makeOllamaEmbedder({ LOCAL_AI_URL: 'http://127.0.0.1:11434/v1' }, f).embed(['a', 'b'], 'query');
    expect(v).toEqual([[1, 0], [0, 1]]); expect(calls[0]!.url).toBe('http://127.0.0.1:11434/api/embed');
    expect(calls[0]!.body).toEqual({ model: 'nomic-embed-text', input: ['classification: a', 'classification: b'] });
  });
  it('rejects a reply with the wrong shape', async () => {
    await expect(makeOllamaEmbedder({}, reply([[1, 2]])).embed(['a', 'b'], 'document')).rejects.toMatchObject({ kind: 'bad_response' });
    await expect(makeOllamaEmbedder({}, reply([['x']])).embed(['a'], 'document')).rejects.toMatchObject({ kind: 'bad_response' });
  });
});

describe('the pool for the tailored fifth question', () => {
  const pick = (sign: string, score: number): EmbedPick => ({ sign, id: sign, tier: 3, score, topic: 'T' });
  const ranked = [pick('a', 0.95), pick('b', 0.9), pick('c', 0.85), pick('d', 0.8), pick('e', 0.78), pick('f', 0.761), pick('g', 0.759), pick('h', 0.7), pick('i', 0.65)];
  it('keeps only matches at or above the cutoff, and never one of the four already shown', () => {
    const shown = ranked.slice(0, 4);
    expect(ANCHOR_MIN_SIMILARITY).toBe(0.76);
    expect(anchorPool(ranked, shown, 'nomic-embed-text').map(r => r.sign)).toEqual(['e', 'f']);
  });
  it('is empty when nothing beyond the four is a close match, so there is no fifth question', () => {
    const weak = [pick('a', 0.95), pick('b', 0.9), pick('c', 0.85), pick('d', 0.8), pick('e', 0.74), pick('f', 0.72)];
    expect(anchorPool(weak, weak.slice(0, 4), 'nomic-embed-text')).toEqual([]);
  });
  it('treats a score exactly at the cutoff as close enough', () => {
    const r = [pick('a', 0.95), pick('b', 0.9), pick('c', 0.85), pick('d', 0.8), pick('e', ANCHOR_MIN_SIMILARITY)];
    expect(anchorPool(r, r.slice(0, 4), 'nomic-embed-text').map(x => x.sign)).toEqual(['e']);
  });
  it('is never longer than the pool size', () => {
    const many = Array.from({ length: 60 }, (_, i) => pick('s' + i, 0.99 - i * 0.001));
    expect(anchorPool(many, many.slice(0, 4), 'nomic-embed-text')).toHaveLength(ANCHOR_POOL);
  });
  it('is empty for any other embedding model, because the cutoff was only measured on this one', () => {
    expect(anchorPool(ranked, ranked.slice(0, 4), 'some-other-model')).toEqual([]);
  });
});
