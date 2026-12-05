import { describe, expect, it } from 'vitest';
import { askableFloors, candidateFloors, mentionedSystems, QUESTION_MAX, selectRelevantSigns, universalSigns } from '../src/triage/relevance.js';
import { RULESET_EXPANDED } from '../src/triage/ruleset.expanded.js';
import { systemOf } from '../src/triage/questionBank.js';
import type { TriageInput } from '../src/triage/types.js';

const adult = (over: Partial<TriageInput> = {}): TriageInput => ({ ageYears: 34, pregnant: false, vitals: { temperature_c: 36.8 }, signs: {}, ...over });
const rs = { ...RULESET_EXPANDED, status: 'approved' as const };
const pick = (words: string, over: Partial<TriageInput> = {}, ai: string[] | null = null) => selectRelevantSigns(adult(over), rs, words, ai);

describe('words that only look like bleeding', () => {
  it('bloodshot eyes, blood sugar, blood tests and the like are not bleeding', () => {
    for (const w of ['bloodshot eyes', 'blood shot eyes', 'blood-shot eyes', 'Bloodshot EYES and headache', 'blood sugar is high', 'blood test report attached', 'blood group O positive', 'blood count is low', 'on a blood thinner', 'high blood pressure']) {
      expect(mentionedSystems(w, adult()).has('bleeding'), w).toBe(false);
    }
  });
  it('real blood words still count', () => {
    for (const w of ['bleeding from the cut', 'nosebleed since morning', 'haemorrhage', 'lost a lot of blood', 'there is blood on the bandage', 'Blood coming from the wound']) {
      expect(mentionedSystems(w, adult()).has('bleeding'), w).toBe(true);
    }
    expect(mentionedSystems('high blood pressure', adult()).has('heart')).toBe(true);
    expect(mentionedSystems('on a blood thinner', adult()).has('medicine')).toBe(true);
  });
  it('blood in the urine, stool or vomit, and coughing blood, still bring their own questions', () => {
    expect(pick('blood in the urine').signs).toContain('blood_in_urine');
    expect(pick('vomiting blood').signs).toContain('vomiting_blood');
    expect(pick('coughing up blood').signs).toContain('severe_flu_or_coughing_blood');
    expect(pick('bleeding that will not stop').signs).toContain('severe_bleeding');
  });
  it('bloodshot eyes with a headache get eye and headache questions, and nothing about bleeding or coughing blood', () => {
    const r = pick('bloodshot eyes. headache');
    expect(r.signs).toEqual(expect.arrayContaining(['sudden_vision_change', 'red_painful_eye_with_poor_vision']));
    expect(r.signs.some(s => systemOf(s) === 'neuro')).toBe(true);
    for (const bad of ['severe_bleeding', 'severe_flu_or_coughing_blood', 'vomiting_blood', 'nosebleed_not_stopping', 'blood_in_urine', 'blood_in_stool']) expect(r.signs, bad).not.toContain(bad);
  });
  it('the same holds with a fever, or with answers already given, and the body system list has no bleeding in it', () => {
    const bad = ['severe_bleeding', 'severe_flu_or_coughing_blood', 'vomiting_blood', 'nosebleed_not_stopping', 'blood_in_urine', 'blood_in_stool'];
    const cases: Partial<TriageInput>[] = [{ vitals: { temperature_c: 38.6 } }, { signs: { unconscious_or_convulsing_now: false, severe_respiratory_distress: false } }, { vitals: { temperature_c: 38.6 }, signs: { worst_headache_sudden: false } }];
    for (const over of cases) {
      const r = pick('bloodshot eyes. headache', over);
      for (const b of bad) expect(r.signs, b).not.toContain(b);
      expect(r.signs.some(s => systemOf(s) === 'eye' || systemOf(s) === 'neuro')).toBe(true);
    }
    expect([...mentionedSystems('bloodshot eyes. headache', adult())].sort()).toEqual(['eye', 'neuro']);
  });
});

describe('common complaints point at the right body systems', () => {
  const cases: [string, string[], string[]][] = [
    ['bloodshot eyes and headache', ['eye', 'neuro'], ['bleeding', 'breathing', 'heart', 'gut']],
    ['sore throat and cough for three days', ['breathing'], ['bleeding', 'eye']],
    ['high blood sugar and feeling tired', ['metabolic'], ['bleeding', 'heart']],
    ['burning when passing urine', ['urinary'], ['bleeding', 'breathing']],
    ['blood test report shows low haemoglobin', [], ['bleeding', 'breathing']],
    ['chest pain and a racing heart', ['heart'], ['bleeding', 'eye']],
    ['vomiting and loose motions since morning', ['gut'], ['bleeding', 'eye']],
    ['bleeding from a cut on the hand', ['bleeding', 'injury'], ['eye', 'breathing']],
  ];
  for (const [words, has, hasNot] of cases) {
    it(words, () => {
      const said = mentionedSystems(words, adult());
      for (const s of has) expect(said.has(s as never), `${words} should mention ${s}`).toBe(true);
      for (const s of hasNot) expect(said.has(s as never), `${words} should not mention ${s}`).toBe(false);
    });
  }
});

