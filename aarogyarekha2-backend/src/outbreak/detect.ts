import { readComplaint } from '../triage/complaintReader.js';

export type SyndromeId = 'diarrhoeal' | 'jaundice' | 'fever_rash' | 'respiratory_fever' | 'acute_fever' | 'red_eye';
export type AlertLevel = 'watch' | 'cluster' | 'possible_outbreak';

export interface OutbreakCase {
  id: string;
  patientId: string;
  at: string;
  text: string;
  village: string | null;
  pincode: string | null;
  district: string | null;
  ageYears: number | null;
  sex: string | null;
}

interface Syndrome { id: SyndromeId; label: string; causes: string[]; advice: string[] }

export const SYNDROMES: Record<SyndromeId, Syndrome> = {
  diarrhoeal: {
    id: 'diarrhoeal', label: 'Diarrhoea and vomiting',
    causes: ['Contaminated drinking water or food', 'Cholera', 'Typhoid', 'Hepatitis A or E'],
    advice: ['Check the water source the cases share', 'Start oral rehydration for every case', 'Collect stool samples from the first few severe cases', 'Tell the district surveillance officer (IDSP)'],
  },
  jaundice: {
    id: 'jaundice', label: 'Yellow eyes or skin (jaundice)',
    causes: ['Hepatitis A or E from water', 'Other liver infection'],
    advice: ['Check the water source the cases share', 'Send blood for liver tests and hepatitis markers', 'Tell the district surveillance officer (IDSP)'],
  },
  fever_rash: {
    id: 'fever_rash', label: 'Fever with rash',
    causes: ['Measles', 'Chickenpox', 'Dengue', 'Other viral fever with rash'],
    advice: ['Check vaccination status of the children', 'Keep suspected measles cases away from others', 'Send samples as the district officer directs', 'Tell the district surveillance officer (IDSP)'],
  },
  respiratory_fever: {
    id: 'respiratory_fever', label: 'Fever with cough or breathlessness',
    causes: ['Influenza-like illness', 'Other respiratory virus', 'Pneumonia', 'Tuberculosis if the cough is long'],
    advice: ['Ask about school, workplace or family contact between cases', 'Use masks in the waiting area', 'Send swabs as the district officer directs', 'Tell the district surveillance officer (IDSP)'],
  },
  acute_fever: {
    id: 'acute_fever', label: 'Fever with body ache or headache',
    causes: ['Dengue', 'Malaria', 'Typhoid', 'Scrub typhus', 'Other fever'],
    advice: ['Test for malaria and dengue where kits are available', 'Look for standing water and mosquito breeding near the cases', 'Tell the district surveillance officer (IDSP)'],
  },
  red_eye: {
    id: 'red_eye', label: 'Red, sticky or watering eyes',
    causes: ['Infectious conjunctivitis'],
    advice: ['Advise hand washing and not sharing towels', 'Ask about school or workplace contact between cases'],
  },
};

const JAUNDICE = /jaundice|yellow(ish)? (eyes?|skin|urine)|(eyes?|skin|urine) (is |are |has |have )?(turned |turning |looks? |became )?yellow|pil(i)?ya|पीलिया|पीली आँख|पीली आंख|ଜଣ୍ଡିସ|ହଳଦିଆ|ହଳଦିଆ/i;

export function classify(text: string): SyndromeId | null {
  if (JAUNDICE.test(text)) return 'jaundice';
  const c = readComplaint(text).concepts;
  const has = (id: string) => c.has(id);
  if (has('diarrhoea')) return 'diarrhoeal';
  if (has('fever') && has('skin')) return 'fever_rash';
  if (has('fever') && (has('cough') || has('breath') || has('cold') || has('sore_throat'))) return 'respiratory_fever';
  if (has('fever')) return 'acute_fever';
  if (has('red_eye')) return 'red_eye';
  return null;
}

export interface Thresholds { watch: number; cluster: number; outbreak: number; fastRise: number }
export const DEFAULT_THRESHOLDS: Thresholds = { watch: 3, cluster: 5, outbreak: 8, fastRise: 3 };

export interface AgeSplit { under5: number; age5to17: number; age18to59: number; age60plus: number; unknown: number }

export interface OutbreakAlert {
  key: string;
  syndrome: SyndromeId;
  label: string;
  area: string;
  level: AlertLevel;
  cases: number;
  last48h: number;
  previousWindow: number;
  firstSeen: string;
  lastSeen: string;
  byDay: { date: string; cases: number }[];
  ages: AgeSplit;
  sexes: { female: number; male: number; other: number; unknown: number };
  alsoIn: string[];
  possibleCauses: string[];
  suggestedSteps: string[];
  reason: string;
}

export interface OutbreakResult {
  generatedAt: string;
  windowDays: number;
  casesInWindow: number;
  classified: number;
  unplaced: number;
  alerts: OutbreakAlert[];
  thresholds: Thresholds;
}

const DAY = 86_400_000;
const LEVEL_RANK: Record<AlertLevel, number> = { possible_outbreak: 0, cluster: 1, watch: 2 };

