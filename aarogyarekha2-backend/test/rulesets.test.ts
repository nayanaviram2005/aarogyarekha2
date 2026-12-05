import { describe, expect, it } from 'vitest';
import { citationFor, DEMO_CITATION } from '../src/triage/citation.js';
import { hashRuleSet, triage } from '../src/triage/engine.js';
import { systemOf } from '../src/triage/questionBank.js';
import { BUILT_IN_RULE_SETS, DEFAULT_RULE_SET_KEY, findBuiltInRuleSet, KNOWN_SIGNS, ruleSetKeyFromArgs } from '../src/triage/rulesets.js';
import { RULESET_EXPANDED } from '../src/triage/ruleset.expanded.js';
import { RULESET_V1 } from '../src/triage/ruleset.v1.js';
import { RULESET_V11 } from '../src/triage/ruleset.v11.js';

describe('built-in rule sets', () => {
  it('have a different name and version pair each, so one cannot overwrite another', () => {
    const ids = BUILT_IN_RULE_SETS.map(b => `${b.ruleSet.name}@${b.ruleSet.version}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('have a different fingerprint each', () => {
    const hashes = BUILT_IN_RULE_SETS.map(b => hashRuleSet(b.ruleSet));
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('never repeat a rule id or a question code inside one set', () => {
    for (const { key, ruleSet } of BUILT_IN_RULE_SETS) {
      expect(new Set(ruleSet.floors.map(f => f.id)).size, `${key} ids`).toBe(ruleSet.floors.length);
      expect(new Set(ruleSet.floors.map(f => f.sign)).size, `${key} signs`).toBe(ruleSet.floors.length);
    }
  });

  it('are found by key, and an unknown key finds nothing', () => {
    expect(findBuiltInRuleSet('v1')).toBe(RULESET_V1);
    expect(findBuiltInRuleSet('expanded')).toBe(RULESET_EXPANDED);
    expect(findBuiltInRuleSet('nope')).toBeUndefined();
  });

  it('are chosen from the command line, with the older flags still working', () => {
    expect(ruleSetKeyFromArgs([])).toBe(DEFAULT_RULE_SET_KEY);
    expect(ruleSetKeyFromArgs(['--expanded'])).toBe('expanded');
    expect(ruleSetKeyFromArgs(['--proposed', '--confirm'])).toBe('proposed');
    expect(ruleSetKeyFromArgs(['--ruleset=v11'])).toBe('v11');
    expect(ruleSetKeyFromArgs(['--v1'])).toBe('v1');
  });

  it('accept an answer for any question in any of them', () => {
    for (const { ruleSet } of BUILT_IN_RULE_SETS) for (const f of ruleSet.floors) expect(KNOWN_SIGNS.has(f.sign), f.sign).toBe(true);
  });
});

describe('outpatient rule sets 1.0.0 and 1.1.0', () => {
  it('hold 203 questions, and 1.1.0 adds 41 without touching them', () => {
    expect(RULESET_V1.floors).toHaveLength(203);
    expect(RULESET_V11.floors).toHaveLength(244);
    expect(RULESET_V11.floors.slice(0, 203)).toEqual(RULESET_V1.floors);
  });

  it('switch the emergency vital-sign layers off, so only the questions and the written words decide', () => {
    expect(RULESET_V1.layers).toEqual({ news2: false, paediatricVitals: false });
    const sick = { ageYears: 40, pregnant: false, vitals: { spo2_pct: 85, resp_rate_pm: 32, pulse_bpm: 140, bp_systolic_mmhg: 80, temperature_c: 39.5 }, signs: {} };
    const d = triage(sick, { ...RULESET_V1, status: 'approved' });
    expect(d.news2.applicable).toBe(false);
    expect(d.log.some(l => l.layer === 'news2' || l.layer === 'paed_vitals')).toBe(false);
  });

  it('give every question a body system from its topic', () => {
    const general = new Set(['General', 'Older people']);
    for (const f of RULESET_V11.floors) {
      if (!f.topic || general.has(f.topic)) continue;
      expect(systemOf(f.sign), `${f.sign} (${f.topic})`).not.toBe('general');
    }
  });

  it('say on the record that nobody has reviewed them', () => {
    for (const rs of [RULESET_V1, RULESET_V11]) expect(rs.provenance).toMatch(/No clinician has reviewed/);
    expect(citationFor(RULESET_V1)).toBe(DEMO_CITATION);
    expect(citationFor(RULESET_V11)).toContain('drafted with an AI assistant');
  });
});
