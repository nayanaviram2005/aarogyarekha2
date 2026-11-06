import { describe, expect, it } from 'vitest';
import type { Observation, Patient } from 'fhir/r4';
import { convertRows, normaliseAbhaAddress, normaliseAbhaNumber, type SourceRow } from '../src/fhir/mapper/convert.js';
import { mappingSchema, type Mapping } from '../src/fhir/mapper/mapping.js';

const mapping: Mapping = mappingSchema.parse({
  name: 'Khordha HMIS export',
  patient: {
    id: { column: 'PATIENT_NO' }, fullName: { column: 'PAT_NAME', transform: 'text' }, sex: { column: 'GENDER' },
    birthDate: { column: 'DOB', format: 'dd/MM/yyyy' }, ageYears: { column: 'AGE' }, phone: { column: 'MOBILE' },
    abhaNumber: { column: 'ABHA_NO' }, abhaAddress: { column: 'ABHA_ADDR' }, district: { column: 'DISTRICT' }, pincode: { column: 'PIN' },
  },
  encounter: { id: { column: 'VISIT_ID' }, date: { column: 'VISIT_DT', format: 'dd/MM/yyyy' }, complaint: { column: 'COMPLAINT' } },
  vitals: { temperature_c: { column: 'TEMP_F', transform: 'fahrenheit_to_c' }, spo2_pct: { column: 'SPO2' }, bp_systolic_mmhg: { column: 'SBP' }, bp_diastolic_mmhg: { column: 'DBP' } },
});

const row = (over: SourceRow = {}): SourceRow => ({
  PATIENT_NO: 'P-1001', PAT_NAME: ' Meera Das ', GENDER: 'F', DOB: '14/03/1990', AGE: '35', MOBILE: '098765 43210', ABHA_NO: '91-1234-5678-9012', ABHA_ADDR: 'Meera.Das@abdm',
  DISTRICT: 'Khordha', PIN: '751001', VISIT_ID: 'V-9', VISIT_DT: '02/10/2026', COMPLAINT: 'bukhar', TEMP_F: '101.3', SPO2: '97', SBP: '128', DBP: '84', LEGACY_FLAG: 'x', ...over,
});

const entries = (rows: SourceRow[]) => convertRows(mapping, rows, new Date('2026-11-01T00:00:00Z'));

describe('mapping rules', () => {
  it('needs an id and a name, and a visit date when there are measurements', () => {
    expect(mappingSchema.safeParse({ name: 'x', patient: { fullName: { column: 'N' } } }).success).toBe(false);
    expect(mappingSchema.safeParse({ name: 'x', patient: { id: { column: 'I' } } }).success).toBe(false);
    expect(mappingSchema.safeParse({ name: 'x', patient: { id: { column: 'I' }, fullName: { column: 'N' } }, vitals: { spo2_pct: { column: 'S' } } }).success).toBe(false);
    expect(mappingSchema.safeParse({ name: 'x', patient: { id: { column: 'I' }, fullName: { column: 'N' }, shoeSize: { column: 'S' } } }).success).toBe(false);
  });
});

