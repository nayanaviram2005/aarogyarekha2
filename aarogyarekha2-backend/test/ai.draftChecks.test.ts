import { describe, expect, it } from 'vitest';
import { AI_SIGN, AI_CHECK_SOURCE, draftChecks, floorsOf, parseChecks, signOf } from '../src/ai/draftChecks.js';
import { triage } from '../src/triage/engine.js';
import { RULESET_V11 } from '../src/triage/ruleset.v11.js';
import type { TriageInput } from '../src/triage/types.js';

const reply = (checks: unknown) => JSON.stringify({ checks });
const q = (question: string, tier = 3) => ({ question, tier });
const good = [q('Is the pain worse when the patient puts weight on the leg?'), q('Is the knee hot and swollen?', 2), q('Is the patient unable to walk at all?', 2), q('Has the patient had a fall or twisting injury?')];

describe('parsing the written checks', () => {
  it('keeps four clean questions with their tier and a stable code', () => {
    const r = parseChecks(reply(good));
    expect(r.dropped).toBeNull(); expect(r.checks).toHaveLength(4);
    expect(r.checks.map(c => c.tier)).toEqual([3, 2, 2, 3]);
    expect(r.checks.every(c => AI_SIGN.test(c.sign))).toBe(true);
    expect(r.checks[1]!.sign).toBe(signOf('Is the knee hot and swollen?'));
    expect(r.checks[1]!.label).toBe('knee hot and swollen');
  });
  it('accepts a reply wrapped in a code fence', () => { expect(parseChecks('```json\n' + reply(good) + '\n```').checks).toHaveLength(4); });
  it('keeps at most four and drops repeats', () => {
    const r = parseChecks(reply([...good, q('Is the knee hot and swollen?'), q('Is there any numbness in the foot?')]));
    expect(r.checks).toHaveLength(4); expect(new Set(r.checks.map(c => c.sign)).size).toBe(4);
  });
  it('drops questions that name a disease, speak to the patient, or are not questions', () => {
    const r = parseChecks(reply([q('Is this dengue?'), q('Do you have a fever?'), q('Tell the patient to rest'), ...good.slice(0, 3)]));
    expect(r.checks).toHaveLength(3); expect(r.checks.map(c => c.question)).not.toContain('Is this dengue?');
  });
  it('gives up when fewer than three usable questions remain', () => {
    expect(parseChecks(reply([q('Is it dengue?'), q('Do you feel hot?'), good[0]!])).dropped).toBe('too_few');
  });
  it('rejects bad json, a missing list and an out-of-range tier', () => {
    expect(parseChecks('nope').dropped).toBe('bad_reply');
    expect(parseChecks('{}').dropped).toBe('bad_reply');
    expect(parseChecks(reply([{ question: 'Is the knee hot and swollen?', tier: 4 }])).dropped).toBe('bad_reply');
    expect(parseChecks(reply([{ question: 'Is the knee hot and swollen?', tier: 0 }])).dropped).toBe('bad_reply');
  });
});

describe('written checks in the triage engine', () => {
  const base: TriageInput = { ageYears: 40, pregnant: false, vitals: {}, signs: {} };
  const checks = parseChecks(reply(good)).checks;
  const rs = { ...RULESET_V11, floors: [...RULESET_V11.floors, ...floorsOf(checks)] };

  it('turns each check into a rule that carries the tier and says it is not reviewed', () => {
    const f = floorsOf(checks); expect(f).toHaveLength(4);
    expect(f.every(x => x.population === 'any' && x.source === AI_CHECK_SOURCE && x.topic === 'ai_check')).toBe(true);
    expect(f[1]).toMatchObject({ tier: 2, sign: checks[1]!.sign, question: 'Is the knee hot and swollen?' });
  });
  it('a yes raises the priority to the tier the check was given', () => {
    const hot = checks.find(c => c.tier === 2)!;
    const yes = triage({ ...base, signs: { [hot.sign]: true } }, rs); expect(yes.tier).toBe(2);
    const no = triage({ ...base, signs: { [hot.sign]: false } }, rs); expect(no.tier).toBeGreaterThan(2);
  });
  it('a tier 3 yes gives tier 3', () => {
    const mild = checks.find(c => c.tier === 3)!; expect(triage({ ...base, signs: { [mild.sign]: true } }, rs).tier).toBe(3);
  });
  it('the rule set without them is unchanged', () => { expect(triage({ ...base, signs: { [checks[0]!.sign]: true } }, RULESET_V11).tier).toBeGreaterThan(3); });
});

describe('asking the service', () => {
  const input: TriageInput = { ageYears: 62, pregnant: null, vitals: {}, signs: {} };
  it('sends the redacted case and the instructions, and returns the checks', async () => {
    let sent: { system: string; user: string } | null = null;
    const gen = async (r: { system: string; user: string }) => { sent = r; return { text: reply(good), provider: 'gemini', model: 'g' }; };
    const run = await draftChecks(gen as never, input, { complaint: 'knee pain while walking for Asha Devi', symptoms: [] }, 'female', { names: ['Asha Devi'], identifiers: ['AR-0001'] });
    expect(run.checks).toHaveLength(4); expect(run.served).toEqual({ provider: 'gemini', model: 'g' });
    expect(sent!.user).not.toMatch(/Asha|Devi|AR-0001/); expect(sent!.user).toMatch(/knee pain/);
    expect(sent!.system).toMatch(/exactly 4/); expect(sent!.system).toMatch(/"tier"/);
  });
});
