import { AGE_LIMITS, EXCLUDED_BY, FIRST_ASK, metaOf, orderOf, systemOf, type System } from './questionBank.js';
import { ADJACENT, conceptsOf, readComplaint, specificConcepts } from './complaintReader.js';
import type { FloorRule, RuleSet, TriageInput } from './types.js';

export const QUESTION_TARGET = 6;
export const QUESTION_MAX = 7;
export const SYSTEM_CAP = 3;
export const CANDIDATES_FOR_AI = 24;

export function ageAllowed(f: FloorRule, age: number | null): boolean {
  const lim = f.ageLimits ?? AGE_LIMITS[f.sign];
  return !(lim && age != null && ((lim.min != null && age < lim.min) || (lim.max != null && age > lim.max)));
}

export const SENSITIVE_SYSTEMS: ReadonlySet<System> = new Set<System>(['mental', 'poison', 'bites', 'burns']);

export const WORDS_REQUIRED: ReadonlySet<string> = new Set([
  'weapon_injury', 'object_stuck_in_body', 'object_stuck_in_eye', 'eye_injury', 'sexual_assault', 'chemical_in_eye', 'part_of_body_cut_off', 'near_drowning',
  'electric_shock_or_lightning', 'smoke_or_fire_exposure', 'major_trauma_or_burns', 'adult_major_trauma_or_burns', 'child_swallowed_battery_or_magnet',
  'serious_accident_or_big_fall', 'head_injury_with_warning_signs',
]);

const DEFAULT_FILL: readonly string[] = ['shock_signs', 'fainting_or_sudden_collapse', 'severe_bleeding', 'chest_pain'];

export function askableFloors(input: TriageInput, rs: RuleSet): FloorRule[] {
  return rs.floors.filter(f => {
    if (input.signs[f.sign] != null) return false;
    switch (f.population) {
      case 'any': return true;
      case 'child': return input.ageYears == null || input.ageYears < rs.news2.minAgeYears;
      case 'child_under_5': return input.ageYears == null || input.ageYears < 5;
      case 'adult': return input.ageYears == null || (input.ageYears >= rs.news2.minAgeYears && input.pregnant !== true);
      case 'pregnant': return input.pregnant == null || input.pregnant === true;
    }
  });
}

