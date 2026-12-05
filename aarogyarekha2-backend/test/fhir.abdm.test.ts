import { describe, expect, it } from 'vitest';
import type { Bundle } from 'fhir/r4';
import { buildApp } from '../src/app.js';
import type { AuditEvent, Deps, UserWriter } from '../src/deps.js';
import { convertRows } from '../src/fhir/mapper/convert.js';
import { parseCsv } from '../src/fhir/mapper/csv.js';
import { checkSelectOnly } from '../src/fhir/mapper/sqlGuard.js';
import { OP_CONSULT_TYPE, toOpConsultDocuments } from '../src/fhir/abdm/opConsult.js';
import { validateOpConsult } from '../src/fhir/abdm/validate.js';

const FAC = '22222222-2222-4222-8222-222222222222';
const mapping = {
  name: 'Test HMIS',
  patient: { id: { column: 'ID' }, fullName: { column: 'NAME' }, sex: { column: 'SEX' }, birthDate: { column: 'DOB', format: 'dd/MM/yyyy' as const }, abhaNumber: { column: 'ABHA' }, phone: { column: 'PHONE' } },
  encounter: { date: { column: 'DATE', format: 'dd/MM/yyyy' as const }, complaint: { column: 'COMPLAINT' } },
  vitals: { spo2_pct: { column: 'SPO2' }, bp_systolic_mmhg: { column: 'SYS' }, bp_diastolic_mmhg: { column: 'DIA' } },
};
const rows = [{ ID: 'A1', NAME: 'Meera Das', SEX: 'F', DOB: '04/05/1990', ABHA: '91-1234-5678-9012', PHONE: '9876543210', DATE: '02/10/2026', COMPLAINT: 'fever & cough', SPO2: '97', SYS: '120', DIA: '80' }];
const ctx = { organization: { name: 'Khordha PHC' }, author: { name: 'Dr A Rao', licenceNumber: 'OD-1234' }, now: new Date('2026-11-04T10:00:00Z') };
const make = (): Bundle => convertRows(mapping, rows, new Date('2026-11-04T10:00:00Z')).bundle;

