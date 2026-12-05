import { beforeEach, describe, expect, it } from 'vitest';
import type { Embedder } from '../src/ai/embed.js';
import { buildApp } from '../src/app.js';
import { DbError, type AuditEvent, type Deps, type NewConsent, type UserReader, type UserWriter } from '../src/deps.js';
import type { EncounterRow, PatientRow, VitalRow } from '../src/fhir/project.js';
import type { PatientFacts, TriageContext } from '../src/intake/input.js';
import { RuleSetUnavailable, type PersistArgs } from '../src/triage/persist.js';
import { triage } from '../src/triage/engine.js';
import { QUESTION_TARGET } from '../src/triage/relevance.js';
import { RULESET_DRAFT } from '../src/triage/ruleset.draft.js';
import { RULESET_EXPANDED } from '../src/triage/ruleset.expanded.js';
import { NonDiagnosticViolation } from '../src/guard/nonDiagnostic.js';

const P = '11111111-1111-4111-8111-111111111111';
const F = '22222222-2222-4222-8222-222222222222';
const E = '33333333-3333-4333-8333-333333333333';

const patient: PatientRow = {
  id: P, public_ref: 'AR-0001', registered_facility_id: F, full_name: 'Test Patient', preferred_language: 'en', sex: 'male',
  birth_date: '1990-01-01', age_years_reported: null, phone: null, address_line: null, village_town: null, district: null,
  state: null, pincode: null, updated_at: '2026-10-06T10:00:00Z',
};
const encRow = (over: Partial<EncounterRow> = {}): EncounterRow => ({
  id: E, patient_id: P, facility_id: F, status: 'draft', scenario: 'opd_queue', language: 'en', chief_complaint_original: null,
  chief_complaint_translated: null, submitted_at: null, closed_at: null, created_at: '2026-10-06T09:00:00Z', updated_at: '2026-10-06T09:00:00Z', ...over,
});

interface Store {
  consent: boolean; encounters: Map<string, EncounterRow>; symptoms: unknown[]; vitals: VitalRow[]; ctx: Map<string, TriageContext>;
  infos: { fieldCode: string; status: string; answer?: string }[]; consents: NewConsent[]; assessCalls: PersistArgs[];
  facts: PatientFacts; failWrite?: DbError; assessError?: Error; audits: AuditEvent[]; auditFails: boolean; writerCalls: string[];
}
let s: Store;

const reader = (token: string): UserReader => {
  const sees = token === 'clinician';
  return {
    getPatient: async id => (sees && id === P ? patient : null),
    getIdentifiers: async () => [],
  listPatients: async () => [], getQueue: async () => [], getEncounterSummary: async () => null, listFacilities: async () => [], getFacility: async () => null, getReferral: async () => null, listReferrals: async () => [], getConsents: async () => [], getNames: async () => ({}), listDocuments: async () => [], getDocument: async () => null, getExtraction: async () => null, getMe: async () => ({ displayName: 'T', memberships: [] }),
    getEncounter: async id => (sees ? s.encounters.get(id) ?? null : null),
    getVitals: async id => s.vitals.filter(v => v.encounter_id === id),
  };
};
const writer = (_t: string, _u: string): UserWriter => ({
  async registerPatient() { return { id: 'p-new', publicRef: 'AR-NEW' }; },
  async updatePatientPhone() { return true; },
  async hasActiveConsent() { s.writerCalls.push('consent-check'); return s.consent; },
  async recordConsent(c) { if (s.failWrite) throw s.failWrite; s.consents.push(c); s.consent = true; return { id: 'consent-1' }; },
  async createEncounter(e) { if (s.failWrite) throw s.failWrite; const r = encRow({ patient_id: e.patientId, facility_id: e.facilityId, scenario: e.scenario, language: e.language }); s.encounters.set(r.id, r); return r; },
  async addSymptom(_e, x) { if (s.failWrite) throw s.failWrite; s.symptoms.push(x); return { id: 'sym-1' }; },
  async addVital(e, v) { if (s.failWrite) throw s.failWrite; s.vitals.push({ id: `v${s.vitals.length}`, encounter_id: e, kind: v.kind, value: v.value, unit: v.unit, measured_at: '2026-10-06T09:40:00Z' }); return { id: 'vit-1' }; },
  async patientFacts() { return s.facts; },
  async getTriageContext(id) { return s.ctx.get(id) ?? {}; },
  async setTriageContext(id, c) { if (s.failWrite) throw s.failWrite; s.ctx.set(id, c); },
  async submitEncounter(id) { const e = s.encounters.get(id)!; s.encounters.set(id, { ...e, status: 'submitted' }); },
  async listOpenInfoCodes() { return s.infos.filter(i => i.status === 'open').map(i => i.fieldCode); },
  async addInfoRequests(_e, items) { for (const i of items) s.infos.push({ fieldCode: i.fieldCode, status: 'open' }); },
  async setComplaintTranslation() {}, async createDocument() { throw new Error('unused'); }, async uploadObject() {}, async downloadObject() { return Buffer.alloc(0); }, async verifyField() {}, async createReferral() { throw new Error('unused'); }, async updateReferralDraft() {}, async cancelReferral() {},
  async dismissInfoRequests(_e, keep) { let n = 0; for (const i of s.infos) if (i.status === 'open' && !keep.includes(i.fieldCode)) { i.status = 'dismissed'; n++; } return n; },
  async answerInfoRequests(_e, answers) { for (const a of answers) for (const i of s.infos) if (i.fieldCode === a.fieldCode && i.status === 'open') { i.status = 'answered'; i.answer = a.answer; } },
});