describe('questions already answered count against the limit', () => {
  const answeredN = (n: number) => Object.fromEntries(rs.floors.slice(0, n).map(f => [f.sign, false]));
  it('with seven answered no more are asked, apart from a core question that is still unanswered', () => {
    const input = adult({ signs: answeredN(7) });
    const open = new Set(askableFloors(input, rs).map(f => f.sign));
    const r = selectRelevantSigns(input, rs, 'Stomach pain', null, Math.max(0, QUESTION_MAX - 7));
    expect(r.signs.every(s => universalSigns(input).includes(s) && open.has(s))).toBe(true);
  });
  it('a smaller budget gives fewer questions, never more than what is left', () => {
    for (const left of [1, 2, 3, 4, 5]) {
      const r = selectRelevantSigns(adult(), rs, 'Fever for two days and a cough', null, left);
      expect(r.signs.length, String(left)).toBeLessThanOrEqual(Math.max(left, universalSigns(adult()).length));
    }
  });
  it('round after round, the same patient is never asked the same question twice, and the total stays within the limit', () => {
    let signs: Record<string, boolean> = {};
    const seen: string[] = [];
    for (let round = 0; round < 5; round++) {
      const r = selectRelevantSigns(adult({ signs }), rs, 'bloodshot eyes. headache', null, round === 0 ? undefined : Math.max(0, QUESTION_MAX - Object.keys(signs).length));
      for (const s of r.signs) { expect(seen, s).not.toContain(s); seen.push(s); }
      if (r.signs.length === 0) break;
      signs = { ...signs, ...Object.fromEntries(r.signs.map(s => [s, false])) };
    }
    expect(Object.keys(signs).length).toBeLessThanOrEqual(QUESTION_MAX);
  });
});

describe('questions still open are kept', () => {
  const first = () => pick('bloodshot eyes. headache').signs;
  it('stay in the list, in order, even when the picker would now choose differently', () => {
    const open = first().slice(2);
    const r = selectRelevantSigns(adult(), rs, 'bloodshot eyes. headache', ['sudden_weakness_or_numbness', 'neck_stiffness_with_fever_or_headache'], undefined, [...open].reverse());
    expect(r.signs.slice(2, 2 + open.length)).toEqual([...open].reverse());
  });
  it('are left out once answered, once they no longer apply, or when the complaint no longer points there', () => {
    const input = adult({ signs: { worst_headache_sudden: false } });
    const r = selectRelevantSigns(input, rs, 'bloodshot eyes. headache', null, undefined, ['worst_headache_sudden', 'severe_bleeding', 'not_a_real_sign', 'sudden_vision_change']);
    expect(r.signs).not.toContain('worst_headache_sudden'); expect(r.signs).not.toContain('severe_bleeding'); expect(r.signs).not.toContain('not_a_real_sign'); expect(r.signs).toContain('sudden_vision_change');
  });
  it('are not repeated, and never push the list past its limit', () => {
    const open = rs.floors.map(f => f.sign);
    const r = selectRelevantSigns(adult(), rs, 'Fever and cough and stomach pain and headache and rash', null, undefined, [...open, ...open]);
    expect(new Set(r.signs).size).toBe(r.signs.length); expect(r.signs.length).toBeLessThanOrEqual(QUESTION_MAX);
  });
  it('a set kept from an earlier round is the same whether or not the AI answers this time', () => {
    const open = first().slice(2);
    const withAi = selectRelevantSigns(adult(), rs, 'bloodshot eyes. headache', ['sudden_weakness_or_numbness'], undefined, open);
    const without = selectRelevantSigns(adult(), rs, 'bloodshot eyes. headache', null, undefined, open);
    for (const s of open) { expect(withAi.signs).toContain(s); expect(without.signs).toContain(s); }
  });
  it('with nothing kept the result is what it always was', () => {
    expect(selectRelevantSigns(adult(), rs, 'Fever for two days', null, undefined, []).signs).toEqual(selectRelevantSigns(adult(), rs, 'Fever for two days', null).signs);
  });
});

describe('the AI can only pick from the list it was shown', () => {
  it('a code that is askable and eligible but was not offered is ignored', () => {
    const words = 'Stomach pain since yesterday';
    const offered = new Set(candidateFloors(adult(), rs, words).map(c => c.floor.sign));
    const outside = rs.floors.map(f => f.sign).find(s => !offered.has(s) && askableFloors(adult(), rs).some(f => f.sign === s) && systemOf(s) === 'abdomen');
    expect(outside, 'the bank has more abdomen questions than are offered').toBeTruthy();
    expect(selectRelevantSigns(adult(), rs, words, [outside!, 'pain_right_lower_belly']).signs).not.toContain(outside);
    expect(selectRelevantSigns(adult(), rs, words, ['pain_right_lower_belly']).signs).toContain('pain_right_lower_belly');
  });
  it('every code the AI is offered can be accepted', () => {
    const words = 'Fever for two days and a cough';
    const offered = candidateFloors(adult(), rs, words).filter(c => !c.must).map(c => c.floor.sign);
    const r = selectRelevantSigns(adult(), rs, words, offered);
    expect(r.source).toBe('ai');
    expect(r.signs.slice(universalSigns(adult()).length, universalSigns(adult()).length + 3)).toEqual(offered.slice(0, 3));
  });
});
