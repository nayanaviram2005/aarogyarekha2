import { describe, expect, it } from 'vitest';
import { buildMapping, choicesFromMapping, FIELD_LABEL, FIELDS, mappingProblems, safeFileName, suggestChoices } from './moveRecords';

describe('suggesting columns', () => {
  it('matches common column names exactly and loosely, and uses each column once', () => {
    const c = suggestChoices(['UHID', 'Patient Name', 'Gender', 'DOB', 'Mobile No', 'Visit Date', 'Chief Complaint', 'Temp', 'SpO2', 'BP Systolic', 'BP Diastolic', 'Notes']);
    expect(c['patient.id']?.column).toBe('UHID'); expect(c['patient.fullName']?.column).toBe('Patient Name'); expect(c['patient.sex']?.column).toBe('Gender');
    expect(c['patient.birthDate']?.column).toBe('DOB'); expect(c['patient.phone']?.column).toBe('Mobile No'); expect(c['encounter.date']?.column).toBe('Visit Date');
    expect(c['encounter.complaint']?.column).toBe('Chief Complaint'); expect(c['vitals.temperature_c']?.column).toBe('Temp'); expect(c['vitals.spo2_pct']?.column).toBe('SpO2');
    expect(c['vitals.bp_systolic_mmhg']?.column).toBe('BP Systolic'); expect(c['vitals.bp_diastolic_mmhg']?.column).toBe('BP Diastolic');
    const used = Object.values(c).map(x => x!.column); expect(new Set(used).size).toBe(used.length); expect(used).not.toContain('Notes');
  });
  it('suggests nothing for columns it cannot recognise', () => { expect(suggestChoices(['x1', 'x2'])).toEqual({}); });
});

describe('building the mapping the server expects', () => {
  it('puts each field in its group, adds date handling and unit conversion, and leaves unused fields out', () => {
    const m = buildMapping('  City hospital  ', {
      'patient.id': { column: 'UHID' }, 'patient.fullName': { column: 'NAME' }, 'patient.birthDate': { column: 'DOB', format: 'dd/MM/yyyy' },
      'encounter.date': { column: 'VISIT' }, 'vitals.temperature_c': { column: 'TEMP', unit: 'f' }, 'vitals.weight_kg': { column: 'WT', unit: 'kg' }, 'vitals.pulse_bpm': { column: '' },
    });
    expect(m).toEqual({
      name: 'City hospital',
      patient: { id: { column: 'UHID' }, fullName: { column: 'NAME' }, birthDate: { column: 'DOB', transform: 'date', format: 'dd/MM/yyyy' } },
      encounter: { date: { column: 'VISIT', transform: 'date' } },
      vitals: { temperature_c: { column: 'TEMP', transform: 'fahrenheit_to_c' }, weight_kg: { column: 'WT' } },
    });
  });
  it('leaves out the visit and measurement groups when nothing is chosen for them, and names an unnamed mapping', () => {
    const m = buildMapping('', { 'patient.id': { column: 'A' }, 'patient.fullName': { column: 'B' } }); expect(m.encounter).toBeUndefined(); expect(m.vitals).toBeUndefined(); expect(m.name).toBe('My hospital system');
  });
  it('round-trips through a saved file', () => {
    const choices = { 'patient.id': { column: 'UHID' }, 'patient.fullName': { column: 'NAME' }, 'patient.birthDate': { column: 'DOB', format: 'dd-MM-yyyy' }, 'vitals.height_cm': { column: 'HT', unit: 'in' }, 'encounter.date': { column: 'D' } };
    expect(choicesFromMapping(buildMapping('X', choices))).toEqual({ name: 'X', choices });
  });
  it('refuses a saved file that is not a mapping, and ignores fields it does not know', () => {
    for (const bad of [null, 5, 'x', {}, { name: 3, patient: {} }, { name: 'a' }]) expect(choicesFromMapping(bad)).toBeNull();
    expect(choicesFromMapping({ name: 'a', patient: { shoe: { column: 'S' }, id: { column: '' }, fullName: { column: 'N' } } })).toEqual({ name: 'a', choices: { 'patient.fullName': { column: 'N' } } });
  });
});

describe('checking the choices', () => {
  it('needs a patient number and a name, and a visit date when measurements are chosen', () => {
    expect(mappingProblems({}).length).toBe(2);
    expect(mappingProblems({ 'patient.id': { column: 'A' }, 'patient.fullName': { column: 'B' }, 'vitals.pulse_bpm': { column: 'P' } })).toEqual([expect.stringContaining('visit date')]);
    expect(mappingProblems({ 'patient.id': { column: 'A' }, 'patient.fullName': { column: 'B' } })).toEqual([]);
  });
  it('warns when one column is used for two different things', () => {
    expect(mappingProblems({ 'patient.id': { column: 'A' }, 'patient.fullName': { column: 'A' } })).toEqual([expect.stringContaining('is used for')]);
  });
  it('does not warn when the same column is both the patient number and the hospital record number', () => {
    expect(mappingProblems({ 'patient.id': { column: 'A' }, 'patient.fullName': { column: 'B' }, 'patient.facilityMrn': { column: 'A' } })).toEqual([]);
  });
});

describe('labels and names', () => {
  it('every field has a label and a unique id', () => {
    expect(new Set(FIELDS.map(f => `${f.group}.${f.key}`)).size).toBe(FIELDS.length); for (const f of FIELDS) expect(FIELD_LABEL[`${f.group}.${f.key}`]).toBe(f.label);
  });
  it('makes a safe file name', () => { expect(safeFileName('City Hospital / OPD (2026)!')).toBe('city-hospital-opd-2026'); expect(safeFileName('???')).toBe('records'); });
});
