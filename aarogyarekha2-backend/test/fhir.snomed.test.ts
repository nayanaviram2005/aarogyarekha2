import { describe, expect, it } from 'vitest';
import { codeSymptom, codeSymptoms, SNOMED_SYSTEM, SNOMED_VERSION, SYMPTOMS } from '../src/fhir/snomed.js';

const code = (t: string | null | undefined) => codeSymptom(t)?.code ?? null;

describe('the symptom code table', () => {
  it('holds numeric SNOMED CT concept ids, each used once, each with a name and at least one cue', () => {
    const ids = SYMPTOMS.map(s => s.code);
    for (const s of SYMPTOMS) { expect(s.code).toMatch(/^\d{6,18}$/); expect(s.display.length).toBeGreaterThan(2); expect(s.cues.length).toBeGreaterThan(0); }
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('every cue finds its own concept', () => {
    for (const s of SYMPTOMS) for (const cue of s.cues) {
      const sample = cue.replace(/\(([^)]*)\)\??/g, (_m, g: string) => g.split('|')[0] ?? '').replace(/\?/g, '').replace(/\\b/g, '').replace(/s\?$/, '');
      expect(code(sample), `${s.display}: ${sample}`).toBe(s.code);
    }
  });
});

describe('coding a symptom the nurse wrote', () => {
  it('codes the plain words, whatever the capitals and punctuation', () => {
    expect(codeSymptom('Fever')).toEqual({ system: SNOMED_SYSTEM, version: SNOMED_VERSION, code: '386661006', display: 'Fever' });
    expect(code('  HEADACHE. ')).toBe('25064002');
    expect(code('stomach ache')).toBe('21522001'); expect(code('Loose motions')).toBe('62315008'); expect(code('Pain in the chest')).toBe('29857009');
    expect(code('swelling of both feet')).toBe('297142003'); expect(code('Burning while passing urine')).toBe('49650001');
  });
  it('picks the specific concept when a general word sits inside it', () => {
    expect(code('Vaginal bleeding')).toBe('289530006'); expect(code('Bleeding')).toBe('131148009');
  });
  it('gives nothing when two different symptoms are in one entry, so one is never recorded for both', () => {
    expect(code('Fever and cough')).toBeNull(); expect(code('headache, vomiting')).toBeNull();
  });
  it('gives nothing for a denied symptom, and for words that only look similar', () => {
    expect(code('No fever')).toBeNull(); expect(code('without cough')).toBeNull(); expect(code('denies chest pain')).toBeNull();
    expect(code('Night sweats')).toBeNull(); expect(code('weak pulse')).toBeNull(); expect(code('Chest heaviness')).toBeNull(); expect(code('Body ache')).toBeNull();
  });
  it('gives nothing for empty, missing or unknown text', () => {
    expect(code('')).toBeNull(); expect(code(null)).toBeNull(); expect(code(undefined)).toBeNull(); expect(code('feeling off')).toBeNull();
  });
});

describe('coding a whole complaint', () => {
  const all = (t: string | null | undefined) => codeSymptoms(t).map(c => c.display);
  it('finds each distinct symptom in the sentence, once', () => {
    expect(all('Fever and cough for three days')).toEqual(['Fever', 'Cough']);
    expect(all('headache, vomiting and loose motions since last night')).toEqual(['Headache', 'Vomiting', 'Diarrhea']);
    expect(all('cough, cough and more cough')).toEqual(['Cough']);
  });
  it('skips only the part that is denied', () => {
    expect(all('No fever but cough')).toEqual(['Cough']);
    expect(all('fever, no cough, no vomiting')).toEqual(['Fever']);
    expect(all('denies chest pain')).toEqual([]);
  });
  it('keeps the specific concept when a general one sits inside it', () => {
    expect(all('vaginal bleeding with abdominal pain')).toEqual(['Vaginal bleeding', 'Abdominal pain']);
  });
  it('gives nothing for empty or unknown text', () => {
    expect(all('')).toEqual([]); expect(all(null)).toEqual([]); expect(all('feeling off')).toEqual([]);
  });
});
