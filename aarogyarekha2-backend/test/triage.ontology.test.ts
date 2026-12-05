import { describe, expect, it } from 'vitest';
import type { Embedder } from '../src/ai/embed.js';
import { ancestors, CONCEPTS, descendants, SYSTEM_CONCEPTS, systemsFor } from '../src/triage/ontology.js';
import { CONCEPT_BOOST, makeMemoryOntology } from '../src/triage/ontologyIndex.js';
import { selectByEmbedding } from '../src/triage/embedSelector.js';
import { systemOf } from '../src/triage/questionBank.js';
import { RULESET_V11 } from '../src/triage/ruleset.v11.js';
import type { TriageInput } from '../src/triage/types.js';

describe('the concept hierarchy', () => {
  const ids = new Set(CONCEPTS.map(c => c.id));
  it('has unique ids, real parents, and no loops', () => {
    expect(ids.size).toBe(CONCEPTS.length);
    for (const c of CONCEPTS) { if (c.parent) expect(ids.has(c.parent)).toBe(true); expect(ancestors(c.id)).not.toContain(c.id); }
  });
  it('covers every body system with at least one concept', () => {
    const covered = new Set(CONCEPTS.map(c => c.system));
    for (const s of SYSTEM_CONCEPTS) expect(covered.has(s.system)).toBe(true);
  });
  it('every concept has a label and at least one synonym', () => {
    for (const c of CONCEPTS) { expect(c.label.length).toBeGreaterThan(2); expect(c.synonyms.length).toBeGreaterThan(0); }
  });
  it('walks up and down the hierarchy', () => {
    expect(ancestors('knee_pain')).toEqual(['joint_pain']);
    expect(descendants('joint_pain')).toContain('knee_pain');
    expect(ancestors('fracture')).toContain('accident');
  });
  it('turns a concept into the body systems around it', () => {
    expect([...systemsFor(['knee_pain'])]).toEqual(['bones']);
    expect(systemsFor(['fracture']).has('injury')).toBe(true);
    expect(systemsFor(['fracture']).has('bones')).toBe(true);
    expect(systemsFor([]).size).toBe(0);
  });
  it('knows no concepts that are not in the table', () => { expect(systemsFor(['nope']).size).toBe(0); });
});

describe('the memory ontology', () => {
  const e = (hot: string): Embedder => ({ name: 'local', model: 'fake', embed: async texts => texts.map(t => (t.toLowerCase().startsWith(hot) ? [1, 0, 0] : [0, 1, 0])) });
  it('returns the systems of the closest concept', async () => {
    const o = makeMemoryOntology(e('knee pain'));
    expect([...(await o.systemsNear([1, 0, 0]))]).toEqual(['bones']);
  });
});

describe('boosting questions from the nearest concept', () => {
  const rs = RULESET_V11;
  const input = (): TriageInput => ({ ageYears: 30, pregnant: null, vitals: {}, signs: {} });
  const flat: Embedder = { name: 'local', model: 'fake', embed: async texts => texts.map(() => [1, 0, 0]) };
  const base = { input: input(), rs, words: 'anything', keep: [], answered: 0, anyYes: false };

  it('moves rules from the named body system to the front', async () => {
    const plain = await selectByEmbedding(flat, base);
    const boosted = await selectByEmbedding(flat, { ...base, ontology: { systemsNear: async () => new Set(['bones' as const]) } });
    const bones = (r: { signs: string[] }) => r.signs.filter(s => systemOf(s) === 'bones').length;
    expect(bones(boosted)).toBeGreaterThan(bones(plain));
    expect(CONCEPT_BOOST).toBeGreaterThan(0);
  });
  it('changes nothing when the ontology says nothing or fails', async () => {
    const plain = await selectByEmbedding(flat, base);
    expect((await selectByEmbedding(flat, { ...base, ontology: { systemsNear: async () => new Set() } })).signs).toEqual(plain.signs);
    expect((await selectByEmbedding(flat, { ...base, ontology: { systemsNear: async () => { throw new Error('down'); } } })).signs).toEqual(plain.signs);
  });
  it('does not change the scores used to decide whether a match is weak', async () => {
    const plain = await selectByEmbedding(flat, base);
    const boosted = await selectByEmbedding(flat, { ...base, ontology: { systemsNear: async () => new Set(['bones' as const]) } });
    expect(boosted.scores).toEqual(plain.scores);
  });
});