const approved = { ...RULESET_DRAFT, status: 'approved' as const };
const make = async (over: Partial<Deps> = {}, cfg: { consentRequired?: readonly string[] } = {}) => {
  const deps: Deps = {
    verifyToken: async t => (t === 'clinician' || t === 'outsider' ? { userId: 'u-' + t } : null),
    userReader: reader,
    userWriter: writer,
    review: async () => { throw new Error('review not used in this test'); },
    translator: { name: 'mock', model: 'mock', generate: async () => ({ text: '{}', provider: 'mock', model: 'mock' }) }, saveSymptomTranslations: async () => {}, logExternalRun: async () => {}, readText: async () => ({ engine: 'mock', engineVersion: null, text: '', confidence: 1, language: null }), finishUpload: async () => {}, failUpload: async () => {}, saveExtraction: async () => ({ extractionId: 'x' }), sendReferral: async () => { throw new Error('unused'); },
    assess: async args => {
      s.assessCalls.push(args);
      if (s.assessError) throw s.assessError;
      const decision = triage(args.input, approved);
      return { assessmentId: 'assess-1', version: 1, decision, queueUrgency: decision.urgencyCode, downgradeSuggested: false, ruleSet: approved };
    },
    audit: async e => { if (s.auditFails) throw new Error('audit down'); s.audits.push(e); },
    ...over,
  };
  return buildApp({ allowedOrigins: [], ...cfg }, deps);
};
type App = Awaited<ReturnType<typeof make>>;
const call = (app: App, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, token: string | null = 'clinician') =>
  app.inject({ method, url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

beforeEach(() => {
  s = { consent: true, encounters: new Map([[E, encRow()]]), symptoms: [], vitals: [], ctx: new Map(), infos: [], consents: [], assessCalls: [], audits: [], auditFails: false, writerCalls: [],
        facts: { birth_date: '1990-01-01', age_years_reported: null, sex: 'male', pregnancyOngoing: false } };
});

describe('consent screens switched off by setting', () => {
  const off = { consentRequired: ['referral_sharing'] };
  it('starts an encounter and saves entries with no consent recorded, when triage consent is not asked', async () => {
    s.consent = false; s.encounters.clear();
    const app = await make({}, off);
    const r = await call(app, 'POST', '/encounters', { patientId: P, chiefComplaint: 'cough' });
    expect(r.statusCode).toBe(201); expect(s.encounters.size).toBe(1);
    const id = [...s.encounters.keys()][0]!;
    expect((await call(app, 'POST', `/encounters/${id}/symptoms`, { text: 'fever' })).statusCode).toBe(201);
  });
  it('still refuses when triage consent is asked, even if others are off', async () => {
    s.consent = false; s.encounters.clear();
    const r = await call(await make({}, { consentRequired: ['referral_sharing', 'care_triage'] }), 'POST', '/encounters', { patientId: P, chiefComplaint: 'cough' });
    expect(r.statusCode).toBe(403); expect(s.encounters.size).toBe(0);
  });
  it('the referral-sharing check is never switched off', async () => {
    const app = await make({}, { consentRequired: [] });
    const me = await call(app, 'GET', '/me');
    expect(me.json().consentRequired).toEqual(['referral_sharing']);
  });
  it('tells the screens what is asked, so they can hide the rest', async () => {
    expect((await call(await make({}, off), 'GET', '/me')).json().consentRequired).toEqual(['referral_sharing']);
    expect((await call(await make(), 'GET', '/me')).json().consentRequired).toEqual(['care_triage', 'referral_sharing', 'external_ai_processing', 'reminders', 'status_messages', 'research_deidentified']);
  });
});

describe('consent gate (server-side)', () => {
  it('refuses to start an encounter without consent, and creates nothing', async () => {
    s.consent = false; s.encounters.clear();
    const r = await call(await make(), 'POST', '/encounters', { patientId: P, chiefComplaint: 'cough' });
    expect(r.statusCode).toBe(403);
    expect(r.json().issue[0].details.text).toMatch(/consent/i);
    expect(s.encounters.size).toBe(0);
  });

  it('starts an encounter once consent exists', async () => {
    const r = await call(await make(), 'POST', '/encounters', { patientId: P, scenario: 'campus_fever', language: 'hi', chiefComplaint: 'cough' });
    expect(r.statusCode).toBe(201);
    expect(r.json().status).toBe('draft');
    expect([...s.encounters.values()].some(e => e.scenario === 'campus_fever' && e.language === 'hi')).toBe(true);
  });
it.each([[{}], [{ chiefComplaint: '   ' }], [{ chiefComplaint: '' }]])('refuses a visit with no main complaint (%j), and creates nothing', async body => {    const before = s.encounters.size;    const r = await call(await make(), 'POST', '/encounters', { patientId: P, ...body });    expect(r.statusCode).toBe(400);    expect(s.encounters.size).toBe(before);  });  it('accepts Routine as the complaint for a routine check-up', async () => {    const r = await call(await make(), 'POST', '/encounters', { patientId: P, chiefComplaint: 'Routine' });    expect(r.statusCode).toBe(201);  });

  it.each([
    ['symptoms', 'POST', { text: 'Fever' }], ['vitals', 'POST', { kind: 'temperature_c', value: 38 }],
    ['triage-inputs', 'PUT', { consciousness: 'alert' }], ['submit', 'POST', undefined], ['assess', 'POST', undefined],
  ] as const)('refuses %s without consent', async (path, method, body) => {
    s.consent = false;
    const r = await call(await make(), method, `/encounters/${E}/${path}`, body);
    expect(r.statusCode).toBe(403);
    expect(s.symptoms).toHaveLength(0); expect(s.vitals).toHaveLength(0); expect(s.assessCalls).toHaveLength(0);
  });

  it('a user who cannot see the patient gets 404 and consent is never even checked (no information leak)', async () => {
    const r = await call(await make(), 'POST', '/encounters', { patientId: P, chiefComplaint: 'cough' }, 'outsider');
    expect(r.statusCode).toBe(404);
    expect(s.writerCalls).toEqual([]);
  });
});

describe('recording consent', () => {
  const valid = { method: 'digital', noticeVersion: 'v1' };
  it('records consent as the caller and audits it as a consent change', async () => {
    s.consent = false;
    const r = await call(await make(), 'POST', `/patients/${P}/consents`, valid);
    expect(r.statusCode).toBe(201);
    expect(s.consents[0]).toMatchObject({ patientId: P, purpose: 'care_triage', givenBy: 'self', method: 'digital', noticeVersion: 'v1' });
    expect(s.audits[0]).toMatchObject({ action: 'consent_change', entityType: 'consent', patientId: P });
    expect(JSON.stringify(s.audits)).not.toContain('Test Patient');
  });
  it('requires a witness name for verbal consent', async () => {
    const r = await call(await make(), 'POST', `/patients/${P}/consents`, { method: 'verbal_witnessed', noticeVersion: 'v1' });
    expect(r.statusCode).toBe(400);
    expect(s.consents).toHaveLength(0);
    expect((await call(await make(), 'POST', `/patients/${P}/consents`, { method: 'verbal_witnessed', noticeVersion: 'v1', witnessName: 'A. Witness' })).statusCode).toBe(201);
  });
  it('rejects unknown fields and bad purposes', async () => {
    expect((await call(await make(), 'POST', `/patients/${P}/consents`, { ...valid, captured_by: 'someone-else' })).statusCode).toBe(400);
    expect((await call(await make(), 'POST', `/patients/${P}/consents`, { ...valid, purpose: 'sell_data' })).statusCode).toBe(400);
  });
  it('404 for a patient the caller cannot see', async () => {
    expect((await call(await make(), 'POST', `/patients/${P}/consents`, valid, 'outsider')).statusCode).toBe(404);
  });
});

describe('authentication and access', () => {
  it('401 without a token on every intake route', async () => {
    const app = await make();
    for (const [m, u] of [['POST', '/encounters'], ['POST', `/encounters/${E}/symptoms`], ['POST', `/encounters/${E}/vitals`], ['PUT', `/encounters/${E}/triage-inputs`], ['POST', `/encounters/${E}/submit`], ['POST', `/encounters/${E}/assess`], ['POST', `/patients/${P}/consents`]] as const)
      expect((await call(app, m, u, {}, null)).statusCode, `${m} ${u}`).toBe(401);
  });
  it('an encounter the caller cannot see is 404 on every encounter route', async () => {
    const app = await make();
    for (const [m, p, b] of [['POST', 'symptoms', { text: 'x' }], ['POST', 'vitals', { kind: 'pulse_bpm', value: 80 }], ['PUT', 'triage-inputs', { consciousness: 'alert' }], ['POST', 'submit', undefined], ['POST', 'assess', undefined]] as const)
      expect((await call(app, m, `/encounters/${E}/${p}`, b, 'outsider')).statusCode, p).toBe(404);
    expect(s.assessCalls).toHaveLength(0);
  });
  it('a non-UUID encounter id is 400 before anything is loaded', async () => {
    expect((await call(await make(), 'POST', '/encounters/abc/symptoms', { text: 'x' })).statusCode).toBe(400);
  });
});

describe('validation: plain errors that never echo submitted values', () => {
  it('symptoms: requires both duration fields or neither, and a 0-10 severity', async () => {
    const app = await make();
    expect((await call(app, 'POST', `/encounters/${E}/symptoms`, { text: 'Fever', durationValue: 3 })).statusCode).toBe(400);
    expect((await call(app, 'POST', `/encounters/${E}/symptoms`, { text: 'Fever', severity: 11 })).statusCode).toBe(400);
    expect((await call(app, 'POST', `/encounters/${E}/symptoms`, { text: 'Fever', durationValue: 3, durationUnit: 'days', severity: 6 })).statusCode).toBe(201);
    expect(s.symptoms).toHaveLength(1);
  });
  it('rejects unexpected fields (strict), so a caller cannot slip in recorded_by or similar', async () => {
    expect((await call(await make(), 'POST', `/encounters/${E}/symptoms`, { text: 'Fever', recorded_by: 'someone-else' })).statusCode).toBe(400);
  });
  it('does not echo the submitted text in the error', async () => {
    const r = await call(await make(), 'POST', `/encounters/${E}/symptoms`, { text: 'SECRET-VALUE', severity: 99 });
    expect(r.statusCode).toBe(400);
    expect(r.body).not.toContain('SECRET-VALUE');
  });
  it('vitals: the unit is decided by the server, never by the client', async () => {
    const app = await make();
    expect((await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'temperature_c', value: 38.6, unit: 'F' })).statusCode).toBe(400);
    expect((await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'temperature_c', value: 38.6 })).statusCode).toBe(201);
    expect(s.vitals[0]).toMatchObject({ kind: 'temperature_c', value: 38.6, unit: 'Cel' });
    await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'bp_systolic_mmhg', value: 120 });
    expect(s.vitals[1]!.unit).toBe('mm[Hg]');
  });
  it('vitals: rejects an unknown kind and a non-number', async () => {
    const app = await make();
    expect((await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'mood', value: 5 })).statusCode).toBe(400);
    expect((await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'pulse_bpm', value: 'fast' })).statusCode).toBe(400);
  });
  it('triage-inputs: rejects an unknown sign code and unknown top-level fields', async () => {
    const app = await make();
    expect((await call(app, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { made_up_sign: true } })).statusCode).toBe(400);
    expect((await call(app, 'PUT', `/encounters/${E}/triage-inputs`, { tier: 1 })).statusCode).toBe(400);
    expect((await call(app, 'PUT', `/encounters/${E}/triage-inputs`, { consciousness: 'asleep' })).statusCode).toBe(400);
  });
  it('a database rule violation becomes a plain 422 with no database internals', async () => {
    s.failWrite = new DbError('23514', 'new row for relation "vitals" violates check constraint "vitals_check" DETAIL value 9999');
    const r = await call(await make(), 'POST', `/encounters/${E}/vitals`, { kind: 'temperature_c', value: 9999 });
    expect(r.statusCode).toBe(422);
    expect(r.body).not.toMatch(/relation|constraint|9999/);
  });
  it('a row-level-security refusal becomes 403', async () => {
    s.failWrite = new DbError('42501', 'new row violates row-level security policy for table "symptom_entries"');
    const r = await call(await make(), 'POST', `/encounters/${E}/symptoms`, { text: 'Fever' });
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toContain('symptom_entries');
  });
});

