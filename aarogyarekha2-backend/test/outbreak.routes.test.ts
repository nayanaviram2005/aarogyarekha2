import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { AuditEvent, Deps, UserReader, UserWriter } from '../src/deps.js';
import type { OutbreakCase } from '../src/outbreak/detect.js';

const FA = '22222222-2222-4222-8222-222222222222';
let asked: { fac: string[]; since: string }[]; let rows: OutbreakCase[]; let audits: AuditEvent[]; let members: Record<string, { facilityId: string; facilityName: string; facilityType: string; role: string }[]>; let failLoad: boolean;

const make = async () => {
  const reader = (t: string): UserReader => ({
    getPatient: async () => null, getIdentifiers: async () => [], getEncounter: async () => null, getVitals: async () => [], listPatients: async () => [], getQueue: async () => [], getEncounterSummary: async () => null,
    getMe: async () => ({ displayName: null, memberships: members[t] ?? [] }), listFacilities: async () => [], getFacility: async () => null, getReferral: async () => null, listReferrals: async () => [], getConsents: async () => [], getNames: async () => ({}),
    listDocuments: async () => [], getDocument: async () => null, getExtraction: async () => null,
  });
  const deps: Deps = {
    verifyToken: async t => (t in members ? { userId: 'u-' + t, aal: 'aal2' } : null), userReader: reader, userWriter: () => ({}) as unknown as UserWriter,
    assess: async () => { throw new Error('unused'); }, review: async () => { throw new Error('unused'); }, sendReferral: async () => { throw new Error('unused'); },
    translator: { name: 'mock', model: 'mock', generate: async () => ({ text: '{}', provider: 'mock', model: 'mock' }) }, saveSymptomTranslations: async () => {}, logExternalRun: async () => {}, readText: async () => ({ engine: 'mock', engineVersion: null, text: '', confidence: 1, language: null }), finishUpload: async () => {}, failUpload: async () => {}, saveExtraction: async () => ({ extractionId: 'x' }),
    outbreakSource: () => ({ cases: async (fac, since) => { if (failLoad) throw new Error('db'); asked.push({ fac, since }); return rows; } }),
    audit: async e => { audits.push(e); },
  };
  return buildApp({ allowedOrigins: [], requireMfa: false }, deps);
};
const get = async (url: string, token: string | null) => (await make()).inject({ method: 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {} });

beforeEach(() => {
  asked = []; audits = []; failLoad = false;
  members = { doc: [{ facilityId: FA, facilityName: 'F', facilityType: 'phc', role: 'doctor' }], none: [] };
  const at = new Date(Date.now() - 3_600_000).toISOString();
  rows = [1, 2, 3, 4, 5].map(i => ({ id: 'e' + i, patientId: 'p' + i, at, text: 'loose motions', village: 'Kantapada', pincode: null, district: null, ageYears: 30, sex: 'female' }));
});

describe('GET /outbreak/signals', () => {
  it('needs a sign-in', async () => { expect((await get('/outbreak/signals', null)).statusCode).toBe(401); });
  it('reads the caller\'s facilities over twice the window and returns the alerts', async () => {
    const r = await get('/outbreak/signals?days=7', 'doc');
    expect(r.statusCode).toBe(200);
    expect(asked[0]!.fac).toEqual([FA]);
    expect(Date.now() - Date.parse(asked[0]!.since)).toBeGreaterThan(13.9 * 86_400_000);
    expect(r.json().alerts[0]).toMatchObject({ syndrome: 'diarrhoeal', area: 'Kantapada', level: 'possible_outbreak', cases: 5 });
    expect(audits.map(a => a.entityType)).toContain('outbreak_signals');
  });
  it('carries no names or ids of patients', async () => {
    const body = JSON.stringify((await get('/outbreak/signals', 'doc')).json());
    expect(body).not.toMatch(/p1|patientId|full_name/);
  });
  it('rejects a window outside 3 to 30 days', async () => { expect((await get('/outbreak/signals?days=1', 'doc')).statusCode).toBe(400); expect((await get('/outbreak/signals?days=99', 'doc')).statusCode).toBe(400); });
  it('refuses a user with no facility', async () => { expect((await get('/outbreak/signals', 'none')).statusCode).toBe(403); });
  it('says so when the cases cannot be loaded', async () => { failLoad = true; expect((await get('/outbreak/signals', 'doc')).statusCode).toBe(502); });
});

describe('POST /outbreak/test', () => {
  it('runs the fifty sample cases without touching the records and passes every check', async () => {
    const r = await (await make()).inject({ method: 'POST', url: '/outbreak/test', headers: { authorization: 'Bearer doc' } });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.cases).toHaveLength(50); expect(asked).toEqual([]);
    expect(j.passed).toBe(true); expect(j.checks.every((k: { ok: boolean }) => k.ok)).toBe(true); expect(j.extra).toEqual([]);
    expect(j.result.alerts.map((a: { level: string }) => a.level)).toEqual(['possible_outbreak', 'cluster', 'cluster', 'cluster', 'watch', 'watch']);
  });
  it('needs a sign-in', async () => { expect((await (await make()).inject({ method: 'POST', url: '/outbreak/test' })).statusCode).toBe(401); });
});
