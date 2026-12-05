import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { AiError } from '../src/ai/provider.js';
import type { GoogleTranslator } from '../src/ai/googleTranslate.js';
import type { AuditEvent, ConsentBrief, Deps, UserReader, UserWriter } from '../src/deps.js';
import type { EncounterRow, PatientRow } from '../src/fhir/project.js';

const P = '11111111-1111-4111-8111-111111111111';
const F = '22222222-2222-4222-8222-222222222222';
const E = '33333333-3333-4333-8333-333333333333';
const patient = { id: P, public_ref: 'AR-0001', registered_facility_id: F, full_name: 'Anita Rao', phone: '+919876543210' } as unknown as PatientRow;
const enc = (): EncounterRow => ({ id: E, patient_id: P, facility_id: F, status: 'draft', scenario: 'opd_queue', language: 'hi', chief_complaint_original: null, chief_complaint_translated: null, submitted_at: null, closed_at: null, created_at: '2026-10-07T09:00:00Z', updated_at: '2026-10-07T09:00:00Z' });
const consent = (purpose: string): ConsentBrief => ({ id: 'c-' + purpose, purpose, granted_at: '2026-10-01T08:00:00Z', revoked_at: null, expires_at: null });

interface World { featureOn: boolean; consents: ConsentBrief[]; sent: string[][]; runs: { status: string; items: number; purpose?: string }[]; runFails: boolean; audits: AuditEvent[]; reply: (texts: string[]) => string[]; google: 'ok' | 'off' | 'none'; throwKind: AiError['kind'] | null }
let w: World;

const make = async () => {
  const reader = (t: string): UserReader => ({
    getPatient: async () => (t === 'clinician' ? patient : null), getIdentifiers: async () => [], getEncounter: async id => (t === 'clinician' && id === E ? enc() : null), getVitals: async () => [], listPatients: async () => [], getQueue: async () => [],
    getEncounterSummary: async () => null, getMe: async () => ({ displayName: null, memberships: [{ facilityId: F, facilityName: null, facilityType: null, role: 'nurse' }] }), listFacilities: async () => [], getFacility: async () => null, getReferral: async () => null, listReferrals: async () => [], getConsents: async () => w.consents, getNames: async () => ({}),
    listDocuments: async () => [], getDocument: async () => null, getExtraction: async () => null,
  });
  const google: GoogleTranslator = { name: 'google', model: 'translation-v2', supported: w.google === 'ok', translate: async ({ texts }) => { if (w.throwKind) throw new AiError(w.throwKind, 'x'); w.sent.push(texts); return w.reply(texts); } };
  const deps: Deps = {
    verifyToken: async t => (t === 'clinician' || t === 'outsider' ? { userId: 'u-' + t } : null), userReader: reader, userWriter: () => ({ hasActiveConsent: async () => true }) as unknown as UserWriter,
    assess: async () => { throw new Error('unused'); }, review: async () => { throw new Error('unused'); }, sendReferral: async () => { throw new Error('unused'); },
    translator: { name: 'mock', model: 'mock', generate: async () => ({ text: '{}', provider: 'mock', model: 'mock' }) },
    ...(w.google === 'none' ? {} : { googleTranslator: google }),
    features: { anchoredQuestion: w.featureOn },
    saveSymptomTranslations: async () => {}, logExternalRun: async a => { if (w.runFails) throw new Error('db down'); w.runs.push({ status: a.status, items: a.items, purpose: a.purpose }); },
    readText: async () => ({ engine: 'mock', engineVersion: null, text: '', confidence: 1, language: null }), finishUpload: async () => {}, failUpload: async () => {}, saveExtraction: async () => ({ extractionId: 'x' }),
    audit: async e => { w.audits.push(e); },
  };
  return buildApp({ allowedOrigins: [] }, deps);
};
type App = Awaited<ReturnType<typeof make>>;
const post = (a: App, body: unknown, token = 'clinician', id = E) => a.inject({ method: 'POST', url: `/encounters/${id}/translate-questions`, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, payload: JSON.stringify(body) });

