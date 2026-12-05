import { describe, expect, it } from 'vitest';
import { LAB_LOINC, NOT_CODED_ON_PURPOSE, mapLab, normaliseUnit } from '../src/fhir/labCodes.js';
import { toFhirLabs, type LabFieldRow } from '../src/fhir/labs.js';

const row = (over: Partial<LabFieldRow>): LabFieldRow => ({
  id: 'f1', field_name: 'haemoglobin', value_text: null, value_num: 9.1, unit: 'g/dL', reference_range_text: '12 - 16', printed_flag: 'low',
  verified_by: 'u1', verified_at: '2026-11-12T09:00:00.000Z', ...over,
});

describe('lab code table', () => {
  it('holds LOINC-shaped numeric codes, each used once, with a name and a unit', () => {
    const codes = Object.values(LAB_LOINC).map(c => c.code);
    for (const c of Object.values(LAB_LOINC)) { expect(c.code).toMatch(/^\d{1,5}-\d$/); expect(c.display.length).toBeGreaterThan(5); expect(c.units.length).toBeGreaterThan(0); }
    expect(new Set(codes).size).toBe(codes.length);
  });
  it('leaves out the names that cannot be coded safely, and says why', () => {
    for (const k of Object.keys(NOT_CODED_ON_PURPOSE)) { expect(LAB_LOINC[k]).toBeUndefined(); expect(mapLab(k, 100, 'mg/dL')).toBeNull(); }
  });
});

describe('units', () => {
  it('reads the many ways a report prints the same unit', () => {
    expect(normaliseUnit('x10^3/µL')).toBe('k3/ul');
    expect(normaliseUnit('10*3/uL')).toBe('k3/ul');
    expect(normaliseUnit('cells/cu.mm')).toBe('cells/cumm');
    expect(normaliseUnit('Lakhs/cumm')).toBe('lakhs/cumm');
    expect(normaliseUnit('mill/cumm')).toBe('mill/cumm');
  });
  it('converts counts exactly into the unit LOINC expects', () => {
    expect(mapLab('wbc_count', 7500, '/cumm')?.quantity).toEqual({ value: 7.5, unit: '10*3/uL', system: 'http://unitsofmeasure.org', code: '10*3/uL' });
    expect(mapLab('wbc_count', 7.5, '10^3/uL')?.value).toBe(7.5);
    expect(mapLab('platelet_count', 2.5, 'lakhs/cumm')?.value).toBe(250);
    expect(mapLab('platelet_count', 250000, 'cells/cumm')?.value).toBe(250);
    expect(mapLab('rbc_count', 4.6, 'mill/cumm')?.value).toBe(4.6);
    expect(mapLab('rbc_count', 4600000, '/cumm')?.value).toBe(4.6);
  });
  it('accepts the same unit written differently', () => {
    expect(mapLab('haemoglobin', 11.2, 'gm/dl')?.coding.code).toBe('718-7');
    expect(mapLab('haemoglobin', 11.2, 'g %')?.coding.code).toBe('718-7');
    expect(mapLab('sodium', 140, 'mEq/L')?.quantity.code).toBe('mmol/L');
    expect(mapLab('tsh', 2.1, 'µIU/mL')?.quantity.code).toBe('u[IU]/mL');
    expect(mapLab('alt_sgpt', 30, 'IU/L')?.quantity.code).toBe('U/L');
  });
  it('gives no code when the unit does not match, instead of a code that would be wrong', () => {
    expect(mapLab('glucose_fasting', 5.4, 'mmol/L')).toBeNull();
    expect(mapLab('hba1c', 48, 'mmol/mol')).toBeNull();
    expect(mapLab('creatinine', 88, 'umol/L')).toBeNull();
    expect(mapLab('haemoglobin', 11, null)).toBeNull();
    expect(mapLab('haemoglobin', null, 'g/dL')).toBeNull();
    expect(mapLab('not_a_test', 1, 'mg/dL')).toBeNull();
  });
});

describe('lab rows to FHIR', () => {
  it('sends only rows that a person confirmed', () => {
    const rows = [row({ id: 'a' }), row({ id: 'b', verified_by: null, verified_at: null })];
    expect(toFhirLabs('p1', 'e1', rows).map(o => o.id)).toEqual(['a']);
  });
  it('codes a confirmed haemoglobin with LOINC and UCUM, and keeps the printed range and flag as printed', () => {
    const [o] = toFhirLabs('p1', 'e1', [row({})]);
    expect(o!.status).toBe('final');
    expect(o!.code.coding![0]).toEqual({ system: 'http://loinc.org', code: '718-7', display: 'Hemoglobin [Mass/volume] in Blood' });
    expect(o!.valueQuantity).toEqual({ value: 9.1, unit: 'g/dL', system: 'http://unitsofmeasure.org', code: 'g/dL' });
    expect(o!.referenceRange).toEqual([{ text: '12 - 16' }]);
    expect(o!.interpretation![0]!.coding![0]!.code).toBe('L');
    expect(o!.interpretation![0]!.text).toMatch(/as printed/);
    expect(o!.category![0]!.coding![0]!.code).toBe('laboratory');
    expect(o!.subject).toEqual({ reference: 'Patient/p1' });
    expect(o!.encounter).toEqual({ reference: 'Encounter/e1' });
  });
  it('keeps an uncoded result as plain text with its own unit, never with a made-up code', () => {
    const [o] = toFhirLabs('p1', 'e1', [row({ field_name: 'ldl', value_num: 130, unit: 'mg/dL' })]);
    expect(o!.code.coding).toBeUndefined();
    expect(o!.code.text).toBe('ldl');
    expect(o!.valueQuantity).toEqual({ value: 130, unit: 'mg/dL' });
    const [g] = toFhirLabs('p1', 'e1', [row({ field_name: 'glucose_fasting', value_num: 5.4, unit: 'mmol/L' })]);
    expect(g!.code.coding).toBeUndefined();
    expect(g!.valueQuantity).toEqual({ value: 5.4, unit: 'mmol/L' });
  });
  it('keeps a text result, and drops a row with no value at all', () => {
    const [t] = toFhirLabs('p1', 'e1', [row({ field_name: 'urine_protein', value_num: null, value_text: 'Trace', unit: null, printed_flag: null })]);
    expect(t!.valueString).toBe('Trace');
    expect(toFhirLabs('p1', 'e1', [row({ value_num: null, value_text: null })])).toEqual([]);
  });
  it('says plainly that a person confirmed it and the system did not judge it', () => {
    const [o] = toFhirLabs('p1', 'e1', [row({})]);
    expect(o!.note![0]!.text).toMatch(/confirmed by a person/);
    expect(o!.note![0]!.text).toMatch(/did not judge/);
  });
});