describe('ABDM consultation documents', () => {
  it('builds one document per visit, led by a Composition of the consultation type, with everything it points to inside', () => {
    const set = toOpConsultDocuments(make(), ctx);
    expect(set.skipped).toEqual([]); expect(set.documents).toHaveLength(1);
    const d = set.documents[0]!;
    expect(d.type).toBe('document'); expect(d.entry![0]!.resource).toMatchObject({ resourceType: 'Composition', status: 'final', type: { coding: [{ code: OP_CONSULT_TYPE.code }] } });
    expect(d.entry!.map(e => e.resource!.resourceType).sort()).toEqual(['Composition', 'Condition', 'Condition', 'Encounter', 'Observation', 'Observation', 'Organization', 'Patient', 'Practitioner']);
    expect(JSON.stringify(d)).not.toMatch(/"reference":"(Patient|Encounter|Observation)\//);
    const r = validateOpConsult(d);
    expect(r.issues.filter(i => i.severity === 'error')).toEqual([]); expect(r.valid).toBe(true); expect(r.checked).toBe('structure only');
  });
  it('is the same every time for the same visit, so a resend does not create a second record', () => {
    expect(JSON.stringify(toOpConsultDocuments(make(), ctx))).toBe(JSON.stringify(toOpConsultDocuments(make(), ctx)));
  });
  it('keeps the complaint as safe text and puts the measurements in an examination section', () => {
    const c = toOpConsultDocuments(make(), ctx).documents[0]!.entry![0]!.resource as unknown as { section: { title: string; text?: { div: string }; entry: unknown[] }[] };
    expect(c.section.map(s => s.title)).toEqual(['Chief complaints', 'Physical examination']); expect(c.section[0]!.text!.div).toContain('fever &amp; cough'); expect(c.section[1]!.entry).toHaveLength(2);
  });
  it('does not file a laboratory result under physical examination', () => {
    const b = make();
    const first = b.entry!.map(e => e.resource!).find(r => r.resourceType === 'Observation') as unknown as { subject: object; encounter: object };
    b.entry!.push({ resource: { resourceType: 'Observation', id: 'lab-x', status: 'final', category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }], code: { coding: [{ system: 'http://loinc.org', code: '718-7' }] }, subject: first.subject, encounter: first.encounter, valueQuantity: { value: 9.1 } } as never });
    const d = toOpConsultDocuments(b, ctx).documents[0]!;
    const c = d.entry![0]!.resource as unknown as { section: { title: string; entry: unknown[] }[] };
    expect(c.section.find(x => x.title === 'Physical examination')!.entry).toHaveLength(2);
    expect(d.entry!.some(e => (e.resource as { id?: string }).id === 'lab-x' || JSON.stringify(e.resource).includes('718-7'))).toBe(false);
  });
  it('skips a visit whose patient is missing, and says so', () => {
    const b = make(); b.entry = b.entry!.filter(e => e.resource!.resourceType !== 'Patient');
    const set = toOpConsultDocuments(b, ctx); expect(set.documents).toEqual([]); expect(set.skipped).toHaveLength(1);
  });
  it('the validator catches a wrong type, a dangling reference, a bad ABHA number and a missing author', () => {
    const d = toOpConsultDocuments(make(), ctx).documents[0]!; const copy = JSON.parse(JSON.stringify(d)) as Bundle;
    const comp = copy.entry![0]!.resource as unknown as { type: { coding: { code: string }[] }; author: unknown[]; section: { entry: { reference: string }[] }[] };
    comp.type.coding[0]!.code = '1'; comp.author = []; comp.section[1]!.entry[0]!.reference = 'urn:uuid:nope';
    const pat = copy.entry!.find(e => e.resource!.resourceType === 'Patient')!.resource as unknown as { identifier: { system: string; value: string }[] };
    pat.identifier.find(i => i.system === 'https://healthid.ndhm.gov.in')!.value = '123';
    const msgs = validateOpConsult(copy).issues.filter(i => i.severity === 'error').map(i => i.where).join(' ');
    for (const w of ['Composition.type', 'Composition.author', 'Composition.section[1].entry[0]', 'Patient.identifier']) expect(msgs, w).toContain(w);
    expect(validateOpConsult(copy).valid).toBe(false);
  });
  it('the validator refuses a bundle that is not a document, or is empty, or does not start with a Composition', () => {
    expect(validateOpConsult({ resourceType: 'Bundle', type: 'collection' }).valid).toBe(false);
    const d = toOpConsultDocuments(make(), ctx).documents[0]!; const swapped = { ...d, entry: [...d.entry!.slice(1), d.entry![0]!] } as Bundle;
    expect(validateOpConsult(swapped).issues.map(i => i.where)).toContain('Bundle.entry[0]');
  });
  it('warns, rather than fails, when there is no ABHA number', () => {
    const b = convertRows({ ...mapping, patient: { ...mapping.patient, abhaNumber: undefined } }, rows).bundle;
    const r = validateOpConsult(toOpConsultDocuments(b, ctx).documents[0]!); expect(r.valid).toBe(true); expect(r.issues.some(i => i.severity === 'warning' && i.where === 'Patient.identifier')).toBe(true);
  });
});

