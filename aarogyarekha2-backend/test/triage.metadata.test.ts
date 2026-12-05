import { describe, expect, it } from 'vitest';
import { hashRuleSet, triage } from '../src/triage/engine.js';
import { metaOf, registerTopics, systemOf } from '../src/triage/questionBank.js';
import { candidateFloors, selectRelevantSigns } from '../src/triage/relevance.js';
import { RULESET_EXPANDED } from '../src/triage/ruleset.expanded.js';
import type { FloorRule, RuleSet, TriageInput } from '../src/triage/types.js';

const base: RuleSet = { ...RULESET_EXPANDED, status: 'approved' };
const input = (over: Partial<TriageInput> = {}): TriageInput => ({ ageYears: 34, pregnant: false, vitals: { temperature_c: 36.8 }, signs: {}, ...over });

describe('rule set layers', () => {
  const sick = input({ vitals: { temperature_c: 36.8, spo2_pct: 88, resp_rate_pm: 30, pulse_bpm: 130, bp_systolic_mmhg: 85 } });

  it('score the vital signs when nothing is switched off', () => {
    expect(triage(sick, base).news2.applicable).toBe(true);
  });

  it('leave the vital-sign score out when a rule set switches that layer off', () => {
    const d = triage(sick, { ...base, layers: { news2: false } });
    expect(d.news2.applicable).toBe(false);
    expect(d.log.some(l => l.layer === 'news2')).toBe(false);
  });

  it('keep the same fingerprint for rule sets that do not mention layers', () => {
    expect(hashRuleSet(base)).toBe(hashRuleSet({ ...base }));
    expect(hashRuleSet({ ...base, layers: { news2: false } })).not.toBe(hashRuleSet(base));
  });
});

describe('questions still to ask', () => {
  const picked = selectRelevantSigns(input(), base, 'fever and cough', null);
  const d = triage(input({ relevantSigns: picked.signs, askReasons: picked.reasons, anchoredSign: picked.signs[2] ?? null }), base);
  const asked = d.missing.filter(m => m.code.startsWith('sign.'));

  it('give a reason for every question chosen', () => {
    expect(picked.signs.length).toBeGreaterThan(0);
    for (const s of picked.signs) expect(picked.reasons[s], s).toBeTruthy();
  });

  it('carry the reason, the position and the approved rule with each open question', () => {
    expect(asked.length).toBe(picked.signs.length);
    for (const m of asked) {
      const sign = m.code.slice(5);
      expect(m.reason).toBe(picked.reasons[sign]);
      expect(m.pick).toBe(picked.signs.indexOf(sign));
      expect(m.rule?.id).toBe(base.floors.find(f => f.sign === sign)?.id);
    }
  });

  it('mark only the anchored question as anchored', () => {
    expect(asked.filter(m => m.anchored).map(m => m.code)).toEqual([`sign.${picked.signs[2]}`]);
  });
});

describe('age limits carried by the rule', () => {
  const infantOnly: FloorRule = { id: 'T-1', sign: 'test_infant_only_sign', tier: 2, population: 'any', label: 'Test infant sign', question: 'Is this a test?', source: 'Test', ageLimits: { max: 1 } };
  const rs: RuleSet = { ...base, floors: [...base.floors, infantOnly] };
  const cue = 'dog bite on the leg';

  const offered = (age: number, set: RuleSet) => candidateFloors(input({ ageYears: age }), set, cue).map(c => c.floor.sign);

  it('hold back a question from a patient outside its own age limits', () => {
    registerTopics([{ ...infantOnly, topic: 'Bites' }]);
    expect(metaOf('test_infant_only_sign')?.system).toBe('bites');
    expect(offered(0.5, rs)).toContain('test_infant_only_sign');
    expect(offered(40, rs)).not.toContain('test_infant_only_sign');
    const adultOnly: RuleSet = { ...rs, floors: rs.floors.map(x => (x.sign === 'test_infant_only_sign' ? { ...x, ageLimits: { min: 5 } } : x)) };
    expect(offered(0.5, adultOnly)).not.toContain('test_infant_only_sign');
    expect(offered(40, adultOnly)).toContain('test_infant_only_sign');
  });

  it('keep using the built-in limits for questions whose rule has none', () => {
    const signs = (age: number) => candidateFloors(input({ ageYears: age }), base, 'fever').map(c => c.floor.sign);
    expect(signs(0.1)).toContain('fever_in_young_infant');
    expect(signs(40)).not.toContain('fever_in_young_infant');
  });
});

describe('topics', () => {
  it('give a question without built-in details the body system of its topic, and never replace a built-in one', () => {
    const fresh: FloorRule = { id: 'T-2', sign: 'test_topic_only_sign', tier: 3, population: 'any', label: 'Test', question: 'Test?', source: 'Test', topic: 'Eyes' };
    const builtIn = base.floors[0]!;
    const before = systemOf(builtIn.sign);
    registerTopics([fresh, { ...builtIn, topic: 'Skin' }, { ...fresh, sign: 'test_unknown_topic', topic: 'Not a topic' }]);
    expect(systemOf('test_topic_only_sign')).toBe('eye');
    expect(systemOf(builtIn.sign)).toBe(before);
    expect(metaOf('test_unknown_topic')).toBeUndefined();
  });
});