describe('triage answers', () => {
  it('merges answers across calls instead of replacing them, and null clears a value', async () => {
    const app = await make();
    await call(app, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { central_cyanosis: false }, consciousness: 'alert' });
    await call(app, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { shock_signs: false }, onSupplementalOxygen: true });
    expect(s.ctx.get(E)).toEqual({ consciousness: 'alert', onSupplementalOxygen: true, signs: { central_cyanosis: false, shock_signs: false } });
    await call(app, 'PUT', `/encounters/${E}/triage-inputs`, { consciousness: null });
    expect(s.ctx.get(E)!.consciousness).toBeNull();
    expect(s.ctx.get(E)!.signs).toEqual({ central_cyanosis: false, shock_signs: false });
  });
  it('marks the matching follow-up question as answered', async () => {
    s.infos.push({ fieldCode: 'sign.central_cyanosis', status: 'open' }, { fieldCode: 'sign.shock_signs', status: 'open' });
    await call(await make(), 'PUT', `/encounters/${E}/triage-inputs`, { signs: { central_cyanosis: true } });
    expect(s.infos.find(i => i.fieldCode === 'sign.central_cyanosis')).toMatchObject({ status: 'answered', answer: 'yes' });
    expect(s.infos.find(i => i.fieldCode === 'sign.shock_signs')!.status).toBe('open');
  });
  it('recording a vital answers its follow-up question', async () => {
    s.infos.push({ fieldCode: 'vital.spo2_pct', status: 'open' });
    await call(await make(), 'POST', `/encounters/${E}/vitals`, { kind: 'spo2_pct', value: 97 });
    expect(s.infos[0]).toMatchObject({ status: 'answered', answer: '97' });
  });
});

describe('encounter lifecycle', () => {
  it('submit moves draft to submitted, once', async () => {
    const app = await make();
    expect((await call(app, 'POST', `/encounters/${E}/submit`)).statusCode).toBe(200);
    expect(s.encounters.get(E)!.status).toBe('submitted');
    const again = await call(app, 'POST', `/encounters/${E}/submit`);
    expect(again.statusCode).toBe(409);
  });
  it.each(['closed', 'cancelled', 'referred', 'reviewed'] as const)('a %s encounter cannot be edited or assessed', async status => {
    s.encounters.set(E, encRow({ status }));
    const app = await make();
    expect((await call(app, 'POST', `/encounters/${E}/symptoms`, { text: 'x' })).statusCode).toBe(409);
    expect((await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'pulse_bpm', value: 80 })).statusCode).toBe(409);
    expect((await call(app, 'POST', `/encounters/${E}/assess`)).statusCode).toBe(409);
    expect(s.symptoms).toHaveLength(0); expect(s.assessCalls).toHaveLength(0);
  });
});

