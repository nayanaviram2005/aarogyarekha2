import { describe, expect, it } from 'vitest';
import { RULESET_EXPANDED } from '../src/triage/ruleset.expanded.js';
import { selectRelevantSigns, universalSigns } from '../src/triage/relevance.js';
import { systemOf } from '../src/triage/questionBank.js';
import { CORPUS, type Case } from './helpers/complaintCorpus.js';
import { HOLDOUT } from './helpers/complaintHoldout.js';

function problems(c: Case): string[] {
  const input = { ageYears: c.age ?? 30, sex: 'female', pregnant: c.pregnant ?? null, vitals: {}, signs: {}, consciousness: null, onSupplementalOxygen: null } as never;
  const universal = new Set(universalSigns(input));
  const r = selectRelevantSigns(input, RULESET_EXPANDED, c.text, null);
  const systems = new Set(r.signs.filter(s => !universal.has(s)).map(s => systemOf(s)));
  const out: string[] = [];
  for (const m of c.must ?? []) if (!systems.has(m)) out.push('missing ' + m);
  if (c.any && !c.any.some(a => systems.has(a))) out.push('none of ' + c.any.join('/'));
  for (const n of c.never ?? []) if (systems.has(n)) out.push('forbidden ' + n);
  for (const n of c.neverSigns ?? []) if (r.signs.includes(n)) out.push('forbidden question ' + n);
  return out;
}

describe('complaint to question selection without AI', () => {
  it('passes the tuned corpus', () => {
    const bad = CORPUS.map(c => [c.text, problems(c)] as const).filter(([, p]) => p.length);
    expect(bad).toEqual([]);
  });
  it('passes the held-out corpus', () => {
    const bad = HOLDOUT.map(c => [c.text, problems(c)] as const).filter(([, p]) => p.length);
    expect(bad).toEqual([]);
  });
});
