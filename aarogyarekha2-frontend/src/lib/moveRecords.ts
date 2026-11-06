export type FieldKind = 'text' | 'date' | 'number';
export interface FieldDef { group: 'patient' | 'encounter' | 'vitals'; key: string; label: string; kind: FieldKind; required?: boolean; synonyms: string[]; units?: { value: string; label: string; transform?: string }[] }

export const DATE_FORMATS = ['yyyy-MM-dd', 'dd/MM/yyyy', 'dd-MM-yyyy', 'MM/dd/yyyy', 'dd.MM.yyyy'] as const;

export const FIELDS: FieldDef[] = [
  { group: 'patient', key: 'id', label: 'Patient number in your system', kind: 'text', required: true, synonyms: ['patient id', 'patientid', 'pid', 'uhid', 'reg no', 'registration no', 'regno', 'mrn', 'id'] },
  { group: 'patient', key: 'fullName', label: 'Full name', kind: 'text', required: true, synonyms: ['full name', 'fullname', 'patient name', 'name'] },
  { group: 'patient', key: 'sex', label: 'Sex', kind: 'text', synonyms: ['sex', 'gender'] },
  { group: 'patient', key: 'birthDate', label: 'Date of birth', kind: 'date', synonyms: ['date of birth', 'dob', 'birth date', 'birthdate'] },
  { group: 'patient', key: 'ageYears', label: 'Age in years (if no birth date)', kind: 'number', synonyms: ['age', 'age years', 'age in years'] },
  { group: 'patient', key: 'phone', label: 'Mobile number', kind: 'text', synonyms: ['phone', 'mobile', 'mobile no', 'contact', 'contact no', 'phone number'] },
  { group: 'patient', key: 'abhaNumber', label: 'ABHA number', kind: 'text', synonyms: ['abha', 'abha number', 'abha no', 'health id', 'healthid'] },
  { group: 'patient', key: 'abhaAddress', label: 'ABHA address', kind: 'text', synonyms: ['abha address', 'health id address'] },
  { group: 'patient', key: 'facilityMrn', label: 'Hospital record number', kind: 'text', synonyms: ['mrn', 'hospital no', 'record no', 'case no', 'ip no', 'op no'] },
  { group: 'patient', key: 'addressLine', label: 'Address', kind: 'text', synonyms: ['address', 'address line', 'street'] },
  { group: 'patient', key: 'village', label: 'Village or town', kind: 'text', synonyms: ['village', 'town', 'city', 'locality'] },
  { group: 'patient', key: 'district', label: 'District', kind: 'text', synonyms: ['district'] },
  { group: 'patient', key: 'state', label: 'State', kind: 'text', synonyms: ['state'] },
  { group: 'patient', key: 'pincode', label: 'PIN code', kind: 'text', synonyms: ['pin', 'pincode', 'pin code', 'postal code', 'zip'] },
  { group: 'patient', key: 'language', label: 'Language', kind: 'text', synonyms: ['language', 'preferred language'] },
  { group: 'encounter', key: 'date', label: 'Visit date', kind: 'date', synonyms: ['visit date', 'date of visit', 'encounter date', 'consultation date', 'opd date', 'date'] },
  { group: 'encounter', key: 'id', label: 'Visit number', kind: 'text', synonyms: ['visit id', 'visit no', 'encounter id', 'opd no'] },
  { group: 'encounter', key: 'complaint', label: 'Complaint', kind: 'text', synonyms: ['complaint', 'chief complaint', 'presenting complaint', 'reason for visit', 'symptoms'] },
  { group: 'vitals', key: 'temperature_c', label: 'Temperature', kind: 'number', synonyms: ['temperature', 'temp'], units: [{ value: 'c', label: '°C' }, { value: 'f', label: '°F', transform: 'fahrenheit_to_c' }] },
  { group: 'vitals', key: 'spo2_pct', label: 'Oxygen level (SpO2, %)', kind: 'number', synonyms: ['spo2', 'oxygen saturation', 'oxygen', 'sat'] },
  { group: 'vitals', key: 'pulse_bpm', label: 'Pulse (per minute)', kind: 'number', synonyms: ['pulse', 'heart rate', 'hr'] },
  { group: 'vitals', key: 'resp_rate_pm', label: 'Breathing rate (per minute)', kind: 'number', synonyms: ['respiratory rate', 'resp rate', 'rr', 'breathing rate'] },
  { group: 'vitals', key: 'bp_systolic_mmhg', label: 'Blood pressure, upper number', kind: 'number', synonyms: ['systolic', 'sbp', 'bp systolic', 'bp sys'] },
  { group: 'vitals', key: 'bp_diastolic_mmhg', label: 'Blood pressure, lower number', kind: 'number', synonyms: ['diastolic', 'dbp', 'bp diastolic', 'bp dia'] },
  { group: 'vitals', key: 'weight_kg', label: 'Weight', kind: 'number', synonyms: ['weight', 'wt'], units: [{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'pounds', transform: 'lb_to_kg' }] },
  { group: 'vitals', key: 'height_cm', label: 'Height', kind: 'number', synonyms: ['height', 'ht'], units: [{ value: 'cm', label: 'cm' }, { value: 'in', label: 'inches', transform: 'inch_to_cm' }] },
  { group: 'vitals', key: 'blood_glucose_mgdl', label: 'Blood sugar (mg/dL)', kind: 'number', synonyms: ['blood glucose', 'glucose', 'blood sugar', 'rbs', 'fbs', 'sugar'] },
  { group: 'vitals', key: 'muac_cm', label: 'Mid-upper-arm circumference (cm)', kind: 'number', synonyms: ['muac', 'arm circumference'] },
];

