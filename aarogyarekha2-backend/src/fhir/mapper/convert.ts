import { createHash } from 'node:crypto';
import type { Bundle, BundleEntry } from 'fhir/r4';
import { toFhirEncounter, toFhirPatient, toFhirVitals, type EncounterRow, type IdentifierRow, type PatientRow, type VitalRow } from '../project.js';
import type { VitalKind } from '../codes.js';
import { SYS } from '../codes.js';
import { DATE_FORMATS, SEX_WORDS, type FieldSpec, type Mapping } from './mapping.js';

export type SourceRow = Record<string, string | number | null | undefined>;

export type LossReason = 'missing' | 'invalid' | 'unrecognised' | 'implausible' | 'default_used' | 'row_skipped';
export interface LossEntry { row: number; field: string; column: string; reason: LossReason; value?: string }
export interface ConversionReport {
  mapping: string; rowsRead: number; rowsConverted: number; rowsSkipped: number;
  patients: number; encounters: number; observations: number;
  unmappedColumns: string[]; losses: LossEntry[]; lossCounts: Record<string, number>;
  validatedAgainstAbdm: false;
}
export interface Conversion { bundle: Bundle; report: ConversionReport }

const RANGE: Record<string, [number, number]> = {
  temperature_c: [25, 45], spo2_pct: [50, 100], pulse_bpm: [20, 250], resp_rate_pm: [4, 80], bp_systolic_mmhg: [50, 300], bp_diastolic_mmhg: [20, 200],
  weight_kg: [0.3, 300], height_cm: [30, 250], blood_glucose_mgdl: [10, 1500], muac_cm: [3, 40],
};

const uuidFor = (...parts: string[]) => {
  const h = createHash('sha1').update(parts.join('\u0000')).digest();
  h[6] = (h[6]! & 0x0f) | 0x50; h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
};

const MAX_ROWS = 5000;