describe('assessment', () => {
  beforeEach(() => {
    s.facts = { birth_date: '2023-06-01', age_years_reported: null, sex: 'male', pregnancyOngoing: false };
  });

  it('runs the engine on the stored facts and returns the tier, the reason, and ranked follow-up questions', async () => {
    const app = await make();
    await call(app, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { vomits_everything: true } });
    await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'temperature_c', value: 39.2 });
    const r = await call(app, 'POST', `/encounters/${E}/assess`);
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b).toMatchObject({ tier: 2, urgencyCode: 'orange', version: 1, vulnerable: true });
    expect(b.winning.ruleId).toBe('IMNCI-G2');
    expect(b.disclaimer).toMatch(/does not diagnose/i);
    expect(b.followUps.length).toBeGreaterThan(0);
    expect(b.followUps[0].rank).toBe(1);
    expect(s.assessCalls[0]!.input.signs).toEqual({ vomits_everything: true });
    expect(s.assessCalls[0]!.input.vitals).toEqual({ temperature_c: 39.2 });
    expect(s.assessCalls[0]!.input.ageYears).toBeGreaterThan(3);
  });

  it('saves follow-up questions once and does not duplicate them on a re-run', async () => {
    const app = await make();
    await call(app, 'POST', `/encounters/${E}/assess`);
    const first = s.infos.length;
    expect(first).toBeGreaterThan(0);
    await call(app, 'POST', `/encounters/${E}/assess`);
    expect(s.infos.length).toBe(first);
  });

  it('writes an audit record that names the tier but contains no patient data', async () => {
    await call(await make(), 'POST', `/encounters/${E}/assess`);
    const a = s.audits.find(x => x.entityType === 'triage_assessment')!;
    expect(a).toMatchObject({ action: 'create', patientId: P, facilityId: F, outcome: 'success' });
    expect(JSON.stringify(a)).not.toContain('Test Patient');
  });

  it('explains plainly when the triage rules are not approved, and stores nothing', async () => {
    s.assessError = new RuleSetUnavailable('not_approved', 'aarogyarekha-layered@0.1.1 is draft');
    const r = await call(await make(), 'POST', `/encounters/${E}/assess`);
    expect(r.statusCode).toBe(503);
    expect(r.json().issue[0].details.text).toMatch(/not approved/i);
    expect(r.body).not.toContain('aarogyarekha-layered');
    expect(s.infos).toHaveLength(0);
  });

  it('a safety-check block returns a generic 500 and no tier', async () => {
    s.assessError = new NonDiagnosticViolation([{ rule: 'D1-diagnosis-word@$.x', severity: 'block', match: 'diagnosis' }]);
    const r = await call(await make(), 'POST', `/encounters/${E}/assess`);
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('diagnosis');
    expect(r.json().tier).toBeUndefined();
  });

  it('withholds the result if the audit record cannot be written (fail closed)', async () => {
    s.auditFails = true;
    const r = await call(await make(), 'POST', `/encounters/${E}/assess`);
    expect(r.statusCode).toBe(503);
    expect(r.json().tier).toBeUndefined();
  });

  it('a failure saving follow-up questions does not hide a stored assessment', async () => {
    const app = await make({ userWriter: (t, u) => ({ ...writer(t, u), addInfoRequests: async () => { throw new Error('db hiccup'); } }) });
    const r = await call(app, 'POST', `/encounters/${E}/assess`);
    expect(r.statusCode).toBe(200);
    expect(r.json().followUpsSaved).toBe(false);
    expect(r.json().tier).toBeDefined();
  });

  it('a generic failure is a plain 502 with no internals', async () => {
    s.assessError = new Error('connection to db.secret-host refused');
    const r = await call(await make(), 'POST', `/encounters/${E}/assess`);
    expect(r.statusCode).toBe(502);
    expect(r.body).not.toContain('secret-host');
  });
});

describe('AI second opinion on priority', () => {
  const consent = { id: 'c-ai', purpose: 'care_triage', granted_at: '2025-01-01T00:00:00Z', revoked_at: null, expires_at: null };
  const summary = { symptoms: [{ id: 's1', text_original: 'my son cries and will not drink', text_translated: null, lang: 'en', duration_value: 2, duration_unit: 'days', severity: 6, created_at: '2026-10-06T09:00:00Z' }] };
  let sent: { system: string; user: string }[]; let runs: { purpose?: string; status: string }[]; let reply: string | Error;
  beforeEach(() => {
    sent = []; runs = []; reply = JSON.stringify({ tier: 2, reason: 'A young child who will not drink and is unusually irritable should be seen soon.' });
    s.facts = { birth_date: '2023-06-01', age_years_reported: null, sex: 'male', pregnancyOngoing: false };
  });
  const withAi = (o: { consents?: unknown[]; name?: 'mock' | 'claude'; logFails?: boolean } = {}) => make({
    userReader: t => ({ ...reader(t), getConsents: async () => (o.consents ?? [consent]) as never, getEncounterSummary: async () => summary as never }),
    translator: { name: o.name ?? 'claude', model: 'm', generate: async r => { sent.push(r); if (reply instanceof Error) throw reply; return { text: reply, provider: 'claude', model: 'm' }; } },
    logExternalRun: async a => { if (o.logFails) throw new Error('log down'); runs.push(a); },
  });
  const assess = async (app: App) => { await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'temperature_c', value: 36.8 }); return call(app, 'POST', `/encounters/${E}/assess`); };

  it('raises the priority when the model sees more urgency than the rules, and says so', async () => {
    const r = await assess(await withAi()); const b = r.json();
    expect(r.statusCode).toBe(200); expect(b.tier).toBe(2);
    expect(b.aiOpinion).toMatchObject({ status: 'ok', tier: 2, relation: 'raised', machineGenerated: true, provider: 'claude' }); expect(b.aiOpinion.rulesTier).toBeGreaterThan(2);
    expect(s.assessCalls[0]!.input.externalHints).toEqual([{ code: 'ai_second_opinion', tier: 2, source: 'external_secondary' }]);
  });
  it('a model that says LOWER than the rules cannot lower the result; it is reported as lower', async () => {
    reply = JSON.stringify({ tier: 4, reason: 'Looks routine.' });
    await call(await withAi(), 'PUT', `/encounters/${E}/triage-inputs`, { signs: { vomits_everything: true } });
    const app = await withAi(); await call(app, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { vomits_everything: true } });
    const b = (await assess(app)).json();
    expect(b.tier).toBe(2); expect(b.aiOpinion).toMatchObject({ tier: 4, rulesTier: 2, relation: 'lower' });
  });
  it('sends nothing when no triage consent is active (no separate AI consent exists), and says why', async () => {
    const b = (await assess(await withAi({ consents: [] }))).json();
    expect(sent).toEqual([]); expect(b.aiOpinion).toMatchObject({ status: 'no_consent', tier: null }); expect(s.assessCalls[0]!.input.externalHints).toBeUndefined();
  });
  it('is not used with the mock provider', async () => { const b = (await assess(await withAi({ name: 'mock' }))).json(); expect(sent).toEqual([]); expect(b.aiOpinion.status).toBe('not_set_up'); });
  it('never sends the patient name or reference, and logs the outside call', async () => {
    await assess(await withAi());
    expect(sent).toHaveLength(1); expect(sent[0]!.user).not.toMatch(/Test Patient|AR-0001/); expect(sent[0]!.user).toMatch(/Age: \d+ months|Age: \d years/); expect(sent[0]!.user).toMatch(/will not drink/);
    expect(runs).toEqual([expect.objectContaining({ purpose: 'triage_opinion', status: 'ok' })]);
  });
  it('a failing or slow service leaves the rules result alone', async () => {
    const { AiError } = await import('../src/ai/provider.js'); reply = new AiError('timeout', 'slow');
    const r = await assess(await withAi()); expect(r.statusCode).toBe(200); expect(r.json().aiOpinion).toMatchObject({ status: 'unavailable', tier: null }); expect(runs[0]).toMatchObject({ status: 'timeout' });
  });
  it('an unusable or diagnosing reply is dropped', async () => {
    reply = 'not json'; expect((await assess(await withAi())).json().aiOpinion.status).toBe('unusable');
    reply = JSON.stringify({ tier: 2, reason: 'This is dengue fever, start antibiotics.' }); const b = (await assess(await withAi())).json(); expect(b.aiOpinion.status).toBe('unusable'); expect(JSON.stringify(b)).not.toMatch(/dengue/);
    reply = JSON.stringify({ tier: 9, reason: 'x' }); expect((await assess(await withAi())).json().aiOpinion.status).toBe('unusable');
  });
  it('if the outside call cannot be recorded, the opinion is not used', async () => { const b = (await assess(await withAi({ logFails: true }))).json(); expect(b.aiOpinion.status).toBe('unavailable'); expect(s.assessCalls[0]!.input.externalHints).toBeUndefined(); });
  it('the audit record holds tiers and status only', async () => {
    await assess(await withAi()); const a = s.audits.find(x => x.entityType === 'triage_assessment')!; expect(a.details).toMatchObject({ aiStatus: 'ok', aiTier: 2 }); expect(JSON.stringify(a)).not.toMatch(/will not drink|irritable/);
  });
});