export function universalSigns(input: TriageInput): string[] {
  const out = ['unconscious_or_convulsing_now', 'severe_respiratory_distress'];
  if (input.ageYears == null || input.ageYears < 5) out.push('unable_to_drink_or_breastfeed');
  if (input.pregnant === true) out.push('heavy_vaginal_bleeding');
  return out;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function vitalSystems(input: TriageInput): Set<System> {
  const out = new Set<System>();
  const v = input.vitals; const age = input.ageYears;
  if (num(v.temperature_c) && v.temperature_c >= 38) out.add('fever');
  if (num(v.spo2_pct) && v.spo2_pct < 95) out.add('breathing');
  const rrLimit = age == null ? 24 : age < 1 ? 50 : age < 5 ? 40 : age < 12 ? 30 : 22;
  if (num(v.resp_rate_pm) && v.resp_rate_pm > rrLimit) out.add('breathing');
  const pulseLimit = age == null ? 120 : age < 1 ? 180 : age < 5 ? 160 : age < 12 ? 140 : 120;
  if (num(v.pulse_bpm) && (v.pulse_bpm > pulseLimit || v.pulse_bpm < 45)) out.add('heart');
  if (num(v.bp_systolic_mmhg) && v.bp_systolic_mmhg < 100 && (age == null || age >= 12)) out.add('heart');
  if (input.consciousness && input.consciousness !== 'alert') out.add('neuro');
  if (input.pregnant === true && num(v.bp_systolic_mmhg) && v.bp_systolic_mmhg >= 140) out.add('pregnancy');
  return out;
}

export function mentionedSystems(words: string, input: TriageInput): Set<System> {
  const out = new Set<System>(readComplaint(words).said);
  if (input.pregnant === true) out.add('pregnancy');
  if (input.ageYears != null && input.ageYears < 5) out.add('child');
  return out;
}

const tierWeight = (tier: number) => (5 - tier) * 0.25;

function cueHits(floors: FloorRule[], words: string): Map<string, number> {
  const hit = new Map<string, number>();
  for (const f of floors) {
    const m = metaOf(f.sign);
    if (!m?.cue) continue;
    const found = new Set<string>();
    for (const x of words.matchAll(new RegExp('\\b(?:' + m.cue.source + ')', m.cue.flags.replace('g', '') + 'g'))) found.add(x[0].toLowerCase());
    if (found.size > 0) hit.set(f.sign, Math.min(2, found.size));
  }
  return hit;
}

const questionConcepts = new Map<string, string[]>();
function conceptsOfQuestion(f: FloorRule): string[] {
  let c = questionConcepts.get(f.sign);
  if (!c) { c = specificConcepts(conceptsOf(`${f.label} ${f.question}`)); questionConcepts.set(f.sign, c); }
  return c;
}

function adjacentTo(said: ReadonlySet<System>, denied: ReadonlySet<System>): Set<System> {
  const out = new Set<System>();
  for (const s of said) for (const a of ADJACENT[s] ?? []) if (!said.has(a) && !denied.has(a)) out.add(a);
  return out;
}

const firstAskBonus = (system: System, sign: string): number => {
  const list = FIRST_ASK[system];
  const i = list ? list.indexOf(sign) : -1;
  return i < 0 || !list ? 0 : (list.length - i) * 0.15;
};

interface Ranked { sign: string; system: System; score: number; tier: number; said: boolean; cue: boolean; vital: boolean }

function rank(input: TriageInput, rs: RuleSet, words: string, exclude: ReadonlySet<string>): Ranked[] {
  const reading = readComplaint(words);
  const said = mentionedSystems(words, input);
  const vit = vitalSystems(input);
  const adj = adjacentTo(reading.said, reading.denied);
  const heard = new Set(specificConcepts(reading.concepts));
  const out: Ranked[] = [];
  const floors = askableFloors(input, rs);
  const cues = cueHits(floors, words);
  for (const f of floors) {
    if (exclude.has(f.sign)) continue;
    if (!ageAllowed(f, input.ageYears)) continue;
    if (EXCLUDED_BY[f.sign]?.some(s => said.has(s))) continue;
    const system = systemOf(f.sign);
    const isSaid = said.has(system); const isVital = vit.has(system); const cueN = cues.get(f.sign) ?? 0; const cue = cueN > 0;
    const shared = Math.min(1, conceptsOfQuestion(f).filter(c => heard.has(c)).length);
    const isAdj = !isSaid && !isVital && adj.has(system) && shared > 0;
    if (!isSaid && !isVital && !isAdj) continue;
    if (SENSITIVE_SYSTEMS.has(system) && !isSaid) continue;
    if (WORDS_REQUIRED.has(f.sign) && !cue) continue;
    out.push({
      sign: f.sign, system, tier: f.tier, said: isSaid, cue, vital: isVital,
      score: (cue ? 1.5 + 1.5 * cueN : 0) + shared * 1.4 + (isSaid ? 2 + firstAskBonus(system, f.sign) : 0) + (isAdj ? 1 + firstAskBonus(system, f.sign) * 0.5 : 0) + (isVital ? 3 : 0) + tierWeight(f.tier),
    });
  }
  const direct = (r: Ranked) => (r.said || r.vital ? 1 : 0);
  return out.sort((a, b) => direct(b) - direct(a) || b.score - a.score || a.tier - b.tier || orderOf(a.sign) - orderOf(b.sign));
}

export interface RelevanceResult { signs: string[]; source: 'ai' | 'topics' | 'core_only' | 'embedding'; reasons: Record<string, string>; pool?: string[]; scores?: Record<string, number> }

const SYSTEM_WORDS: Partial<Record<System, string>> = { fever: 'fever', breathing: 'breathing', heart: 'heart or circulation', neuro: 'the nervous system', pregnancy: 'the pregnancy', child: 'the child' };

function reasonFor(r: Ranked | undefined): string {
  if (!r) return 'Asked to complete the basic check.';
  const area = SYSTEM_WORDS[r.system] ?? r.system.replace(/_/g, ' ');
  if (r.vital) return `A recorded measurement is outside the usual range for ${area}.`;
  if (r.cue) return 'The complaint mentions this directly.';
  if (r.said) return `The complaint or patient details point to ${area}.`;
  return 'Related to what the patient described.';
}

function offeredSigns(ranked: Ranked[], limit: number = CANDIDATES_FOR_AI): Set<string> {
  const out = new Set<string>();
  const perSystem = new Map<System, number>();
  for (const r of ranked) {
    if (out.size >= limit) break;
    const n = perSystem.get(r.system) ?? 0;
    if (n >= 8) continue;
    perSystem.set(r.system, n + 1);
    out.add(r.sign);
  }
  return out;
}

export function selectRelevantSigns(input: TriageInput, rs: RuleSet, words: string, aiAsk: string[] | null, budget?: number, keep: readonly string[] = []): RelevanceResult {
  const open = new Set(askableFloors(input, rs).map(f => f.sign));
  const universal = universalSigns(input).filter(s => open.has(s));
  const said = mentionedSystems(words, input);
  const vit = vitalSystems(input);
  const limit = Math.max(universal.length, budget ?? (vit.size > 0 ? QUESTION_MAX : QUESTION_TARGET));

  const chosen: string[] = [...universal];
  const reasons: Record<string, string> = {};
  universal.forEach(s => { reasons[s] = 'Asked of every patient of this age and condition.'; });
  const perSystem = new Map<System, number>();
  const bump = (s: string) => perSystem.set(systemOf(s), (perSystem.get(systemOf(s)) ?? 0) + 1);
  universal.forEach(bump);
  let relaxed = false;
  const roomIn = (sign: string) => {
    const sys = systemOf(sign);
    const cap = said.has(sys) || vit.has(sys) ? SYSTEM_CAP + (relaxed ? 1 : 0) : 1;
    return (perSystem.get(sys) ?? 0) < cap;
  };

  let source: RelevanceResult['source'] = 'core_only';
  const ranked = rank(input, rs, words, new Set(universal));
  const rankedBy = new Map(ranked.map(r => [r.sign, r]));
  const take = (sign: string, why?: string) => { chosen.push(sign); bump(sign); reasons[sign] = why ?? reasonFor(rankedBy.get(sign)); };
  const eligible = new Set(ranked.map(r => r.sign));
  const offered = offeredSigns(ranked);

  for (const s of keep) {
    if (chosen.length >= limit) break;
    if (!open.has(s) || chosen.includes(s) || !eligible.has(s) || !roomIn(s)) continue;
    take(s);
    if (source === 'core_only') source = 'topics';
  }

  if (aiAsk && aiAsk.length > 0) {
    if (source === 'core_only') source = 'ai';
    for (const s of aiAsk) {
      if (chosen.length >= limit) break;
      if (!open.has(s) || chosen.includes(s) || !offered.has(s) || !roomIn(s)) continue;
      take(s, 'Chosen from the approved questions as the most useful next check for this complaint.');
    }
  }
  for (const r of ranked) {
    if (chosen.length >= limit) break;
    if (chosen.includes(r.sign) || !roomIn(r.sign)) continue;
    take(r.sign);
    if (source === 'core_only') source = 'topics';
  }
  if (chosen.length < QUESTION_TARGET - 1) {
    relaxed = true;
    for (const r of ranked) {
      if (chosen.length >= Math.min(QUESTION_TARGET - 1, limit)) break;
      if (chosen.includes(r.sign) || !roomIn(r.sign)) continue;
      take(r.sign);
      if (source === 'core_only') source = 'topics';
    }
  }
  if (chosen.length < 4) {
    for (const s of DEFAULT_FILL) {
      if (chosen.length >= Math.min(4, limit)) break;
      if (open.has(s) && !chosen.includes(s)) { chosen.push(s); reasons[s] = 'Asked as a basic safety check when little else applies.'; }
    }
  }
  return { signs: chosen, source, reasons };
}

export interface QuestionCandidate { floor: FloorRule; must: boolean }

export function candidateFloors(input: TriageInput, rs: RuleSet, words: string, limit: number = CANDIDATES_FOR_AI): QuestionCandidate[] {
  const byCode = new Map(rs.floors.map(f => [f.sign, f]));
  const universal = universalSigns(input).map(s => byCode.get(s)).filter((f): f is FloorRule => !!f && askableFloors(input, rs).some(a => a.sign === f.sign));
  const out: QuestionCandidate[] = universal.map(floor => ({ floor, must: true }));
  const ranked = rank(input, rs, words, new Set(universal.map(f => f.sign)));
  for (const sign of offeredSigns(ranked, limit)) out.push({ floor: byCode.get(sign)!, must: false });
  return out;
}
