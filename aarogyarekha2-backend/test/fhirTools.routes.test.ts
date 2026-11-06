import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { AuditEvent, Deps } from '../src/deps.js';

const mem = (role: string) => [{ facilityId: '22222222-2222-4222-8222-222222222222', facilityName: 'F', facilityType: 'phc', role }];
const audits: AuditEvent[] = [];

const make = async () => {
  const deps = {
    verifyToken: async (t: string) => (t === 'admin' || t === 'nurse' ? { userId: 'u-' + t, aal: 'aal2' } : null),
    userReader: (t: string) => ({ getMe: async () => ({ displayName: null, memberships: mem(t === 'admin' ? 'facility_admin' : 'nurse') }) }),
    audit: async (e: AuditEvent) => { audits.push(e); },
  } as unknown as Deps;
  return buildApp({ allowedOrigins: [], requireMfa: false }, deps);
};
type App = Awaited<ReturnType<typeof make>>;
const post = (app: App, url: string, token: string | null, payload: object) => app.inject({ method: 'POST', url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

const mapping = { name: 'Test HMIS', patient: { id: { column: 'ID' }, fullName: { column: 'NAME' }, sex: { column: 'SEX' } }, encounter: { date: { column: 'DATE', format: 'dd/MM/yyyy' } }, vitals: { spo2_pct: { column: 'SPO2' } } };
const rows = [{ ID: 'A1', NAME: 'Meera Das', SEX: 'F', DATE: '02/10/2026', SPO2: '97', EXTRA: 'x' }];

describe('POST /fhir/convert', () => {
  it('turns rows into a bundle and a loss report for an administrator, and records it', async () => {
    const app = await make(); const r = await post(app, '/fhir/convert', 'admin', { mapping, rows });
    expect(r.statusCode).toBe(200); expect(r.headers['content-type']).toContain('application/fhir+json');
    const j = r.json();
    expect(j.bundle.resourceType).toBe('Bundle'); expect(j.report).toMatchObject({ patients: 1, encounters: 1, observations: 1, unmappedColumns: ['EXTRA'], validatedAgainstAbdm: false });
    expect(audits.find(a => a.entityType === 'fhir_convert')).toMatchObject({ action: 'create', outcome: 'success' });
  });
  it('is for administrators only, needs sign-in, and refuses a mapping with an unknown field or no rows', async () => {
    const app = await make();
    expect((await post(app, '/fhir/convert', 'nurse', { mapping, rows })).statusCode).toBe(403);
    expect((await post(app, '/fhir/convert', null, { mapping, rows })).statusCode).toBe(401);
    expect((await post(app, '/fhir/convert', 'admin', { mapping: { ...mapping, patient: { ...mapping.patient, shoe: { column: 'X' } } }, rows })).statusCode).toBe(400);
    expect((await post(app, '/fhir/convert', 'admin', { mapping, rows: [] })).statusCode).toBe(400);
  });
});

describe('POST /fhir/import-preview', () => {
  it('reads a bundle made by the converter back into patients, visits and measurements, and saves nothing', async () => {
    const app = await make();
    const { bundle } = (await post(app, '/fhir/convert', 'admin', { mapping, rows })).json();
    const r = await post(app, '/fhir/import-preview', 'admin', { bundle });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.written).toBe(false); expect(j.counts).toEqual({ patients: 1, visits: 1, vitals: 1 });
    expect(j.patients[0]).toMatchObject({ fullName: 'Meera Das', sex: 'female' }); expect(j.patients[0].visits[0].vitals[0]).toMatchObject({ kind: 'spo2_pct', value: 97 });
  });
  it('lists what it cannot carry over, including resource types the app does not hold', async () => {
    const app = await make();
    const bundle = { resourceType: 'Bundle', type: 'collection', entry: [
      { resource: { resourceType: 'Patient', id: 'p1', name: [{ text: 'Ravi Kumar' }], gender: 'male', deceasedBoolean: true } },
      { resource: { resourceType: 'Encounter', id: 'e1', subject: { reference: 'Patient/p1' }, period: { start: '2026-10-01T00:00:00Z' } } },
      { resource: { resourceType: 'Observation', id: 'o1', encounter: { reference: 'Encounter/e1' }, code: { coding: [{ code: '8310-5' }] }, valueQuantity: { value: 100.4, code: '[degF]' } } },
      { resource: { resourceType: 'Observation', id: 'o2', encounter: { reference: 'Encounter/e1' }, code: { coding: [{ code: '99999-9' }] }, valueQuantity: { value: 1 } } },
      { resource: { resourceType: 'Observation', id: 'o3', encounter: { reference: 'Encounter/missing' }, code: { coding: [{ code: '8310-5' }] }, valueQuantity: { value: 37 } } },
      { resource: { resourceType: 'MedicationRequest', id: 'm1' } },
    ] };
    const j = (await post(app, '/fhir/import-preview', 'admin', { bundle })).json();
    expect(j.patients[0].visits[0].vitals).toEqual([{ kind: 'temperature_c', value: 38, measuredAt: null }]);
    expect(j.unsupportedResources).toEqual({ MedicationRequest: 1 });
    const reasons = j.notCarriedOver.map((n: { reason: string }) => n.reason);
    expect(reasons).toEqual(expect.arrayContaining(['The deceased flag is not carried over.', 'Measurement 99999-9 is not one this app records.', 'It is not linked to a visit in this file.']));
  });
  it('refuses something that is not a bundle, and non administrators', async () => {
    const app = await make();
    expect((await post(app, '/fhir/import-preview', 'admin', { bundle: { resourceType: 'Patient' } })).statusCode).toBe(400);
    expect((await post(app, '/fhir/import-preview', 'nurse', { bundle: { resourceType: 'Bundle' } })).statusCode).toBe(403);
  });
});