describe('questions that fit the patient', () => {
  const PROPA = { ...RULESET_EXPANDED, status: 'approved' as const };
  const consent = { id: 'c-ai', purpose: 'care_triage', granted_at: '2025-01-01T00:00:00Z', revoked_at: null, expires_at: null };
  let askedCandidates: string; let reply: string; let withConsent: boolean; let askedAnchored: string[]; let anchoredReply: (user: string) => string; let askedDrafts: string[]; let draftReply: string;
  beforeEach(() => {
    askedDrafts = []; draftReply = '{}';
    askedCandidates = ''; withConsent = true; askedAnchored = []; anchoredReply = () => '{}';
    reply = JSON.stringify({ tier: 4, reason: 'Routine stomach pain with normal measurements.', ask: ['sudden_severe_abdominal_or_back_pain', 'pain_right_lower_belly', 'mental_health_crisis_NOT_A_CODE'], questions: [{ code: 'pain_right_lower_belly', text: 'Is the pain mainly low on the right side, and worse when walking?' }, { code: 'unconscious_or_convulsing_now', text: 'Is the patient unconscious, or having a fit right now?' }, { code: 'severe_respiratory_distress', text: 'This is cyanosis, treat now' }] });
    s.facts = { birth_date: '1990-01-01', age_years_reported: null, sex: 'male', pregnancyOngoing: false };
    s.encounters.set(E, encRow({ chief_complaint_original: 'stomach pain since yesterday' }));
  });
  const app = (o: { ai?: boolean; rules?: boolean; hang?: boolean; waitMs?: number; embedder?: Embedder; priorNote?: Record<string, unknown>; anchored?: boolean; aiChecks?: boolean; aiRules?: import('../src/triage/aiRuleStore.js').AiRuleStore } = {}) => make({
    ...(o.waitMs !== undefined ? { aiOpinionWaitMs: o.waitMs } : {}),
    ...(o.anchored || o.aiChecks ? { features: { anchoredQuestion: !!o.anchored, aiChecks: !!o.aiChecks, aiChecksBelow: 1.01 } } : {}),
    ...(o.aiRules ? { aiRules: o.aiRules } : {}),
    ...(o.embedder ? { embedder: o.embedder } : {}),
    ...(o.rules === false ? {} : { loadRuleSet: async () => PROPA }),
    assess: async args => { s.assessCalls.push(args); const used = args.extraFloors?.length ? { ...PROPA, floors: [...PROPA.floors, ...args.extraFloors] } : PROPA; const decision = triage(args.input, used); return { assessmentId: 'a1', version: 1, decision, queueUrgency: decision.urgencyCode, downgradeSuggested: false, ruleSet: used }; },
    userReader: t => ({ ...reader(t), getConsents: async () => (withConsent ? [consent] : []) as never, getEncounterSummary: async () => ({ symptoms: [{ id: 's1', text_original: 'pain in the stomach', text_translated: null, lang: 'en', duration_value: 1, duration_unit: 'days', severity: 5, created_at: '2026-10-06T09:00:00Z' }], ...(o.priorNote ? { assessment: { id: 'a0', version: 1, created_at: '2026-10-06T09:00:00Z', urgency_code: 'green', note: o.priorNote, signals: [] } } : {}) }) as never }),
    translator: { name: o.ai === false ? 'mock' : 'claude', model: 'm', generate: async r => { if (r.system.startsWith('You help a nurse in an outpatient')) { askedDrafts.push(r.user); return { text: draftReply, provider: 'claude', model: 'm' }; } if (r.system.startsWith('You help a nurse ask one more')) { askedAnchored.push(r.user); if (o.hang) await new Promise<void>(() => {}); return { text: anchoredReply(r.user), provider: 'claude', model: 'm' }; } askedCandidates = r.user; if (o.hang) await new Promise<void>(() => {}); return { text: reply, provider: 'claude', model: 'm' }; } },
  });
  const go = async (a: App) => { await call(a, 'POST', `/encounters/${E}/vitals`, { kind: 'temperature_c', value: 36.8 }); return (await call(a, 'POST', `/encounters/${E}/assess`)).json(); };
  const codes = (b: { followUps: { fieldCode: string }[] }) => b.followUps.map(f => f.fieldCode);

  it('with the AI: core emergency signs plus only what the AI picked from the offered list, not everything', async () => {
    const b = await go(await app()); const c = codes(b);
    expect(b.questionsFrom).toBe('ai'); expect(c).toContain('sign.severe_respiratory_distress'); expect(c).toContain('sign.unconscious_or_convulsing_now'); expect(c).toContain('sign.sudden_severe_abdominal_or_back_pain'); expect(c).toContain('sign.pain_right_lower_belly');
    expect(c).not.toContain('sign.mental_health_crisis'); expect(c).not.toContain('sign.weapon_injury'); expect(c.some(x => x.includes('NOT_A_CODE'))).toBe(false);
    expect(c.filter(x => x.startsWith('sign.')).length).toBeLessThanOrEqual(6);
  });
  it('the questions are worded by the AI for this patient; bad wording falls back to the rule text', async () => {
    const f = (await go(await app())).followUps as { fieldCode: string; question: string; wording: string }[];
    expect(f.find(x => x.fieldCode === 'sign.pain_right_lower_belly')).toMatchObject({ question: 'Is the pain mainly low on the right side, and worse when walking?', wording: 'ai' });
    expect(f.find(x => x.fieldCode === 'sign.unconscious_or_convulsing_now')).toMatchObject({ question: 'Is the patient unconscious, or having a fit right now?', wording: 'ai' });
    expect(f.find(x => x.fieldCode === 'sign.severe_respiratory_distress')).toMatchObject({ wording: 'rules' });
  });
  it('without the AI every question is the rule text as written', async () => {
    withConsent = false; const f = (await go(await app())).followUps as { wording: string }[]; expect(f.every(x => x.wording === 'rules')).toBe(true);
  });
  it('the AI is offered the open signs to choose from, and the core ones only to word, and is told to pick only ones that fit', async () => {
    await go(await app()); expect(askedCandidates).toContain('Possible questions'); expect(askedCandidates).toContain('pain_right_lower_belly:'); const [always, possible] = askedCandidates.split('Possible questions'); expect(always).toContain('Always asked'); expect(always).toContain('severe_respiratory_distress:'); expect(possible).not.toContain('severe_respiratory_distress:'); expect(possible).not.toContain('central_cyanosis:'); expect(askedCandidates).toContain('stomach pain since yesterday');
  });
  it('without an active consent it falls back to topic matching: stomach questions, no self-harm questions', async () => {
    withConsent = false; const b = await go(await app()); const c = codes(b);
    expect(b.questionsFrom).toBe('topics'); expect(c).toContain('sign.sudden_severe_abdominal_or_back_pain'); expect(c).not.toContain('sign.mental_health_crisis'); expect(c).not.toContain('sign.overdose_poisoning_or_self_harm');
  });
  describe('questions written by the AI when no rule fits well', () => {
    const e: Embedder = { name: 'local', model: 'nomic-embed-text', embed: async texts => texts.map(t => [t.length % 7 + 1, t.charCodeAt(0) % 5 + 1, (t.charCodeAt(t.length - 1) % 3) + 1]) };
    const four = () => JSON.stringify({ checks: [
      { question: 'Is the pain worse when the patient puts weight on the leg?', tier: 3 },
      { question: 'Is the knee hot and swollen?', tier: 2 },
      { question: 'Is the patient unable to walk at all?', tier: 2 },
      { question: 'Has the patient had a fall or twisting injury?', tier: 3 },
    ] });
    const signs = (b: { followUps: { fieldCode: string }[] }) => b.followUps.map(f => f.fieldCode).filter(c => c.startsWith('sign.'));

    it('does nothing unless it is switched on', async () => {
      draftReply = four(); const b = await go(await app({ embedder: e }));
      expect(askedDrafts).toHaveLength(0); expect(b.aiChecks).toMatchObject({ status: 'skipped', count: 0 }); expect(s.assessCalls[0]!.extraFloors).toBeUndefined();
    });
    it('asks the four written questions instead of weakly matched rule questions, with their tier and a not-reviewed note', async () => {
      draftReply = four(); const b = await go(await app({ embedder: e, aiChecks: true }));
      expect(askedDrafts).toHaveLength(1);
      expect(b.aiChecks).toMatchObject({ status: 'ok', count: 4 });
      const c = signs(b); expect(c).toHaveLength(4); expect(c.every(x => /^sign\.ai_[0-9a-f]{10}$/.test(x))).toBe(true);
      const call = s.assessCalls[0]!; expect(call.extraFloors).toHaveLength(4); expect(call.aiChecks!.map(x => x.tier).sort()).toEqual([2, 2, 3, 3]);
      expect(call.input.askReasons![call.aiChecks![0]!.sign]).toMatch(/not reviewed by a clinician/);
      expect(b.followUps.find((f: { fieldCode: string }) => f.fieldCode === `sign.${call.aiChecks![1]!.sign}`).question).toBe('Is the knee hot and swollen?');
    });
    it('sends no names or reference numbers to the outside service', async () => {
      draftReply = four(); await go(await app({ embedder: e, aiChecks: true }));
      expect(askedDrafts[0]).not.toMatch(/Test Patient|AR-0001/);
    });
    it('a yes to a written question counts at the tier the AI gave, and the check is kept for later rounds', async () => {
      draftReply = four(); const first = await go(await app({ embedder: e, aiChecks: true }));
      const hot = s.assessCalls[0]!.aiChecks!.find(x => x.question === 'Is the knee hot and swollen?')!;
      const note = { aiChecks: s.assessCalls[0]!.aiChecks };
      s.ctx.set(E, { signs: { [hot.sign]: true } } as never);
      askedDrafts.length = 0;
      const again = await go(await app({ embedder: e, aiChecks: true, priorNote: note }));
      expect(askedDrafts).toHaveLength(0); expect(again.tier).toBe(2); expect(first.tier).not.toBe(2);
      expect(s.assessCalls.at(-1)!.extraFloors).toHaveLength(4);
    });
    it('falls back to the rule questions when the reply is unusable, too short, or the service fails', async () => {
      draftReply = 'not json'; let b = await go(await app({ embedder: e, aiChecks: true }));
      expect(b.aiChecks).toMatchObject({ status: 'dropped:bad_reply', count: 0 }); expect(signs(b).some(x => x.startsWith('sign.ai_'))).toBe(false); expect(s.assessCalls.at(-1)!.extraFloors).toBeUndefined();
      s.infos.length = 0; draftReply = JSON.stringify({ checks: [{ question: 'Is it dengue?', tier: 2 }, { question: 'Do you feel hot?', tier: 3 }] });
      b = await go(await app({ embedder: e, aiChecks: true })); expect(b.aiChecks).toMatchObject({ status: 'dropped:too_few', count: 0 });
    });
    it('is not used without the patient\'s consent or without a configured service', async () => {
      draftReply = four(); withConsent = false; let b = await go(await app({ embedder: e, aiChecks: true }));
      expect(askedDrafts).toHaveLength(0); expect(b.aiChecks.count).toBe(0);
      s.infos.length = 0; withConsent = true; b = await go(await app({ embedder: e, aiChecks: true, ai: false })); expect(askedDrafts).toHaveLength(0); expect(b.aiChecks).toMatchObject({ status: 'not_set_up', count: 0 });
    });
    const stored = (list: { sign: string; tier: 1 | 2 | 3; label: string; question: string }[]) => {
      const saved: typeof list = [];
      return { saved, store: { recall: async () => list, remember: async (c: typeof list) => { saved.push(...c); return c.length; }, counts: async () => ({ total: 0, unreviewed: 0, approved: 0, rejected: 0 }) } };
    };
    const old = (n: number) => Array.from({ length: n }, (_, i) => ({ sign: `ai_00000000${i}${i}`.slice(0, 13), tier: 3 as const, label: `earlier check ${i}`, question: `Is earlier check ${i} present?` }));

    it('saves the checks it had to write so the next similar complaint can reuse them', async () => {
      draftReply = four(); const m = stored([]);
      await go(await app({ embedder: e, aiChecks: true, aiRules: m.store as never }));
      expect(m.saved).toHaveLength(4); expect(m.saved.every(x => /^ai_[0-9a-f]{10}$/.test(x.sign))).toBe(true);
    });
    it('reuses earlier written checks without calling the outside service', async () => {
      draftReply = four(); const m = stored(old(4));
      const b = await go(await app({ embedder: e, aiChecks: true, aiRules: m.store as never }));
      expect(askedDrafts).toHaveLength(0); expect(b.aiChecks).toMatchObject({ status: 'reused', count: 4 }); expect(m.saved).toHaveLength(0);
      expect(s.assessCalls[0]!.aiChecks!.map(x => x.label)).toEqual(old(4).map(x => x.label));
    });
    it('tops up from the service when too few earlier checks fit, and saves only the new ones', async () => {
      draftReply = four(); const m = stored(old(2));
      const b = await go(await app({ embedder: e, aiChecks: true, aiRules: m.store as never }));
      expect(askedDrafts).toHaveLength(1); expect(b.aiChecks.count).toBe(4); expect(m.saved).toHaveLength(4);
      expect(s.assessCalls[0]!.aiChecks!.slice(0, 2).map(x => x.label)).toEqual(old(2).map(x => x.label));
    });
    it('does not ask again once questions have been answered', async () => {
      draftReply = four(); s.ctx.set(E, { signs: { chest_pain: false } } as never);
      await go(await app({ embedder: e, aiChecks: true })); expect(askedDrafts).toHaveLength(0);
    });
  });

  describe('the anchored fifth question', () => {
    const e: Embedder = { name: 'local', model: 'nomic-embed-text', embed: async texts => texts.map(t => [t.length % 7 + 1, t.charCodeAt(0) % 5 + 1, (t.charCodeAt(t.length - 1) % 3) + 1]) };
    const firstInPool = (user: string) => { const line = user.split('Approved questions (ID | what it checks | plain wording):\n')[1]!.split('\n')[0]!; const [id, label, question] = line.split(' | '); return { id: id!, label: label!, question: question! }; };
    const reuse = (extra: Record<string, unknown> = {}) => (user: string) => { const p = firstInPool(user); return JSON.stringify({ id: p.id, question: p.question, ...extra }); };

    it('is switched off unless it is turned on: no model call, no fifth question, and only four questions', async () => {
      anchoredReply = reuse(); const b = await go(await app({ embedder: e }));
      expect(askedAnchored).toHaveLength(0); expect(b.anchored).toBeNull(); expect(codes(b).filter(c => c.startsWith('sign.'))).toHaveLength(4);
    });
    it('adds exactly one, as the fifth question, with the model wording and the approved rule behind it', async () => {
      anchoredReply = reuse(); const b = await go(await app({ anchored: true, embedder: e }));
      expect(askedAnchored).toHaveLength(1); expect(b.anchored).toMatchObject({ ruleId: expect.any(String), tier: expect.any(Number) });
      const code = `sign.${b.anchored.sign}`; const list = codes(b);
      expect(list.filter(c => c === code)).toHaveLength(1);
      expect(s.assessCalls[0]!.input.relevantSigns![4]).toBe(b.anchored.sign); expect(s.assessCalls[0]!.input.anchoredSign).toBe(b.anchored.sign);
      expect((b.followUps as { fieldCode: string; question: string; wording: string }[]).find(f => f.fieldCode === code)).toMatchObject({ question: b.anchored.question, wording: 'ai' });
      expect(s.assessCalls[0]!.anchored).toMatchObject({ sign: b.anchored.sign, ruleId: b.anchored.ruleId, question: b.anchored.question });
    });
    it('is never a question that was already picked', async () => {
      anchoredReply = reuse(); const b = await go(await app({ anchored: true, embedder: e }));
      expect(new Set(codes(b)).size).toBe(codes(b).length);
      const others = codes(b).filter(x => x !== `sign.${b.anchored.sign}`);
      expect(others).not.toContain(`sign.${b.anchored.sign}`);
    });
    it('does not let the model set a level: a tier in its reply is ignored, and a Yes takes the approved rule tier', async () => {
      anchoredReply = reuse({ tier: 1 }); const a = await app({ anchored: true, embedder: e }); const b = await go(a);
      await call(a, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { [b.anchored.sign]: true } });
      const c = await go(a); expect(c.tier).toBe(Math.min(b.anchored.tier, b.tier));
    });
    it('keeps the same question on later assessments and never asks the model for another', async () => {
      anchoredReply = reuse(); const first = await go(await app({ anchored: true, embedder: e })); askedAnchored.length = 0;
      const note = { anchored: { sign: first.anchored.sign, ruleId: first.anchored.ruleId, question: first.anchored.question } };
      const again = await go(await app({ anchored: true, embedder: e, priorNote: note }));
      expect(askedAnchored).toHaveLength(0); expect(again.anchored?.sign).toBe(first.anchored.sign); expect(s.assessCalls.at(-1)!.anchored?.sign).toBe(first.anchored.sign);
    });
    it('does not ask for another once the first was answered, and still carries it on', async () => {
      anchoredReply = reuse(); const first = await go(await app({ anchored: true, embedder: e })); askedAnchored.length = 0;
      const a = await app({ anchored: true, embedder: e, priorNote: { anchored: { sign: first.anchored.sign, ruleId: first.anchored.ruleId, question: first.anchored.question } } });
      await call(a, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { [first.anchored.sign]: false } });
      const again = await go(a);
      expect(askedAnchored).toHaveLength(0); expect(again.anchored).toBeNull(); expect(s.assessCalls.at(-1)!.anchored?.sign).toBe(first.anchored.sign);
    });
    it.each([
      ['a reply that is not JSON', () => 'sorry, I cannot'],
      ['an id that is not in the list', () => JSON.stringify({ id: 'NOPE-1', question: 'Is the patient in pain?' })],
      ['wording that names a condition', (u: string) => JSON.stringify({ id: firstInPool(u).id, question: 'Could the patient have pneumonia?' })],
    ])('adds nothing when the model gives %s, and the four questions remain', async (_n, fn) => {
      anchoredReply = fn as (u: string) => string; const b = await go(await app({ anchored: true, embedder: e }));
      expect(b.anchored).toBeNull(); expect(codes(b).filter(c => c.startsWith('sign.')).length).toBeGreaterThanOrEqual(4);
    });
    it('adds nothing without consent, without a model, with the matching model down, or when the model is too slow', async () => {
      anchoredReply = reuse();
      withConsent = false; expect((await go(await app({ anchored: true, embedder: e }))).anchored).toBeNull(); expect(askedAnchored).toHaveLength(0);
      withConsent = true; expect((await go(await app({ anchored: true, embedder: e, ai: false }))).anchored).toBeNull();
      const down: Embedder = { name: 'local', model: 'down', embed: async () => { throw new Error('refused'); } };
      expect((await go(await app({ anchored: true, embedder: down }))).anchored).toBeNull();
      expect((await go(await app({ anchored: true, embedder: e, hang: true, waitMs: 60 }))).anchored).toBeNull();
    });
    it('records the outside call and the outcome in the audit', async () => {
      anchoredReply = reuse(); const b = await go(await app({ anchored: true, embedder: e }));
      expect(s.audits.find(x => x.entityType === 'triage_assessment')?.details).toMatchObject({ anchored: b.anchored.ruleId, anchoredStatus: 'ok' });
    });
  });
  it('with the embedding model it picks the questions by matching, and says so', async () => {
    const e: Embedder = { name: 'local', model: 'fake', embed: async (texts) => texts.map(t => [t.length % 7 + 1, t.charCodeAt(0) % 5 + 1, 1]) };
    const b = await go(await app({ embedder: e }));
    expect(b.questionsFrom).toBe('embedding'); expect(s.assessCalls[0]!.questionsFrom).toBe('embedding');
  });
  it('when the embedding model is down it falls back to topic matching and still asks questions', async () => {
    const e: Embedder = { name: 'local', model: 'down', embed: async () => { throw new Error('connection refused'); } };
    const b = await go(await app({ embedder: e }));
    expect(b.questionsFrom).not.toBe('embedding'); expect(codes(b).some(x => x.startsWith('sign.'))).toBe(true);
  });
  it('with the mock provider it also uses topics', async () => { expect((await go(await app({ ai: false }))).questionsFrom).toBe('topics'); });
  it('with no way to load the rules it asks everything, as before', async () => {
    const b = await go(await app({ rules: false })); expect(b.questionsFrom).toBe('all'); expect(codes(b)).toContain('sign.mental_health_crisis' as never);
  });
  it('a sign answered yes that was not on the list still sets the priority', async () => {
    const a = await app(); await call(a, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { overdose_poisoning_or_self_harm: true } });
    const b = await go(a); expect(b.tier).toBe(1);
  });
  it('a slow AI is not waited for: the assessment comes back from the rules alone, and says the AI was unavailable', async () => {
    const a = await app({ hang: true, waitMs: 60 }); const t0 = Date.now();
    const b = await go(a);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(b.aiOpinion.status).toBe('unavailable'); expect(b.questionsFrom).toBe('topics'); expect(b.tier).toBeGreaterThanOrEqual(1);
    expect(codes(b)).toContain('sign.unconscious_or_convulsing_now'); expect(codes(b).some(x => x.startsWith('sign.'))).toBe(true);
  });
  it('a fast AI inside the wait still takes part', async () => {
    const b = await go(await app({ waitMs: 5000 })); expect(b.aiOpinion.status).toBe('ok'); expect(b.questionsFrom).toBe('ai');
  });
  it('a wait of zero means wait for the AI however long it takes', async () => {
    const b = await go(await app({ waitMs: 0 })); expect(b.aiOpinion.status).toBe('ok');
  });
  it('the questions still open are kept when the next assessment has no AI answer, and answered ones are not asked again', async () => {
    reply = JSON.stringify({ tier: 4, reason: 'Routine.', ask: ['sudden_severe_abdominal_or_back_pain', 'upper_belly_pain_through_to_back', 'painful_hard_lump_in_groin'] });
    const a = await app(); const first = await go(a);
    const open1 = codes(first).filter(x => x.startsWith('sign.'));
    expect(open1).toEqual(expect.arrayContaining(['sign.upper_belly_pain_through_to_back', 'sign.painful_hard_lump_in_groin']));
    const answered = 'sudden_severe_abdominal_or_back_pain';
    await call(a, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { [answered]: false } });
    withConsent = false;
    const second = (await call(a, 'POST', `/encounters/${E}/assess`)).json(); const open2 = codes(second).filter(x => x.startsWith('sign.'));
    expect(second.questionsFrom).toBe('topics');
    for (const x of open1) if (x !== `sign.${answered}`) expect(open2, x).toContain(x);
    expect(open2).not.toContain(`sign.${answered}`);
    const stillOpen = s.infos.filter(i => i.status === 'open').map(i => i.fieldCode);
    expect(stillOpen).toEqual(expect.arrayContaining(['sign.upper_belly_pain_through_to_back', 'sign.painful_hard_lump_in_groin']));
  });
  it('pressing assess again without answering does not swap the list', async () => {
    const a = await app(); const first = await go(a); withConsent = false;
    const again = (await call(a, 'POST', `/encounters/${E}/assess`)).json();
    const set = (b: { followUps: { fieldCode: string }[] }) => codes(b).filter(x => x.startsWith('sign.')).sort();
    expect(set(again)).toEqual(set(first));
  });
  it('once every question shown is answered the list closes: no new questions come back, round after round', async () => {
    const a = await app(); const seven = codes(await go(a)).filter(x => x.startsWith('sign.')).map(x => x.slice(5)); expect(seven.length).toBeGreaterThanOrEqual(QUESTION_TARGET);
    await call(a, 'PUT', `/encounters/${E}/triage-inputs`, { signs: Object.fromEntries(seven.map(x => [x, false])) });
    for (let i = 0; i < 3; i++) { const b = (await call(a, 'POST', `/encounters/${E}/assess`)).json(); expect(codes(b).filter(x => x.startsWith('sign.')), `round ${i}`).toEqual([]); }
  });
  it('a yes on a question still sets the priority when the list is closed', async () => {
    const a = await app(); await go(a);
    await call(a, 'PUT', `/encounters/${E}/triage-inputs`, { signs: { unconscious_or_convulsing_now: true, severe_respiratory_distress: false, sudden_severe_abdominal_or_back_pain: false, pain_right_lower_belly: false, belly_hard_and_very_tender: false, upper_belly_pain_through_to_back: false, painful_hard_lump_in_groin: false } });
    expect((await call(a, 'POST', `/encounters/${E}/assess`)).json().tier).toBe(1);
  });
  it('the list is capped, and the audit says where the questions came from', async () => {
    const b = await go(await app({ rules: true })); expect(b.followUps.length).toBeLessThanOrEqual(15);
    expect(s.audits.find(x => x.entityType === 'triage_assessment')!.details).toMatchObject({ questionsFrom: 'ai' });
  });
});

