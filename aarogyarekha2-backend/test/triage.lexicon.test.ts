import { describe, expect, it } from 'vitest';
import { LEXICON } from '../src/triage/complaintLexicon.js';
import { conceptsOf, readComplaint, specificConcepts } from '../src/triage/complaintReader.js';

describe('complaint word lists', () => {
  it('give every concept a unique id', () => {
    const ids = LEXICON.map(c => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('never list the same alternative twice inside one concept', () => {
    for (const c of LEXICON) {
      const body = c.re.source;
      const top: string[] = []; let depth = 0; let cur = '';
      for (const ch of body) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === '|' && depth === 0) { top.push(cur); cur = ''; } else cur += ch;
      }
      top.push(cur);
      expect(new Set(top).size, c.id).toBe(top.length);
    }
  });

  it('read English, Hindi and Odia words for the same concept', () => {
    for (const text of ['fever since two days', 'bukhar hai', 'बुखार है', 'ଜ୍ୱର ଅଛି']) expect(conceptsOf(text).has('fever'), text).toBe(true);
  });

  it('keep a negated symptom out of what the patient said', () => {
    const r = readComplaint('no fever, cough for three days');
    expect(r.said.has('fever')).toBe(false);
    expect(r.said.has('breathing')).toBe(true);
    expect(r.denied.has('fever')).toBe(true);
  });

  it('leave modifiers out of the specific concepts', () => {
    expect(specificConcepts(['pain', 'fever', 'swelling'])).toEqual(['fever']);
  });
});