beforeEach(() => { w = { featureOn: true, consents: [consent('care_triage')], sent: [], runs: [], runFails: false, audits: [], reply: texts => texts.map(() => 'क्या सीने में दर्द है?'), google: 'ok', throwKind: null }; });

describe('POST /encounters/:id/translate-questions', () => {
  it('is not available while the tailored fifth question is switched off', async () => {
    w.featureOn = false;
    const r = await post(await make(), { texts: ['x'], language: 'hi' });
    expect(r.statusCode).toBe(404); expect(w.sent).toHaveLength(0);
  });
  it('translates the questions and says it is a machine translation', async () => {
    const r = await post(await make(), { texts: ['Is there chest pain?'], language: 'hi' });
    expect(r.statusCode).toBe(200); expect(r.json()).toMatchObject({ translations: ['क्या सीने में दर्द है?'], provider: 'google', machineTranslation: true });
    expect(w.sent).toEqual([['Is there chest pain?']]);
  });
  it('records the outside call and an audit entry without the question text', async () => {
    await post(await make(), { texts: ['Is there chest pain?'], language: 'or' });
    expect(w.runs).toEqual([{ status: 'ok', items: 1, purpose: 'translation' }]);
    const a = w.audits.find(x => x.entityType === 'translation')!; expect(a).toMatchObject({ patientId: P, details: { questions: 1, language: 'or', provider: 'google' } });
    expect(JSON.stringify(w.audits)).not.toContain('chest pain');
  });
  it('never sends the patient name or phone', async () => {
    w.reply = texts => texts.map(x => `क्या ${x.match(/\[\[NAME_\d+\]\]/)?.[0] ?? ''} को दर्द है?`);
    const r = await post(await make(), { texts: ['Does Anita Rao have pain?'], language: 'hi' });
    expect(JSON.stringify(w.sent)).not.toContain('Anita'); expect(r.json().translations[0]).toContain('Anita Rao');
  });
  it('blocks the request without active consent for triage', async () => {
    w.consents = [];
    const r = await post(await make(), { texts: ['x'], language: 'hi' });
    expect(r.statusCode).toBe(403); expect(w.sent).toHaveLength(0);
  });
  it('needs sign-in and access to the encounter', async () => {
    expect((await post(await make(), { texts: ['x'], language: 'hi' }, 'nobody')).statusCode).toBe(401);
    expect((await post(await make(), { texts: ['x'], language: 'hi' }, 'outsider')).statusCode).toBeGreaterThanOrEqual(403);
    expect(w.sent).toHaveLength(0);
  });
  it('says it is not set up when there is no key, so the screen keeps the English', async () => {
    w.google = 'off'; expect((await post(await make(), { texts: ['x'], language: 'hi' })).statusCode).toBe(503);
    w.google = 'none'; expect((await post(await make(), { texts: ['x'], language: 'hi' })).statusCode).toBe(503);
  });
  it('rejects bad bodies before calling the service', async () => {
    const a = await make();
    for (const b of [{ texts: [], language: 'hi' }, { texts: ['x'], language: 'ta' }, { texts: Array(9).fill('x'), language: 'hi' }, { texts: ['x'.repeat(301)], language: 'hi' }, { texts: ['x'], language: 'hi', extra: 1 }, {}])
      expect((await post(a, b)).statusCode, JSON.stringify(b).slice(0, 40)).toBe(400);
    expect(w.sent).toHaveLength(0);
  });
  it('returns null for a translation that was dropped as unsafe, so the English stays', async () => {
    w.reply = () => ['The patient has pneumonia and should take antibiotics'];
    const r = await post(await make(), { texts: ['Is there a cough?'], language: 'hi' });
    expect(r.statusCode).toBe(200); expect(r.json().translations).toEqual([null]);
  });
  it('reports a service failure as retryable and logs the failed call', async () => {
    w.throwKind = 'network';
    const r = await post(await make(), { texts: ['x'], language: 'hi' });
    expect(r.statusCode).toBe(502); expect(w.runs).toEqual([{ status: 'error', items: 1, purpose: 'translation' }]);
  });
  it('drops the translation when the call cannot be recorded', async () => {
    w.runFails = true;
    expect((await post(await make(), { texts: ['x'], language: 'hi' })).statusCode).toBe(503);
  });
});