function parseDate(raw: string, format: string | undefined): string | null {
  const t = raw.trim();
  const tryFormat = (f: string): string | null => {
    const re = f.replace('yyyy', '(?<y>\\d{4})').replace('MM', '(?<m>\\d{1,2})').replace('dd', '(?<d>\\d{1,2})').replace(/[./]/g, c => `\\${c}`);
    const m = new RegExp(`^${re}(?:[T ].*)?$`).exec(t);
    if (!m?.groups) return null;
    const y = Number(m.groups.y), mo = Number(m.groups.m), d = Number(m.groups.d);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    if (y < 1900 || dt.getTime() > Date.now() + 86_400_000) return null;
    return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  return format ? tryFormat(format) : (DATE_FORMATS.map(tryFormat).find(Boolean) ?? null);
}

const phoneOf = (raw: string): string | null => {
  const d = raw.replace(/[^\d+]/g, '');
  const digits = d.replace(/^\+?91/, '').replace(/^0+/, '');
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
};

export function normaliseAbhaNumber(raw: string): string | null {
  const d = raw.replace(/\D/g, '');
  return d.length === 14 ? `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}-${d.slice(10)}` : null;
}

export function normaliseAbhaAddress(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{2,30}@(abdm|sbx)$/.test(t) ? t : null;
}

export function convertRows(mapping: Mapping, rows: SourceRow[], now: Date = new Date()): Conversion {
  const losses: LossEntry[] = [];
  const used = new Set<string>();
  const headers = new Set<string>();
  const entries: BundleEntry[] = [];
  let converted = 0, skipped = 0, patients = 0, encounters = 0, observations = 0;
  const seenPatients = new Set<string>();
  const seenEncounters = new Set<string>();
  const nowIso = now.toISOString();
  const input = rows.slice(0, MAX_ROWS);
  if (rows.length > MAX_ROWS) losses.push({ row: MAX_ROWS + 1, field: 'file', column: '', reason: 'row_skipped', value: `${rows.length - MAX_ROWS} rows after the first ${MAX_ROWS} were not read` });

  const specs: [string, string, FieldSpec][] = [];
  const collect = (group: string, record: Record<string, FieldSpec | undefined> | undefined) => { for (const [k, v] of Object.entries(record ?? {})) if (v) { specs.push([group, k, v]); used.add(v.column); } };
  collect('patient', mapping.patient); collect('encounter', mapping.encounter); collect('vitals', mapping.vitals);

  input.forEach((src, i) => {
    const rowNo = i + 1;
    Object.keys(src).forEach(h => headers.add(h));
    const lose = (field: string, column: string, reason: LossReason, value?: string) => losses.push({ row: rowNo, field, column, reason, ...(value !== undefined ? { value: value.slice(0, 80) } : {}) });
    const read = (group: string, key: string, spec: FieldSpec | undefined): string | number | null => {
      if (!spec) return null;
      const field = `${group}.${key}`;
      const raw = src[spec.column];
      let text = raw === null || raw === undefined ? '' : String(raw).trim();
      if (text === '') {
        if (spec.default !== undefined) { lose(field, spec.column, 'default_used', spec.default); text = spec.default; }
        else { lose(field, spec.column, 'missing'); return null; }
      }
      if (spec.map) {
        const hit = Object.entries(spec.map).find(([k]) => k.toLowerCase() === text.toLowerCase());
        if (!hit) { lose(field, spec.column, 'unrecognised', text); return null; }
        text = hit[1];
      }
      switch (spec.transform) {
        case 'upper': return text.toUpperCase();
        case 'lower': return text.toLowerCase();
        case 'phone': { const p = phoneOf(text); if (!p) lose(field, spec.column, 'invalid', text); return p; }
        case 'date': { const d = parseDate(text, spec.format); if (!d) lose(field, spec.column, 'invalid', text); return d; }
        case 'number': case 'fahrenheit_to_c': case 'lb_to_kg': case 'inch_to_cm': {
          const n = Number(text.replace(/,/g, ''));
          if (!Number.isFinite(n)) { lose(field, spec.column, 'invalid', text); return null; }
          const v = spec.transform === 'fahrenheit_to_c' ? (n - 32) * 5 / 9 : spec.transform === 'lb_to_kg' ? n * 0.45359237 : spec.transform === 'inch_to_cm' ? n * 2.54 : n;
          return Math.round(v * 100) / 100;
        }
        default: return text;
      }
    };

    const p = mapping.patient;
    const id = read('patient', 'id', p.id);
    const name = read('patient', 'fullName', p.fullName);
    if (id === null || name === null || String(name).length < 2) {
      lose('row', '', 'row_skipped', 'no id or name');
      skipped++; return;
    }
    converted++;
    const patientId = uuidFor(mapping.name, 'patient', String(id));

    let sex: PatientRow['sex'] = 'unknown';
    const sexSpec = p.sex;
    if (sexSpec) {
      const w = read('patient', 'sex', sexSpec);
      if (w !== null) { const hit = SEX_WORDS[String(w).toLowerCase()]; if (hit) sex = hit; else lose('patient.sex', sexSpec.column, 'unrecognised', String(w)); }
    }
    const birth = p.birthDate ? read('patient', 'birthDate', { ...p.birthDate, transform: 'date' }) : null;
    const ageRaw = !birth && p.ageYears ? read('patient', 'ageYears', { ...p.ageYears, transform: 'number' }) : null;
    const age = typeof ageRaw === 'number' && ageRaw >= 0 && ageRaw <= 120 ? Math.round(ageRaw) : null;
    if (typeof ageRaw === 'number' && age === null) lose('patient.ageYears', p.ageYears!.column, 'implausible', String(ageRaw));
    const phone = p.phone ? read('patient', 'phone', { ...p.phone, transform: 'phone' }) : null;
    const abhaRaw = p.abhaNumber ? read('patient', 'abhaNumber', p.abhaNumber) : null;
    const abha = abhaRaw !== null ? normaliseAbhaNumber(String(abhaRaw)) : null;
    if (abhaRaw !== null && !abha) lose('patient.abhaNumber', p.abhaNumber!.column, 'invalid', String(abhaRaw));
    const addrRaw = p.abhaAddress ? read('patient', 'abhaAddress', p.abhaAddress) : null;
    const abhaAddr = addrRaw !== null ? normaliseAbhaAddress(String(addrRaw)) : null;
    if (addrRaw !== null && !abhaAddr) lose('patient.abhaAddress', p.abhaAddress!.column, 'invalid', String(addrRaw));
    const mrn = p.facilityMrn ? read('patient', 'facilityMrn', p.facilityMrn) : null;
    const text = (k: 'addressLine' | 'village' | 'district' | 'state' | 'language') => { const v = p[k] ? read('patient', k, p[k]) : null; return v === null ? null : String(v); };
    const pin = p.pincode ? read('patient', 'pincode', p.pincode) : null;
    const pincode = pin !== null && /^\d{6}$/.test(String(pin)) ? String(pin) : null;
    if (pin !== null && !pincode) lose('patient.pincode', p.pincode!.column, 'invalid', String(pin));

    const patientRow: PatientRow = {
      id: patientId, public_ref: String(mrn ?? id), registered_facility_id: uuidFor(mapping.name, 'facility'), full_name: String(name).trim(),
      preferred_language: (text('language') ?? 'en').toLowerCase().slice(0, 8), sex, birth_date: typeof birth === 'string' ? birth : null,
      age_years_reported: age, phone: typeof phone === 'string' ? phone : null, address_line: text('addressLine'), village_town: text('village'),
      district: text('district'), state: text('state'), pincode, updated_at: nowIso,
    };
    const idents: IdentifierRow[] = [
      ...(abha ? [{ system: 'abha_number', value: abha }] : []),
      ...(abhaAddr ? [{ system: 'abha_address', value: abhaAddr }] : []),
      ...(mrn !== null ? [{ system: 'facility_mrn', value: String(mrn) }] : []),
    ];
    if (!seenPatients.has(patientId)) {
      seenPatients.add(patientId);
      const fp = toFhirPatient(patientRow, idents);
      fp.identifier = fp.identifier?.map(x => (x.system === SYS.abhaNumber ? { ...x, type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'MR', display: 'Medical record number' }] } } : x));
      entries.push({ fullUrl: `urn:uuid:${patientId}`, resource: fp });
      patients++;
    }

    const e = mapping.encounter;
    const dateRaw = e?.date ? read('encounter', 'date', { ...e.date, transform: 'date' }) : null;
    if (typeof dateRaw !== 'string') return;
    const visitKey = e?.id ? read('encounter', 'id', e.id) : null;
    const encounterId = uuidFor(mapping.name, 'encounter', String(id), visitKey !== null ? String(visitKey) : dateRaw);
    const complaint = e?.complaint ? read('encounter', 'complaint', e.complaint) : null;
    const at = `${dateRaw}T00:00:00Z`;
    const encRow: EncounterRow = {
      id: encounterId, patient_id: patientId, facility_id: patientRow.registered_facility_id, status: 'closed', scenario: 'imported', language: patientRow.preferred_language,
      chief_complaint_original: complaint !== null ? String(complaint) : null, chief_complaint_translated: null, submitted_at: at, closed_at: at, created_at: at, updated_at: nowIso,
    };
    if (!seenEncounters.has(encounterId)) {
      seenEncounters.add(encounterId);
      entries.push({ fullUrl: `urn:uuid:${encounterId}`, resource: toFhirEncounter(encRow) });
      encounters++;
    }

    const vitals: VitalRow[] = [];
    for (const [key, spec] of Object.entries(mapping.vitals ?? {})) {
      if (!spec) continue;
      const v = read('vitals', key, { ...spec, transform: spec.transform && spec.transform !== 'text' ? spec.transform : 'number' });
      if (typeof v !== 'number') continue;
      const [lo, hi] = RANGE[key]!;
      if (v < lo || v > hi) { lose(`vitals.${key}`, spec.column, 'implausible', String(v)); continue; }
      vitals.push({ id: uuidFor(mapping.name, 'vital', encounterId, key), encounter_id: encounterId, kind: key as VitalKind, value: v, unit: '', measured_at: at });
    }
    for (const o of toFhirVitals(patientId, vitals)) { entries.push({ fullUrl: `urn:uuid:${o.id}`, resource: o }); observations++; }
  });

  const lossCounts: Record<string, number> = {};
  for (const l of losses) lossCounts[l.reason] = (lossCounts[l.reason] ?? 0) + 1;
  return {
    bundle: { resourceType: 'Bundle', type: 'collection', timestamp: nowIso, entry: entries },
    report: {
      mapping: mapping.name, rowsRead: input.length, rowsConverted: converted, rowsSkipped: skipped, patients, encounters, observations,
      unmappedColumns: [...headers].filter(h => !used.has(h)).sort(), losses: losses.slice(0, 500), lossCounts, validatedAgainstAbdm: false,
    },
  };
}