export function areaOf(c: Pick<OutbreakCase, 'village' | 'pincode' | 'district'>): string | null {
  const v = c.village?.trim();
  if (v) return v.replace(/\s+/g, ' ');
  if (c.pincode?.trim()) return 'PIN ' + c.pincode.trim();
  return null;
}

const areaKey = (a: string) => a.toLowerCase();
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function ageBand(a: number | null, into: AgeSplit): void {
  if (a === null || !Number.isFinite(a)) into.unknown++;
  else if (a < 5) into.under5++;
  else if (a < 18) into.age5to17++;
  else if (a < 60) into.age18to59++;
  else into.age60plus++;
}

function levelFor(n: number, last48h: number, previous: number, t: Thresholds): { level: AlertLevel; reason: string } | null {
  if (n < t.watch) return null;
  const rising = previous === 0 ? n : n / previous;
  if (n >= t.outbreak) return { level: 'possible_outbreak', reason: `${n} cases in the window, at or above ${t.outbreak}` };
  if (n >= t.cluster && last48h >= t.fastRise && rising >= 2) return { level: 'possible_outbreak', reason: `${n} cases and rising: ${last48h} in the last 48 hours, ${previous} in the window before` };
  if (n >= t.cluster) return { level: 'cluster', reason: `${n} cases in the same area, at or above ${t.cluster}` };
  if (last48h >= t.fastRise) return { level: 'cluster', reason: `${last48h} cases in the last 48 hours` };
  return { level: 'watch', reason: `${n} cases in the same area, at or above ${t.watch}` };
}

export function detectClusters(cases: OutbreakCase[], now: number, windowDays = 7, thresholds: Thresholds = DEFAULT_THRESHOLDS): OutbreakResult {
  const winStart = now - windowDays * DAY;
  const prevStart = winStart - windowDays * DAY;
  const seen = new Set<string>();
  const inWindow: { c: OutbreakCase; t: number; s: SyndromeId | null; area: string | null }[] = [];
  const previous = new Map<string, Set<string>>();
  let unplaced = 0;

  for (const c of cases) {
    const t = Date.parse(c.at);
    if (!Number.isFinite(t) || t > now || t < prevStart) continue;
    const s = classify(c.text);
    const area = areaOf(c);
    if (t >= winStart) {
      inWindow.push({ c, t, s, area });
      if (s && !area) unplaced++;
    } else if (s && area) {
      const k = `${s}|${areaKey(area)}`;
      (previous.get(k) ?? previous.set(k, new Set()).get(k)!).add(c.patientId);
    }
  }

  const groups = new Map<string, { s: SyndromeId; area: string; rows: typeof inWindow }>();
  for (const r of inWindow) {
    if (!r.s || !r.area) continue;
    const k = `${r.s}|${areaKey(r.area)}`;
    const g = groups.get(k) ?? { s: r.s, area: r.area, rows: [] };
    g.rows.push(r); groups.set(k, g);
  }

  const alerts: OutbreakAlert[] = [];
  for (const [key, g] of groups) {
    const rows = g.rows.filter(r => { const id = r.c.patientId; const k = key + '|' + id; if (seen.has(k)) return false; seen.add(k); return true; });
    const n = rows.length;
    const last48h = rows.filter(r => r.t >= now - 2 * DAY).length;
    const prev = previous.get(key)?.size ?? 0;
    const lv = levelFor(n, last48h, prev, thresholds);
    if (!lv) continue;
    const ages: AgeSplit = { under5: 0, age5to17: 0, age18to59: 0, age60plus: 0, unknown: 0 };
    const sexes = { female: 0, male: 0, other: 0, unknown: 0 };
    const days = new Map<string, number>();
    for (let i = windowDays - 1; i >= 0; i--) days.set(dayKey(now - i * DAY), 0);
    for (const r of rows) {
      ageBand(r.c.ageYears, ages);
      const sx = (r.c.sex ?? '').toLowerCase();
      if (sx === 'female') sexes.female++; else if (sx === 'male') sexes.male++; else if (sx) sexes.other++; else sexes.unknown++;
      const dk = dayKey(r.t); if (days.has(dk)) days.set(dk, days.get(dk)! + 1);
    }
    const ts = rows.map(r => r.t);
    const syn = SYNDROMES[g.s];
    alerts.push({
      key, syndrome: g.s, label: syn.label, area: g.area, level: lv.level, cases: n, last48h, previousWindow: prev,
      firstSeen: new Date(Math.min(...ts)).toISOString(), lastSeen: new Date(Math.max(...ts)).toISOString(),
      byDay: [...days].map(([date, cases]) => ({ date, cases })), ages, sexes, alsoIn: [],
      possibleCauses: syn.causes, suggestedSteps: syn.advice, reason: lv.reason,
    });
  }

  for (const a of alerts) a.alsoIn = alerts.filter(b => b.syndrome === a.syndrome && b.key !== a.key).map(b => b.area).sort();
  alerts.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.cases - a.cases || a.area.localeCompare(b.area));

  return {
    generatedAt: new Date(now).toISOString(), windowDays, casesInWindow: inWindow.length,
    classified: inWindow.filter(r => r.s).length, unplaced, alerts, thresholds,
  };
}
