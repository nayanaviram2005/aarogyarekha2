import { indexStructureDefinitionBundle, validateResource } from '@medplum/core';
import { readJson } from '@medplum/definitions';
import type { Bundle } from 'fhir/r4';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildReferralBundle, PRIORITY_FOR_URGENCY, unresolvedReferences } from '../src/fhir/referral.js';
import { ID, sample } from './helpers/referralInput.js';
import { checkNonDiagnostic } from '../src/guard/nonDiagnostic.js';

const types = (b: Bundle) => (b.entry ?? []).map(e => e.resource!.resourceType);
const find = <T,>(b: Bundle, t: string) => (b.entry ?? []).map(e => e.resource).filter(r => r?.resourceType === t) as T[];
const notes = (b: Bundle) => (find<{ note?: { text: string }[] }>(b, 'ServiceRequest')[0]!.note ?? []).map(n => n.text);

beforeAll(() => {
  indexStructureDefinitionBundle(readJson('fhir/r4/profiles-types.json'));
  indexStructureDefinitionBundle(readJson('fhir/r4/profiles-resources.json'));
});

describe('structure (independent R4 validator: required fields, types, dates, invariants)', () => {
  it('the whole bundle validates', () => { expect(() => validateResource(buildReferralBundle(sample()) as never)).not.toThrow(); });
  it('a preview (not final) bundle validates too', () => { expect(() => validateResource(buildReferralBundle(sample({ final: false })) as never)).not.toThrow(); });
  it('validates with no assessment, no vitals, no symptoms and no signs', () => {
    expect(() => validateResource(buildReferralBundle(sample({ assessment: null, vitals: [], symptoms: [], signs: {} })) as never)).not.toThrow();
  });
  it('validates when the reviewer changed the priority', () => { expect(() => validateResource(buildReferralBundle(sample({ effectiveUrgency: 'green' })) as never)).not.toThrow(); });
  it('is a plain collection that starts with the patient, with no identifier or timestamp, and a urn:uuid full URL on every entry as FHIR R4 requires', () => {
    const b = buildReferralBundle(sample());
    expect(b.type).toBe('collection'); expect(b.entry![0]!.resource!.resourceType).toBe('Patient');
    expect(b.identifier).toBeUndefined(); expect(b.timestamp).toBeUndefined(); expect((b.entry ?? []).every(e => /^urn:uuid:[0-9a-f-]{36}$/.test(e.fullUrl ?? ''))).toBe(true);
    expect(new Set((b.entry ?? []).map(e => e.fullUrl)).size).toBe((b.entry ?? []).length);
  });
  it('the validator is actually capable of rejecting a broken bundle (so passing means something)', () => {
    const b = buildReferralBundle(sample());
    delete (b.entry![1]!.resource as { status?: string }).status;
    expect(() => validateResource(b as never)).toThrow();
  });
  it('every coded value we emit is from the allowed set (the validator does not check these bindings)', () => {
    const b = buildReferralBundle(sample());
    const sr = find<{ status: string; intent: string; priority: string }>(b, 'ServiceRequest')[0]!;
    expect(['draft', 'active', 'on-hold', 'revoked', 'completed', 'entered-in-error', 'unknown']).toContain(sr.status);
    expect(['proposal', 'plan', 'directive', 'order', 'original-order', 'reflex-order', 'filler-order', 'instance-order', 'option']).toContain(sr.intent);
    expect(['routine', 'urgent', 'asap', 'stat']).toContain(sr.priority);
    expect(['male', 'female', 'other', 'unknown']).toContain(find<{ gender: string }>(b, 'Patient')[0]!.gender);
  });
});

