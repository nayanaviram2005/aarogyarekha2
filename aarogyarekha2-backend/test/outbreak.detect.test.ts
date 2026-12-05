import { describe, expect, it } from 'vitest';
import { classify, detectClusters, type OutbreakCase } from '../src/outbreak/detect.js';
import { EXPECTED, TEST_CASE_COUNT, testCases } from '../src/outbreak/testCases.js';

const NOW = Date.parse('2026-11-12T12:00:00Z');
const mk = (i: number, text: string, hoursAgo: number, village: string | null = 'Kantapada', over: Partial<OutbreakCase> = {}): OutbreakCase => ({ id: 'e' + i, patientId: 'p' + i, at: new Date(NOW - hoursAgo * 3_600_000).toISOString(), text, village, pincode: null, district: null, ageYears: 30, sex: 'female', ...over });

describe('which syndrome a complaint belongs to', () => {
  it.each([
    ['watery loose motions since morning', 'diarrhoeal'], ['dast aur ulti', 'diarrhoeal'], ['दस्त और उल्टी', 'diarrhoeal'], ['ଝାଡ଼ା ଓ ବାନ୍ତି', 'diarrhoeal'],
    ['yellow eyes and weakness', 'jaundice'], ['पीलिया', 'jaundice'], ['fever with red rash on body', 'fever_rash'], ['fever and cough', 'respiratory_fever'],
    ['fever with body ache and headache', 'acute_fever'], ['bukhar aur badan dard', 'acute_fever'], ['red eyes with discharge', 'red_eye'],
    ['no fever but cough', null], ['headache', null], ['cut on finger', null],
  ])('%s', (text, want) => { expect(classify(text)).toBe(want); });
});

describe('thresholds', () => {
  const diarrhoea = (n: number, hours: number[], village: string | null = 'A') => Array.from({ length: n }, (_, i) => mk(i, 'loose motions', hours[i % hours.length]!, village));
  it('two cases raise nothing', () => { expect(detectClusters(diarrhoea(2, [30]), NOW).alerts).toEqual([]); });
  it('three raise a watch, five a cluster, eight a possible outbreak', () => {
    expect(detectClusters(diarrhoea(3, [100, 120, 130]), NOW).alerts[0]?.level).toBe('watch');
    expect(detectClusters(diarrhoea(5, [100, 120, 130]), NOW).alerts[0]?.level).toBe('cluster');
    expect(detectClusters(diarrhoea(8, [100, 120, 130]), NOW).alerts[0]?.level).toBe('possible_outbreak');
  });
  it('a fast rise lifts five cases to a possible outbreak only when the last window was quiet', () => {
    expect(detectClusters(diarrhoea(5, [5, 10, 20]), NOW).alerts[0]?.level).toBe('possible_outbreak');
    const old = Array.from({ length: 5 }, (_, i) => mk(100 + i, 'loose motions', 200 + i, 'A'));
    expect(detectClusters([...diarrhoea(5, [5, 10, 20]), ...old], NOW).alerts[0]?.level).toBe('cluster');
  });
  it('the same patient twice counts once', () => {
    const rows = [mk(1, 'loose motions', 10), mk(1, 'loose motions', 20), mk(1, 'loose motions', 30)];
    expect(detectClusters(rows.map(r => ({ ...r, patientId: 'same' })), NOW).alerts).toEqual([]);
  });
  it('different villages or different syndromes do not add up', () => {
    const rows = [mk(1, 'loose motions', 10, 'A'), mk(2, 'loose motions', 10, 'B'), mk(3, 'loose motions', 10, 'C'), mk(4, 'yellow eyes', 10, 'A'), mk(5, 'cough and fever', 10, 'A')];
    expect(detectClusters(rows, NOW).alerts).toEqual([]);
  });
  it('village spelling case and spacing does not split an area', () => {
    const rows = [mk(1, 'loose motions', 10, 'Nuagaon'), mk(2, 'loose motions', 10, 'nuagaon '), mk(3, 'loose motions', 10, 'NUAGAON')];
    expect(detectClusters(rows, NOW).alerts[0]?.cases).toBe(3);
  });
  it('cases with no place are counted but never raise an alert', () => {
    const r = detectClusters(diarrhoea(6, [10], null), NOW);
    expect(r.alerts).toEqual([]); expect(r.unplaced).toBe(6);
  });
  it('falls back to the PIN code when there is no village', () => {
    const rows = [1, 2, 3].map(i => mk(i, 'loose motions', 10, null, { pincode: '754001' }));
    expect(detectClusters(rows, NOW).alerts[0]?.area).toBe('PIN 754001');
  });
  it('ignores cases older than two windows and cases from the future', () => {
    const rows = [mk(1, 'loose motions', 400), mk(2, 'loose motions', -5), mk(3, 'loose motions', 10), mk(4, 'loose motions', 10)];
    expect(detectClusters(rows, NOW).alerts).toEqual([]);
  });
  it('reports the age mix, the daily counts and the other areas with the same signal', () => {
    const rows = [...diarrhoea(5, [10, 30, 60], 'A').map((r, i) => ({ ...r, ageYears: [2, 8, 30, 70, null][i]! })), ...Array.from({ length: 3 }, (_, i) => mk(50 + i, 'loose motions', 12, 'B'))];
    const r = detectClusters(rows, NOW);
    const a = r.alerts.find(x => x.area === 'A')!;
    expect(a.ages).toEqual({ under5: 1, age5to17: 1, age18to59: 1, age60plus: 1, unknown: 1 });
    expect(a.byDay).toHaveLength(7); expect(a.byDay.reduce((s, d) => s + d.cases, 0)).toBe(5);
    expect(a.alsoIn).toEqual(['B']);
  });
});

describe('the 50 built-in test cases', () => {
  const cases = testCases(NOW);
  const res = detectClusters(cases, NOW);
  it('are fifty, almost all English, with a few Hindi and Odia', () => {
    expect(cases).toHaveLength(TEST_CASE_COUNT);
    expect(cases.filter(c => c.language === 'hi').length).toBeGreaterThanOrEqual(2);
    expect(cases.filter(c => c.language === 'or').length).toBeGreaterThanOrEqual(1);
    expect(cases.filter(c => c.language === 'en').length).toBeGreaterThanOrEqual(44);
    expect(new Set(cases.map(c => c.id)).size).toBe(50);
  });
  it('every complaint is recognised as one of the syndromes', () => {
    for (const c of cases) expect(classify(c.text), c.text).not.toBeNull();
  });
  for (const e of EXPECTED) {
    it(`${e.area}, ${e.syndrome}: ${e.level ?? 'no alert'}`, () => {
      const a = res.alerts.find(x => x.area === e.area && x.syndrome === e.syndrome);
      expect(a?.level ?? null).toBe(e.level);
    });
  }
  it('raises exactly the expected alerts and no others', () => {
    expect(res.alerts.length).toBe(EXPECTED.filter(e => e.level).length);
  });
});
