import type { System } from './questionBank.js';
import { LEXICON } from './complaintLexicon.js';

const BREAK = /[,;:.\n।]|\b(?:and|but|with|also|plus|then|aur|lekin)\b|\s(?:और|लेकिन|ଏବଂ|ଓ|କିନ୍ତୁ)\s/u;
const NEGATION = /\b(?:(?:no|without|denies|denied|absent|nil|never|negative for)\b(?! (?:urine|stool|stools|motion|motions|movement|movements|sleep|appetite|pulse|breath|response|energy|relief)\b)|not (?:having|had|any|complaining of))/;
const ORGAN_REGIONS = new Set(['eye', 'ear', 'nose', 'throat', 'mouth_region']);
const NATIVE = /[^\u0000-ɏ -⁯]/u;

export const THRESHOLD = 1.5;

export interface Reading { scores: Map<System, number>; said: Set<System>; concepts: Set<string>; denied: Set<System> }

export function readComplaint(text: string | null | undefined): Reading {
  const scores = new Map<System, number>();
  const concepts = new Set<string>();
  const denied = new Set<System>();
  const add = (s: System, v: number) => scores.set(s, (scores.get(s) ?? 0) + v);
  for (const raw of (text ?? '').toLowerCase().split(BREAK)) {
    const clause = raw.replace(/\s+/g, ' ').trim();
    if (!clause) continue;
    const negated = !NATIVE.test(clause) && NEGATION.test(clause);
    const hits = LEXICON.filter(c => c.re.test(clause));
    if (negated) {
      for (const c of hits) if (c.kind === 'symptom') for (const [s, v] of Object.entries(c.w) as [System, number][]) if (v >= 3) denied.add(s);
      continue;
    }
    const symptoms = hits.filter(c => c.kind === 'symptom');
    const itchOfOrgan = hits.some(c => c.id === 'itch') && hits.some(c => ORGAN_REGIONS.has(c.id)) && !hits.some(c => c.id === 'skin' || c.id === 'hives' || c.id === 'chronic_wound');
    const skinSymptom = !itchOfOrgan && symptoms.some(c => (c.w.skin ?? 0) >= 3);
    const injurySymptom = symptoms.some(c => (c.w.injury ?? 0) >= 3);
    const modifier = itchOfOrgan || hits.some(c => c.kind === 'modifier');
    const regionFactor = skinSymptom ? 0 : modifier || injurySymptom || symptoms.length === 0 ? 1 : 0.5;
    for (const c of hits) {
      concepts.add(c.id);
      if (itchOfOrgan && c.id === 'itch') continue;
      const factor = c.kind === 'region' ? regionFactor : 1;
      for (const [s, v] of Object.entries(c.w) as [System, number][]) add(s, v * factor);
    }
  }
  const said = new Set<System>([...scores.entries()].filter(([, v]) => v >= THRESHOLD).map(([s]) => s));
  return { scores, said, concepts, denied };
}

const KIND = new Map(LEXICON.map(c => [c.id, c.kind] as const));
export const specificConcepts = (ids: Iterable<string>): string[] => [...ids].filter(id => KIND.get(id) !== 'modifier');

export function conceptsOf(text: string): Set<string> {
  const t = text.toLowerCase();
  return new Set(LEXICON.filter(c => c.re.test(t)).map(c => c.id));
}

export const ADJACENT: Partial<Record<System, System[]>> = {
  skin: ['allergy', 'fever'],
  ent: ['fever', 'allergy'],
  eye: ['fever'],
  breathing: ['fever', 'heart'],
  heart: ['breathing'],
  gut: ['abdomen', 'fever'],
  abdomen: ['gut', 'urinary'],
  urinary: ['abdomen', 'fever'],
  injury: ['bleeding', 'bones'],
  bones: ['injury'],
  burns: ['injury'],
  bites: ['injury', 'allergy'],
  neuro: ['fever'],
  fever: ['neuro'],
  gynae: ['bleeding', 'abdomen'],
};