describe('converting rows to a bundle', () => {
  it('builds a patient, a visit and measurements, with an ABDM-style ABHA identifier', () => {
    const { bundle, report } = entries([row()]);
    const kinds = bundle.entry!.map(e => e.resource!.resourceType);
    expect(kinds.filter(k => k === 'Patient')).toHaveLength(1); expect(kinds.filter(k => k === 'Encounter')).toHaveLength(1); expect(kinds.filter(k => k === 'Observation')).toHaveLength(3);
    const p = bundle.entry!.find(e => e.resource!.resourceType === 'Patient')!.resource as Patient;
    expect(p.name?.[0]?.text).toBe('Meera Das'); expect(p.gender).toBe('female'); expect(p.birthDate).toBe('1990-03-14');
    expect(p.telecom?.[0]?.value).toBe('+919876543210'); expect(p.address?.[0]?.postalCode).toBe('751001');
    const abha = p.identifier!.find(i => i.value === '91-1234-5678-9012')!;
    expect(abha.system).toBe('https://healthid.ndhm.gov.in'); expect(abha.type?.coding?.[0]?.code).toBe('MR');
    expect(p.identifier!.some(i => i.value === 'meera.das@abdm')).toBe(true);
    expect(report).toMatchObject({ rowsRead: 1, rowsConverted: 1, rowsSkipped: 0, patients: 1, encounters: 1, observations: 3, validatedAgainstAbdm: false });
  });
  it('converts Fahrenheit to Celsius and pairs blood pressure into one panel', () => {
    const { bundle } = entries([row()]);
    const obs = bundle.entry!.map(e => e.resource).filter((r): r is Observation => r?.resourceType === 'Observation');
    const temp = obs.find(o => o.code.coding?.[0]?.code === '8310-5')!;
    expect(temp.valueQuantity?.value).toBe(38.5);
    const bp = obs.find(o => o.code.coding?.[0]?.code === '85354-9')!;
    expect(bp.component).toHaveLength(2);
  });
  it('gives the same ids every time so a re-run does not add people twice, and merges repeated patients', () => {
    const a = entries([row()]).bundle.entry!.map(e => e.fullUrl); const b = entries([row()]).bundle.entry!.map(e => e.fullUrl);
    expect(a).toEqual(b);
    const two = entries([row(), row({ VISIT_ID: 'V-10', VISIT_DT: '05/10/2026' })]);
    expect(two.report).toMatchObject({ patients: 1, encounters: 2 });
  });
  it('reports every value it could not carry across, and the columns it never read', () => {
    const { report, bundle } = entries([row({ GENDER: 'Hijra', MOBILE: '12345', ABHA_NO: '123', PIN: '75', SPO2: '140', TEMP_F: 'warm' })]);
    const by = (field: string) => report.losses.filter(l => l.field === field);
    expect(by('patient.sex')[0]).toMatchObject({ reason: 'unrecognised', value: 'Hijra' });
    expect(by('patient.phone')[0]?.reason).toBe('invalid'); expect(by('patient.abhaNumber')[0]?.reason).toBe('invalid'); expect(by('patient.pincode')[0]?.reason).toBe('invalid');
    expect(by('vitals.spo2_pct')[0]?.reason).toBe('implausible'); expect(by('vitals.temperature_c')[0]?.reason).toBe('invalid');
    expect(report.unmappedColumns).toEqual(['LEGACY_FLAG']);
    const p = bundle.entry!.find(e => e.resource!.resourceType === 'Patient')!.resource as Patient;
    expect(p.gender).toBe('unknown'); expect(p.telecom).toBeUndefined();
    expect(report.observations).toBe(1);
  });
  it('skips a row with no id or name, says so, and still converts the others', () => {
    const { report } = entries([row({ PATIENT_NO: '' }), row({ PAT_NAME: 'A' }), row({ PATIENT_NO: 'P-2' })]);
    expect(report).toMatchObject({ rowsRead: 3, rowsConverted: 1, rowsSkipped: 2 });
    expect(report.losses.filter(l => l.reason === 'row_skipped')).toHaveLength(2);
  });
  it('uses the age only when there is no date of birth, and refuses an impossible one', () => {
    const noDob = entries([row({ DOB: '', AGE: '35' })]).bundle.entry![0]!.resource as Patient;
    expect(noDob.birthDate).toBeUndefined(); expect(noDob.extension?.[0]?.valueInteger).toBe(35);
    const bad = entries([row({ DOB: '31/02/2020', AGE: '200' })]);
    expect(bad.report.losses.map(l => l.reason)).toEqual(expect.arrayContaining(['invalid', 'implausible']));
  });
  it('keeps a visit date from the future out and does not read more than 5000 rows', () => {
    const future = entries([row({ VISIT_DT: '01/01/2999' })]);
    expect(future.report.encounters).toBe(0); expect(future.report.losses.some(l => l.field === 'encounter.date' && l.reason === 'invalid')).toBe(true);
    const many = entries(Array.from({ length: 5003 }, (_, i) => row({ PATIENT_NO: `P-${i}`, VISIT_ID: `V-${i}` })));
    expect(many.report.rowsRead).toBe(5000); expect(many.report.losses.some(l => l.field === 'file')).toBe(true);
  });
  it('maps coded values with the table in the mapping, case blind, and reports a default', () => {
    const m = mappingSchema.parse({ ...mapping, patient: { ...mapping.patient, sex: { column: 'GENDER', map: { '1': 'M', '2': 'F' } }, language: { column: 'LANG', default: 'or' } } });
    const { bundle, report } = convertRows(m, [row({ GENDER: '2' })], new Date('2026-11-01T00:00:00Z'));
    expect((bundle.entry![0]!.resource as Patient).gender).toBe('female'); expect(report.losses.find(l => l.reason === 'default_used')).toMatchObject({ field: 'patient.language' });
  });
});

describe('ABHA formats', () => {
  it('formats a 14 digit number and accepts only name@abdm or name@sbx addresses', () => {
    expect(normaliseAbhaNumber('91123456789012')).toBe('91-1234-5678-9012'); expect(normaliseAbhaNumber('9112345678901')).toBeNull();
    expect(normaliseAbhaAddress('Meera.Das@abdm')).toBe('meera.das@abdm'); expect(normaliseAbhaAddress('meera@gmail.com')).toBeNull();
  });
});
