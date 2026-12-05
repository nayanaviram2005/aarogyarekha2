import { describe, expect, it } from 'vitest';
import { getAnchoredQuestion, keepsMeaning, type AnchorCandidate } from '../src/ai/anchoredQuestion.js';
import { PiiLeak } from '../src/ai/redact.js';
import type { Generate } from '../src/ai/provider.js';
import type { TriageInput } from '../src/triage/types.js';

const input: TriageInput = { ageYears: 40, pregnant: false, vitals: {}, signs: {} };
const words = { complaint: 'cough for three weeks, losing weight', symptoms: [{ text: 'night sweats' }] };
const known = { names: ['Anita Rao'], identifiers: ['AR-0001', '+919876543210'] };
const pool: AnchorCandidate[] = [
  { sign: 'cough_over_2_weeks', id: 'R-1', tier: 3, label: 'Cough for more than 2 weeks', question: 'Has the patient had a cough for more than 2 weeks?' },
  { sign: 'unexplained_weight_loss_and_night_sweats', id: 'R-2', tier: 3, label: 'Weight loss and night sweats with no clear cause', question: 'Has the patient lost weight over weeks with night sweats or poor appetite?' },
  { sign: 'chest_pain', id: 'R-3', tier: 1, label: 'Chest pain or heaviness', question: 'Does the patient have chest pain or heaviness in the chest?' },
];
const gen = (text: string, seen: { system: string; user: string }[] = []): Generate => async r => { seen.push({ system: r.system, user: r.user }); return { text, provider: 'local', model: 'qwen2.5:7b' }; };
const run = (text: string, p = pool, seen: { system: string; user: string }[] = []) => getAnchoredQuestion(gen(text, seen), input, words, 'female', known, p);

describe('the anchored question', () => {
  it('takes the approved rule and a worded question, and the tier comes from the rule, not from the model', async () => {
    const r = await run(JSON.stringify({ id: 'R-2', question: 'Has the patient lost weight over the weeks, with night sweats?', tier: 1 }));
    expect(r.dropped).toBeNull(); expect(r.result).toEqual({ sign: 'unexplained_weight_loss_and_night_sweats', ruleId: 'R-2', tier: 3, question: 'Has the patient lost weight over the weeks, with night sweats?' });
  });
  it('accepts a reply wrapped in a code fence', async () => {
    const r = await run('```json\n{"id":"R-1","question":"Has the patient had this cough for more than 2 weeks?"}\n```');
    expect(r.result?.ruleId).toBe('R-1');
  });
  it('drops a reply that is not JSON, or has no id or question', async () => {
    for (const bad of ['not json', '{}', '{"id":"R-1"}', '{"question":"Is it a cough?"}']) expect((await run(bad)).dropped, bad).toBe('bad_reply');
  });
  it('adds nothing when the model says none of the approved questions fits', async () => {
    const r = await run('{"id":null}');
    expect(r.result).toBeNull(); expect(r.dropped).toBe('none_fits');
  });
  it('drops an id that is not in the list, so the model cannot invent a rule', async () => {
    const r = await run(JSON.stringify({ id: 'R-99', question: 'Has the patient had a cough for more than 2 weeks?' }));
    expect(r.result).toBeNull(); expect(r.dropped).toBe('unknown_rule');
  });
  it.each([
    ['not a question', 'The patient has had a cough for more than 2 weeks.'],
    ['two questions', 'Has the cough lasted 2 weeks? Is it getting worse?'],
    ['second person', 'Have you had a cough for more than 2 weeks?'],
    ['names a condition', 'Could the cough for more than 2 weeks be tuberculosis?'],
    ['advice', 'Should the patient take antibiotics for the cough over 2 weeks?'],
    ['a link', 'Has the patient had a cough over 2 weeks? see https://x.example'],
    ['too short', 'Cough?'],
  ])('drops wording that is %s', async (_n, question) => {
    const r = await run(JSON.stringify({ id: 'R-1', question }));
    expect(r.result).toBeNull(); expect(r.dropped).toBe('bad_wording');
  });
  it('drops a question that no longer checks what the approved rule checks', async () => {
    const r = await run(JSON.stringify({ id: 'R-1', question: 'Has the patient been feeling very tired lately?' }));
    expect(r.result).toBeNull(); expect(r.dropped).toBe('changed_meaning');
  });
  it('sends the approved list and the words, never the patient name or phone, and tells the model not to give a level', async () => {
    const seen: { system: string; user: string }[] = [];
    await getAnchoredQuestion(gen(JSON.stringify({ id: 'R-1', question: 'Has the patient had a cough for more than 2 weeks?' }), seen), { ...input, signs: { x: false } }, { complaint: 'Anita Rao has a cough for three weeks', symptoms: [] }, 'female', known, pool);
    const sent = seen[0]!.user;
    expect(sent).not.toContain('Anita'); expect(sent).toContain('R-2 | Weight loss and night sweats with no clear cause |'); expect(sent).toContain('cough for three weeks');
    expect(seen[0]!.system).toMatch(/never give a priority or level/); expect(seen[0]!.system).toMatch(/do not force one/);
  });
  it('masks phone numbers and email addresses in the patient words before sending', async () => {
    const seen: { system: string; user: string }[] = [];
    await getAnchoredQuestion(gen('{}', seen), input, { complaint: 'call me on 9876543210 or mail anita@example.com, cough for weeks', symptoms: [] }, 'female', { identifiers: ['9876543210'] }, pool);
    expect(seen[0]!.user).not.toContain('9876543210'); expect(seen[0]!.user).not.toContain('anita@example.com'); expect(seen[0]!.user).toContain('cough for weeks');
  });
});

describe('keeping the meaning', () => {
  it('accepts a rewording that shares the key words, and refuses unrelated text', () => {
    expect(keepsMeaning('Cough for more than 2 weeks Has the patient had a cough for more than 2 weeks?', 'Has the patient had this cough for over 2 weeks?')).toBe(true);
    expect(keepsMeaning('Cough for more than 2 weeks Has the patient had a cough for more than 2 weeks?', 'Is the patient tired?')).toBe(false);
  });
});