describe('CSV source', () => {
  it('reads quoted values, doubled quotes, line breaks inside quotes, a BOM and Windows line ends', () => {
    const r = parseCsv('﻿ID,NAME,NOTE\r\n1,"Das, Meera","said ""hi""\nthen left"\r\n2,Ravi,\r\n');
    expect(r.headers).toEqual(['ID', 'NAME', 'NOTE']); expect(r.rows).toEqual([{ ID: '1', NAME: 'Das, Meera', NOTE: 'said "hi"\nthen left' }, { ID: '2', NAME: 'Ravi', NOTE: '' }]); expect(r.problems).toEqual([]);
  });
  it('finds semicolon, tab and pipe separated files', () => {
    for (const d of [';', '\t', '|']) expect(parseCsv(`A${d}B\n1${d}2`).rows).toEqual([{ A: '1', B: '2' }]);
  });
  it('reports ragged rows, repeated and blank headings and an unclosed quote, and skips blank lines', () => {
    const r = parseCsv('A,B,A,\n1,2,3,4\n\n5,6\n');
    expect(r.rows).toHaveLength(2); expect(r.rows[0]).toEqual({ A: '1', B: '2' });
    expect(r.problems.join(' ')).toMatch(/appears twice/); expect(r.problems.join(' ')).toMatch(/Column 4 has no heading/); expect(r.problems.join(' ')).toMatch(/Row 2 has 2 values/);
    expect(parseCsv('A,B\n"1,2').problems.join(' ')).toMatch(/never closed/);
    expect(parseCsv('').rows).toEqual([]);
  });
  it('feeds the converter', () => {
    const csv = 'ID,NAME,SEX,DOB,ABHA,PHONE,DATE,COMPLAINT,SPO2,SYS,DIA\nA1,Meera Das,F,04/05/1990,91-1234-5678-9012,9876543210,02/10/2026,cough,97,120,80';
    expect(convertRows(mapping, parseCsv(csv).rows).report).toMatchObject({ patients: 1, encounters: 1, observations: 2 });
  });
});

describe('SQL source guard', () => {
  it('lets a plain SELECT or WITH through, capped in size', () => {
    expect(checkSelectOnly('SELECT id, name FROM patients;')).toEqual({ ok: true, sql: 'SELECT * FROM (SELECT id, name FROM patients) AS source_rows LIMIT 5000' });
    expect(checkSelectOnly('with a as (select 1) select * from a').ok).toBe(true);
    expect(checkSelectOnly('select * from t limit 10')).toEqual({ ok: true, sql: 'select * from t limit 10' });
    expect(checkSelectOnly("select 'drop table x' as note from t").ok).toBe(true);
    expect(checkSelectOnly('select updated_at, "set" from t').ok).toBe(true);
  });
  it('refuses anything that writes, stacks statements, locks, reads files or sleeps', () => {
    for (const q of ['', 'delete from t', 'select 1; drop table t', 'update t set a=1', 'select * into x from t', 'select * from t for update', 'select pg_sleep(10)', 'select pg_read_file(\'/etc/passwd\')', 'copy t to \'/tmp/x\'', 'insert into t values (1)', 'select 1 /* x */; select 2', 'SeLeCt 1 FrOm t; DrOp table t', 'explain select 1', 'x'.repeat(9000)]) expect(checkSelectOnly(q).ok, q.slice(0, 40)).toBe(false);
    expect(checkSelectOnly('select 1 -- ; drop table t').ok).toBe(true);
  });
});

const audits: AuditEvent[] = [];
const app = async (written: unknown[], existing: unknown[] = []) => {
  const writer = { registerPatient: async (p: unknown) => { written.push(p); return { id: `00000000-0000-4000-8000-00000000000${written.length}`, publicRef: `R${written.length}` }; } } as unknown as UserWriter;
  const deps = {
    verifyToken: async (t: string) => (['admin', 'nurse', 'outsider'].includes(t) ? { userId: 'u-' + t, aal: 'aal2' } : null),
    userReader: (t: string) => ({
      getMe: async () => ({ displayName: null, memberships: t === 'outsider' ? [] : [{ facilityId: FAC, facilityName: 'F', facilityType: 'phc', role: t === 'admin' ? 'facility_admin' : 'nurse' }] }),
      listPatients: async () => existing,
    }),
    userWriter: () => writer, audit: async (e: AuditEvent) => { audits.push(e); },
  } as unknown as Deps;
  return buildApp({ allowedOrigins: [], requireMfa: false }, deps);
};
type A = Awaited<ReturnType<typeof app>>;
const post = (a: A, url: string, token: string, payload: object) => a.inject({ method: 'POST', url, payload, headers: { authorization: `Bearer ${token}` } });