export interface Choice { column: string; format?: string; unit?: string }
export type Choices = Record<string, Choice | undefined>;
export const fieldId = (f: FieldDef) => `${f.group}.${f.key}`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function suggestChoices(columns: string[]): Choices {
  const out: Choices = {}; const taken = new Set<string>();
  const by = new Map(columns.map(c => [norm(c), c]));
  for (const exact of [true, false]) {
    for (const f of FIELDS) {
      const id = fieldId(f); if (out[id]) continue;
      let hit: string | undefined;
      for (const s of f.synonyms) { const c = by.get(norm(s)); if (c && !taken.has(c)) { hit = c; break; } }
      if (!hit && !exact) hit = columns.find(c => !taken.has(c) && f.synonyms.some(s => s.length >= 5 && norm(c).includes(norm(s))));
      if (hit) { out[id] = { column: hit }; taken.add(hit); }
    }
  }
  return out;
}

export interface MappingBody { name: string; patient: Record<string, unknown>; encounter?: Record<string, unknown>; vitals?: Record<string, unknown> }

export function buildMapping(name: string, choices: Choices): MappingBody {
  const body: MappingBody = { name: name.trim() || 'My hospital system', patient: {} };
  for (const f of FIELDS) {
    const c = choices[fieldId(f)]; if (!c || !c.column) continue;
    const spec: Record<string, unknown> = { column: c.column };
    if (f.kind === 'date') { spec.transform = 'date'; if (c.format) spec.format = c.format; }
    if (f.units && c.unit) { const t = f.units.find(u => u.value === c.unit)?.transform; if (t) spec.transform = t; }
    if (f.group === 'patient') body.patient[f.key] = spec;
    else { const bucket = (body[f.group] ??= {}); bucket[f.key] = spec; }
  }
  return body;
}

export function mappingProblems(choices: Choices): string[] {
  const out: string[] = [];
  if (!choices['patient.id']?.column) out.push('Choose the column that holds each patient’s number, so the same person is not added twice.');
  if (!choices['patient.fullName']?.column) out.push('Choose the column that holds the patient’s name.');
  const anyVital = FIELDS.some(f => f.group === 'vitals' && choices[fieldId(f)]?.column);
  if (anyVital && !choices['encounter.date']?.column) out.push('Measurements need a visit date. Choose the visit date column.');
  const used = new Map<string, string[]>();
  for (const f of FIELDS) { const c = choices[fieldId(f)]?.column; if (c) used.set(c, [...(used.get(c) ?? []), f.label]); }
  for (const [col, labels] of used) if (labels.length > 1 && !(labels.length === 2 && labels.includes('Patient number in your system') && labels.includes('Hospital record number'))) out.push(`The column “${col}” is used for ${labels.join(' and ')}. Check that is what you want.`);
  return out;
}

export function choicesFromMapping(raw: unknown): { name: string; choices: Choices } | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.name !== 'string' || !m.patient || typeof m.patient !== 'object') return null;
  const choices: Choices = {};
  for (const f of FIELDS) {
    const group = m[f.group]; if (!group || typeof group !== 'object') continue;
    const spec = (group as Record<string, unknown>)[f.key]; if (!spec || typeof spec !== 'object') continue;
    const s = spec as Record<string, unknown>; if (typeof s.column !== 'string' || s.column === '') continue;
    const c: Choice = { column: s.column };
    if (typeof s.format === 'string') c.format = s.format;
    const unit = f.units?.find(u => u.transform && u.transform === s.transform); if (unit) c.unit = unit.value;
    choices[fieldId(f)] = c;
  }
  return { name: m.name.slice(0, 120), choices };
}

export const LOSS_TEXT: Record<string, string> = {
  missing: 'Empty in your data',
  invalid: 'Not in a form this app can read',
  unrecognised: 'A value this app does not know',
  implausible: 'A number outside what is possible',
  default_used: 'Empty, so the fixed value was used',
  row_skipped: 'Row not converted',
};

export const FIELD_LABEL: Record<string, string> = Object.fromEntries(FIELDS.map(f => [fieldId(f), f.label]).concat([['row', 'Whole row'], ['file', 'File']]));

export const DB_LABEL: Record<string, string> = { postgres: 'PostgreSQL', mysql: 'MySQL or MariaDB', sqlserver: 'Microsoft SQL Server' };
export const DB_PORT: Record<string, number> = { postgres: 5432, mysql: 3306, sqlserver: 1433 };

export function safeFileName(s: string): string {
  return (s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'records').slice(0, 40);
}