describe('only the patient’s health goes in', () => {
  it('has just the patient, the request and the measurements', () => {
    expect(new Set(types(buildReferralBundle(sample())))).toEqual(new Set(['Patient', 'ServiceRequest', 'Observation']));
  });
  it('has no facilities, staff, consent records, provenance, encounter, rule-set details or vendor URLs', () => {
    const json = JSON.stringify(buildReferralBundle(sample()));
    for (const s of ['Organization', 'Practitioner', 'Consent', 'Provenance', 'Composition', 'Encounter', 'extension', 'meta', 'identifier', 'communication', 'managingOrganization', 'attester', 'custodian', 'author', 'requester', 'performer',
      'aarogyarekha', 'WHO-PREG-BP', 'ruleSet', 'engine', 'Nurse', 'Mehta']) expect(json, s).not.toContain(s);
  });
  it('the only web addresses in it are the code systems the codes belong to: LOINC for the tests, UCUM for the units and SNOMED CT for the symptoms', () => {
    const urls = [...new Set(JSON.stringify(buildReferralBundle(sample())).match(/https?:\/\/[^"]+/g) ?? [])];
    expect([...urls].sort()).toEqual(['http://loinc.org', 'http://snomed.info/sct', 'http://terminology.hl7.org/CodeSystem/observation-category', 'http://unitsofmeasure.org']);
  });
  it('does not include the phone number, street address, village, district, state or pincode', () => {
    const json = JSON.stringify(buildReferralBundle(sample()));
    for (const secret of ['+919999900000', '12 Secret Lane', '752001', 'Odisha', 'Khordha', 'AR-0001']) expect(json).not.toContain(secret);
  });
  it('is short: well under 4 KB for a typical referral, with no repeated narrative', () => {
    const json = JSON.stringify(buildReferralBundle(sample()));
    expect(json.length).toBeLessThan(4000);
    expect(json).not.toContain('xhtml'); expect(json).not.toContain('<div');
  });
  it('carries each reading once, with the LOINC code and the unit as a UCUM code', () => {
    const obs = find<{ id: string; code: { coding?: { system: string; code: string }[]; text?: string }; valueQuantity?: { value: number; unit: string; system?: string; code?: string } }>(buildReferralBundle(sample()), 'Observation');
    const temp = obs.find(o => o.code.coding?.[0]?.code === '8310-5')!; expect(temp.valueQuantity).toEqual({ value: 37.2, unit: '°C', system: 'http://unitsofmeasure.org', code: 'Cel' });
    expect(new Set(obs.map(o => o.id)).size).toBe(obs.length);
  });
  it('a measurement with no standard code is carried as plain text, not a made-up code system', () => {
    const obs = find<{ code: { coding?: unknown; text?: string }; valueQuantity?: { value: number; unit: string } }>(buildReferralBundle(sample()), 'Observation');
    const muac = obs.find(o => o.code.text === 'Mid-upper-arm circumference')!; expect(muac.code.coding).toBeUndefined(); expect(muac.valueQuantity).toEqual({ value: 21, unit: 'cm', system: 'http://unitsofmeasure.org', code: 'cm' });
  });
  it('blood pressure is one reading with both numbers, even when the two were typed a few seconds apart', () => {
    const bp = find<{ code: { coding: { code: string }[] }; component: { valueQuantity: { value: number } }[] }>(buildReferralBundle(sample()), 'Observation').filter(o => o.code.coding?.[0]?.code === '85354-9');
    expect(bp).toHaveLength(1); expect(bp[0]!.component.map(c => c.valueQuantity.value)).toEqual([165, 104]);
  });
  it('age comes as a single age reading when there is no birth date, and as the birth date when there is', () => {
    const ages = (b: Bundle) => find<{ code: { coding?: { code: string }[] }; valueQuantity: { value: number; unit: string } }>(b, 'Observation').filter(o => o.code.coding?.[0]?.code === '30525-0');
    expect(ages(buildReferralBundle(sample()))[0]!.valueQuantity).toEqual({ value: 27, unit: 'years' });
    const b = buildReferralBundle(sample({ patient: { ...sample().patient, birth_date: '1999-03-02' } }));
    expect(ages(b)).toHaveLength(0); expect(find<{ birthDate: string }>(b, 'Patient')[0]!.birthDate).toBe('1999-03-02');
  });
  it('the patient has the name, sex and nothing else about them', () => {
    expect(find<Record<string, unknown>>(buildReferralBundle(sample()), 'Patient')[0]).toEqual({ resourceType: 'Patient', id: ID(2), name: [{ text: 'Test Patient' }], gender: 'female' });
  });
});

describe('references', () => {
  it('every reference resolves to an entry in the bundle, so the receiver needs nothing else', () => {
    expect(unresolvedReferences(buildReferralBundle(sample()))).toEqual([]);
  });
  it('the check catches a dangling reference', () => {
    const b = buildReferralBundle(sample());
    (b.entry![1]!.resource as unknown as { subject: { reference: string } }).subject.reference = 'Patient/not-in-bundle';
    expect([...new Set(unresolvedReferences(b))]).toEqual(['Patient/not-in-bundle']);
  });
});

describe('what the health notes say', () => {
  it('lists the complaint with its translation, the symptoms, the danger-sign checks, the priority with the reason, and what is still missing', () => {
    expect(notes(buildReferralBundle(sample()))).toEqual([
      'Reported complaint: सिरदर्द और पैरों में सूजन (in English: Headache and swollen feet)',
      'Symptoms reported: Headache, for 2 days, severity 5 of 10',
      'Danger-sign checks: convulsions in pregnancy: no',
      'Review priority (rule-based): Very urgent (tier 2 of 4). Reason: Blood pressure in the severe range for pregnancy (as recorded)',
      'Not yet collected: Not yet assessed: Heavy vaginal bleeding',
    ]);
  });
  it('leaves out anything that was not recorded, instead of printing “none”', () => {
    const b = buildReferralBundle(sample({ symptoms: [], signs: {}, assessment: null, encounter: { ...sample().encounter, chief_complaint_original: null, chief_complaint_translated: null } }));
    expect(find<{ note?: unknown }>(b, 'ServiceRequest')[0]!.note).toBeUndefined();
  });
  it('says so when a reviewer changed the priority, and shows the level that applies', () => {
    expect(notes(buildReferralBundle(sample({ effectiveUrgency: 'red' }))).join(' ')).toMatch(/Immediate \(tier 1 of 4\)\. Reason: .*\. A reviewer changed this priority/);
  });
  it('the reason for referral is carried as written, in the ServiceRequest', () => {
    expect(find<{ reasonCode: { text: string }[] }>(buildReferralBundle(sample()), 'ServiceRequest')[0]!.reasonCode[0]!.text).toBe('Needs assessment by an obstetrician at a higher facility.');
  });
  it('typed text is carried as plain text, never as markup', () => {
    const b = buildReferralBundle(sample({ reasonText: '<script>alert(1)</script> & "quoted"' }));
    expect(JSON.stringify(b)).not.toContain('xhtml'); expect(() => validateResource(b as never)).not.toThrow();
  });
});

describe('non-diagnostic by construction', () => {
  it('contains no Condition, DiagnosticReport, CarePlan or medication resource', () => {
    const t = types(buildReferralBundle(sample()));
    for (const banned of ['Condition', 'DiagnosticReport', 'CarePlan', 'MedicationRequest', 'MedicationStatement', 'RiskAssessment']) expect(t).not.toContain(banned);
  });
  it('all system-written notes pass the non-diagnostic guard', () => {
    for (const n of notes(buildReferralBundle(sample()))) if (!n.startsWith('Reported complaint')) expect(checkNonDiagnostic(n).allowed, n).toBe(true);
  });
});

describe('request and status', () => {
  it('maps each review priority to a FHIR request priority', () => {
    expect(PRIORITY_FOR_URGENCY).toEqual({ red: 'stat', orange: 'asap', yellow: 'urgent', green: 'routine' });
  });
  it('a sent bundle has an active request, and a preview has a draft', () => {
    expect(find<{ status: string }>(buildReferralBundle(sample()), 'ServiceRequest')[0]!.status).toBe('active');
    expect(find<{ status: string }>(buildReferralBundle(sample({ final: false })), 'ServiceRequest')[0]!.status).toBe('draft');
  });
  it('is deterministic for the same input', () => {
    expect(JSON.stringify(buildReferralBundle(sample()))).toBe(JSON.stringify(buildReferralBundle(sample())));
  });
});

describe('confirmed lab results', () => {
  const L = (over: object = {}) => ({ id: 'lab-1', field_name: 'haemoglobin', value_text: null, value_num: 9.1, unit: 'g/dL', reference_range_text: '12 - 16', printed_flag: 'low', verified_by: 'u1', verified_at: '2026-11-12T09:00:00.000Z', ...over });
  const withLabs = (labs: object[]) => buildReferralBundle(sample({ labs: labs as never }));
  type Obs = { id: string; status: string; code: { coding?: { system: string; code: string }[]; text?: string }; valueQuantity?: Record<string, unknown>; referenceRange?: { text: string }[]; interpretation?: { text: string }[] };
  const labObs = (b: Bundle) => find<Obs>(b, 'Observation').filter(o => o.id.startsWith('lab'));

  it('are carried with the LOINC code, a UCUM unit, the printed range and the printed flag as text', () => {
    const [o] = labObs(withLabs([L()]));
    expect(o!.status).toBe('final');
    expect(o!.code.coding).toEqual([{ system: 'http://loinc.org', code: '718-7', display: 'Hemoglobin [Mass/volume] in Blood' }]);
    expect(o!.valueQuantity).toEqual({ value: 9.1, unit: 'g/dL', system: 'http://unitsofmeasure.org', code: 'g/dL' });
    expect(o!.referenceRange).toEqual([{ text: '12 - 16' }]);
    expect(o!.interpretation).toEqual([{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', code: 'L' }], text: 'Low, as printed on the report' }]);
  });
  it('leave out any result that a person has not confirmed', () => {
    const labs = labObs(withLabs([L(), L({ id: 'lab-2', verified_by: null, verified_at: null })]));
    expect(labs.map(o => o.id)).toEqual(['lab-1']);
  });
  it('carry a result with a unit that has no matching code as plain text, never as a wrong code', () => {
    const [o] = labObs(withLabs([L({ field_name: 'glucose_fasting', value_num: 5.4, unit: 'mmol/L', reference_range_text: null, printed_flag: null })]));
    expect(o!.code.coding).toBeUndefined(); expect(o!.valueQuantity).toEqual({ value: 5.4, unit: 'mmol/L' });
  });
  it('convert a count into the unit the code expects', () => {
    const [o] = labObs(withLabs([L({ field_name: 'wbc_count', value_num: 7500, unit: '/cumm', reference_range_text: null, printed_flag: null })]));
    expect(o!.code.coding![0]!.code).toBe('6690-2'); expect(o!.valueQuantity).toEqual({ value: 7.5, unit: '10*3/uL', system: 'http://unitsofmeasure.org', code: '10*3/uL' });
  });
  it('keep the bundle valid, self-contained and free of other web addresses', () => {
    const b = withLabs([L(), L({ id: 'lab-3', field_name: 'platelet_count', value_num: 2.5, unit: 'lakhs/cumm', reference_range_text: '1.5 - 4.5', printed_flag: 'normal' })]);
    expect(() => validateResource(b as never)).not.toThrow();
    expect(unresolvedReferences(b)).toEqual([]);
    const urls = [...new Set(JSON.stringify(b).match(/https?:\/\/[^"]+/g) ?? [])];
    expect([...urls].sort()).toEqual(['http://loinc.org', 'http://snomed.info/sct', 'http://terminology.hl7.org/CodeSystem/observation-category', 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', 'http://unitsofmeasure.org']);
  });
  it('are absent when there are none, so a referral without reports is unchanged', () => {
    expect(labObs(buildReferralBundle(sample()))).toEqual([]);
    expect(labObs(withLabs([]))).toEqual([]);
  });
});

describe('coded symptoms', () => {
  type Reason = { text?: string; coding?: { system: string; code: string; display: string }[] };
  const reasons = (b: Bundle) => find<{ reasonCode: Reason[] }>(b, 'ServiceRequest')[0]!.reasonCode;
  const codes = (b: Bundle) => reasons(b).slice(1).map(r => r.coding![0]!.code);
  const sym = (id: number, text: string, translated: string | null = null) => ({ id: ID(id), text_original: text, text_translated: translated, duration_value: 2, duration_unit: 'days', severity: 5 });
  const plain = { ...sample().encounter, chief_complaint_original: 'Unwell', chief_complaint_translated: null };
  const withSymptoms = (symptoms: ReturnType<typeof sym>[]) => buildReferralBundle(sample({ encounter: plain, symptoms }));
  const withComplaint = (complaint: string) => buildReferralBundle(sample({ encounter: { ...plain, chief_complaint_translated: complaint }, symptoms: [] }));

  it('add a SNOMED CT concept for each recognised symptom, after the written reason', () => {
    const r = reasons(withSymptoms([sym(30, 'Headache'), sym(31, 'Vomiting')]));
    expect(r[0]!.text).toBeDefined(); expect(r[0]!.coding).toBeUndefined();
    expect(r.slice(1)).toEqual([{ coding: [{ system: 'http://snomed.info/sct', version: '20250201', code: '25064002', display: 'Headache' }] }, { coding: [{ system: 'http://snomed.info/sct', version: '20250201', code: '422400008', display: 'Vomiting' }] }]);
  });
  it('code once when the same symptom is recorded twice, and read the English text when there is one', () => {
    expect(codes(withSymptoms([sym(30, 'Headache'), sym(31, 'headache'), sym(32, 'ଜ୍ୱର', 'Fever')]))).toEqual(['25064002', '386661006']);
  });
  it('leave a symptom with no certain concept as written text only', () => {
    expect(reasons(withSymptoms([sym(30, 'Chest heaviness'), sym(31, 'No fever'), sym(32, 'fever and cough')]))).toHaveLength(1);
  });
  it('also code the complaint sentence, one concept for each symptom it names, and not a denied one', () => {
    expect(codes(withComplaint('Fever and cough for three days, no vomiting'))).toEqual(['386661006', '49727002']);
    expect(codes(withComplaint('No fever but vomiting since morning'))).toEqual(['422400008']);
  });
  it('do not repeat a concept that is in both the complaint and the symptom list', () => {
    expect(codes(buildReferralBundle(sample({ encounter: { ...plain, chief_complaint_translated: 'Headache and cough' }, symptoms: [sym(30, 'Headache')] })))).toEqual(['25064002', '49727002']);
  });
  it('code the default sample complaint (headache and swollen feet) too', () => {
    expect(codes(buildReferralBundle(sample()))).toEqual(['25064002', '297142003']);
  });
  it('keep the bundle valid', () => {
    expect(() => validateResource(withSymptoms([sym(30, 'Headache'), sym(31, 'Cough')]) as never)).not.toThrow();
    expect(() => validateResource(buildReferralBundle(sample()) as never)).not.toThrow();
  });
});