describe('the new routes', () => {
  it('convert-csv returns a bundle, a report and what it found in the file; administrators only', async () => {
    const a = await app([]); const csv = 'ID,NAME,SEX,DOB,ABHA,PHONE,DATE,COMPLAINT,SPO2,SYS,DIA\nA1,Meera Das,F,04/05/1990,91-1234-5678-9012,9876543210,02/10/2026,cough,97,120,80';
    const r = await post(a, '/fhir/convert-csv', 'admin', { mapping, csv }); expect(r.statusCode).toBe(200);
    expect(r.json().report).toMatchObject({ patients: 1, observations: 2 }); expect(r.json().file).toMatchObject({ delimiter: ',', problems: [] });
    expect((await post(a, '/fhir/convert-csv', 'nurse', { mapping, csv })).statusCode).toBe(403);
    expect((await post(a, '/fhir/convert-csv', 'admin', { mapping, csv: '   ' })).statusCode).toBe(400);
  });
  it('abdm-documents returns documents with their checks, and never claims ABDM approval', async () => {
    const a = await app([]); const j = (await post(a, '/fhir/abdm-documents', 'admin', { bundle: make(), organizationName: 'Khordha PHC', authorName: 'Dr A Rao' })).json();
    expect(j.documents).toHaveLength(1); expect(j.validation[0]).toMatchObject({ valid: true, checked: 'structure only' }); expect(j.validatedAgainstAbdm).toBe(false);
    expect((await post(a, '/fhir/abdm-documents', 'nurse', { bundle: make(), organizationName: 'X Y', authorName: 'Dr A' })).statusCode).toBe(403);
    expect((await post(a, '/fhir/abdm-documents', 'admin', { bundle: make(), organizationName: '', authorName: 'Dr A' })).statusCode).toBe(400);
  });
  it('import adds new patients only, skips matches and bad rows, and leaves past visits out', async () => {
    const written: unknown[] = []; const existing = [{ id: 'x', public_ref: 'Z', full_name: 'Ravi Kumar', sex: 'male', birth_date: '1980-01-01', age_years_reported: null }];
    const a = await app(written, existing);
    const bundle = convertRows({ ...mapping, vitals: undefined }, [...rows, { ...rows[0]!, ID: 'A2', NAME: 'Ravi Kumar', SEX: 'M', DOB: '01/01/1980', ABHA: '' }, { ...rows[0]!, ID: 'A3', NAME: 'Bad<script>', DOB: '01/01/1991', ABHA: '' }, { ...rows[0]!, ID: 'A4', NAME: 'No Age', DOB: '', ABHA: '' }]).bundle;
    const r = await post(a, '/fhir/import', 'nurse', { bundle, facilityId: FAC }); expect(r.statusCode).toBe(201);
    const j = r.json(); expect(j.created).toHaveLength(1); expect(written[0]).toMatchObject({ facilityId: FAC, fullName: 'Meera Das', sex: 'female', birthDate: '1990-05-04', phone: '+919876543210' });
    expect(j.skipped.map((s: { reason: string }) => s.reason)).toEqual(expect.arrayContaining([expect.stringContaining('already registered'), expect.stringContaining('characters'), expect.stringContaining('No birth date or age')]));
    expect(j.visitsNotImported).toBeGreaterThan(0); expect(audits.find(x => x.entityType === 'fhir_import')).toMatchObject({ outcome: 'success' });
  });
  it('import is for clinical staff of that facility, and the same file twice adds nobody the second time', async () => {
    const a = await app([]); const bundle = make();
    expect((await post(a, '/fhir/import', 'admin', { bundle, facilityId: FAC })).statusCode).toBe(403);
    expect((await post(a, '/fhir/import', 'outsider', { bundle, facilityId: FAC })).statusCode).toBe(403);
    expect((await post(a, '/fhir/import', 'nurse', { bundle, facilityId: 'nope' })).statusCode).toBe(400);
    const written: unknown[] = []; const b = await app(written);
    expect((await post(b, '/fhir/import', 'nurse', { bundle: { ...bundle, entry: [...bundle.entry!, ...bundle.entry!] }, facilityId: FAC })).json().created).toHaveLength(1);
  });
});