describe('a new assessment supersedes old questions', () => {
  it('open questions that no longer fit are dismissed; ones still asked stay open; answered ones are untouched', async () => {
    s.facts = { birth_date: '1990-01-01', age_years_reported: null, sex: 'male', pregnancyOngoing: false };
    s.encounters.set(E, encRow({ chief_complaint_original: 'stomach pain' }));
    s.infos.push({ fieldCode: 'sign.weapon_injury', status: 'open' }, { fieldCode: 'sign.severe_respiratory_distress', status: 'open' }, { fieldCode: 'sign.mental_health_crisis', status: 'answered', answer: 'no' });
    const PROPA = { ...RULESET_EXPANDED, status: 'approved' as const };
    const app = await make({ loadRuleSet: async () => PROPA, assess: async args => { const decision = triage(args.input, PROPA); return { assessmentId: 'a1', version: 1, decision, queueUrgency: decision.urgencyCode, downgradeSuggested: false, ruleSet: PROPA }; } });
    await call(app, 'POST', `/encounters/${E}/vitals`, { kind: 'temperature_c', value: 36.8 });
    await call(app, 'POST', `/encounters/${E}/assess`);
    const by = Object.fromEntries(s.infos.filter(i => i.fieldCode.startsWith('sign.')).map(i => [i.fieldCode, i.status]));
    expect(by['sign.weapon_injury']).toBe('dismissed'); expect(by['sign.severe_respiratory_distress']).toBe('open'); expect(by['sign.mental_health_crisis']).toBe('answered');
  });
  it('with no rule list available nothing is dismissed', async () => {
    s.infos.push({ fieldCode: 'sign.weapon_injury', status: 'open' });
    await call(await make(), 'POST', `/encounters/${E}/assess`); expect(s.infos.find(i => i.fieldCode === 'sign.weapon_injury')!.status).toBe('open');
  });
});
