import { z } from 'zod';

export const TRANSFORMS = ['text', 'upper', 'lower', 'number', 'date', 'phone', 'fahrenheit_to_c', 'lb_to_kg', 'inch_to_cm'] as const;
export const DATE_FORMATS = ['yyyy-MM-dd', 'dd/MM/yyyy', 'dd-MM-yyyy', 'MM/dd/yyyy', 'dd.MM.yyyy'] as const;

export const PATIENT_FIELDS = ['id', 'fullName', 'sex', 'birthDate', 'ageYears', 'phone', 'abhaNumber', 'abhaAddress', 'facilityMrn', 'addressLine', 'village', 'district', 'state', 'pincode', 'language'] as const;
export const ENCOUNTER_FIELDS = ['id', 'date', 'complaint'] as const;
export const VITAL_FIELDS = ['temperature_c', 'spo2_pct', 'pulse_bpm', 'resp_rate_pm', 'bp_systolic_mmhg', 'bp_diastolic_mmhg', 'weight_kg', 'height_cm', 'blood_glucose_mgdl', 'muac_cm'] as const;

export type PatientField = typeof PATIENT_FIELDS[number];
export type EncounterField = typeof ENCOUNTER_FIELDS[number];
export type VitalField = typeof VITAL_FIELDS[number];

const column = z.string().min(1).max(120);

const fieldSpec = z.object({
  column,
  transform: z.enum(TRANSFORMS).optional(),
  format: z.enum(DATE_FORMATS).optional(),
  map: z.record(z.string().max(80), z.string().max(80)).optional(),
  default: z.string().max(200).optional(),
}).strict();

export type FieldSpec = z.infer<typeof fieldSpec>;

const record = <K extends readonly [string, ...string[]]>(keys: K) => z.object(Object.fromEntries(keys.map(k => [k, fieldSpec.optional()])) as Record<K[number], z.ZodOptional<typeof fieldSpec>>).strict();

export const mappingSchema = z.object({
  name: z.string().min(1).max(120),
  patient: record(PATIENT_FIELDS),
  encounter: record(ENCOUNTER_FIELDS).optional(),
  vitals: record(VITAL_FIELDS).optional(),
}).strict().superRefine((m, ctx) => {
  if (!m.patient.id) ctx.addIssue({ code: 'custom', message: 'The patient needs an id column, so the same person is not added twice.', path: ['patient', 'id'] });
  if (!m.patient.fullName) ctx.addIssue({ code: 'custom', message: 'The patient needs a name column.', path: ['patient', 'fullName'] });
  if (m.vitals && Object.values(m.vitals).some(Boolean) && !m.encounter?.date) ctx.addIssue({ code: 'custom', message: 'Measurements need a visit date column.', path: ['encounter', 'date'] });
});

export type Mapping = z.infer<typeof mappingSchema>;

export const SEX_WORDS: Record<string, 'male' | 'female' | 'other'> = {
  m: 'male', male: 'male', man: 'male', boy: 'male', '1': 'male', purusha: 'male',
  f: 'female', female: 'female', woman: 'female', girl: 'female', '2': 'female', mahila: 'female',
  o: 'other', other: 'other', t: 'other', transgender: 'other', '3': 'other',
};
