import type { Bundle, Encounter, Observation, Patient } from 'fhir/r4';
import { BP_DIASTOLIC, BP_PANEL, BP_SYSTOLIC, SYS, VITALS, type VitalKind } from '../codes.js';
import { normaliseAbhaAddress, normaliseAbhaNumber } from './convert.js';

export interface ImportedVital { kind: VitalKind; value: number; measuredAt: string | null }
export interface ImportedVisit { sourceId: string; date: string | null; complaint: string | null; vitals: ImportedVital[] }
export interface ImportedPatient {
  sourceId: string; fullName: string; sex: 'male' | 'female' | 'other' | 'unknown'; birthDate: string | null; ageYears: number | null; phone: string | null;
  abhaNumber: string | null; abhaAddress: string | null; language: string | null; district: string | null; state: string | null; pincode: string | null; visits: ImportedVisit[];
}
export interface ImportNote { resource: string; id: string; reason: string }
export interface ImportPreview {
  patients: ImportedPatient[]; notCarriedOver: ImportNote[]; unsupportedResources: Record<string, number>;
  counts: { patients: number; visits: number; vitals: number };
}

const MAX_ENTRIES = 5000;
const ref = (r?: string) => r?.replace(/^urn:uuid:/, '').split('/').pop() ?? '';
const KIND_BY_LOINC = new Map<string, VitalKind>(Object.entries(VITALS).filter(([, v]) => v.system === SYS.loinc).map(([k, v]) => [v.code, k as VitalKind]));
KIND_BY_LOINC.set(BP_SYSTOLIC.code, 'bp_systolic_mmhg'); KIND_BY_LOINC.set(BP_DIASTOLIC.code, 'bp_diastolic_mmhg');

function valueOf(o: { valueQuantity?: { value?: number; code?: string; unit?: string } }, kind: VitalKind): number | null {
  const q = o.valueQuantity; if (!q || typeof q.value !== 'number' || !Number.isFinite(q.value)) return null;
  const unit = q.code ?? q.unit ?? '';
  if (kind === 'temperature_c') { if (unit === '[degF]' || /^°?F$/.test(unit)) return Math.round(((q.value - 32) * 5 / 9) * 100) / 100; return q.value; }
  if (kind === 'weight_kg' && /^(\[lb_av\]|lb|lbs)$/.test(unit)) return Math.round(q.value * 0.45359237 * 100) / 100;
  if (kind === 'height_cm' && /^(\[in_i\]|in)$/.test(unit)) return Math.round(q.value * 2.54 * 100) / 100;
  return q.value;
}

export function previewBundle(bundle: Bundle): ImportPreview {
  const notes: ImportNote[] = []; const unsupported: Record<string, number> = {};
  const patients = new Map<string, ImportedPatient>(); const visits = new Map<string, { patientId: string; visit: ImportedVisit }>();
  const entries = (bundle.entry ?? []).slice(0, MAX_ENTRIES);
  if ((bundle.entry?.length ?? 0) > MAX_ENTRIES) notes.push({ resource: 'Bundle', id: '', reason: `Only the first ${MAX_ENTRIES} entries were read.` });

  for (const e of entries) {
    const r = e.resource; if (!r) continue;
    if (r.resourceType !== 'Patient') continue;
    const p = r as Patient; const id = p.id ?? ref(e.fullUrl);
    const name = p.name?.[0]?.text ?? [p.name?.[0]?.given?.join(' '), p.name?.[0]?.family].filter(Boolean).join(' ');
    if (!id || !name || name.length < 2) { notes.push({ resource: 'Patient', id: id || '?', reason: 'No usable id or name.' }); continue; }
    const abhaNo = p.identifier?.find(i => i.system === SYS.abhaNumber)?.value; const abhaAddr = p.identifier?.find(i => i.system === SYS.abhaAddress)?.value;
    const phone = p.telecom?.find(t => t.system === 'phone')?.value;
    const age = p.extension?.find(x => x.url === `${SYS.local}/ext/age-years-reported`)?.valueInteger;
    const a = p.address?.[0];
    if ((p.name?.length ?? 0) > 1) notes.push({ resource: 'Patient', id, reason: 'Only the first name was kept.' });
    if ((p.address?.length ?? 0) > 1) notes.push({ resource: 'Patient', id, reason: 'Only the first address was kept.' });
    if (p.deceasedBoolean || p.deceasedDateTime) notes.push({ resource: 'Patient', id, reason: 'The deceased flag is not carried over.' });
    patients.set(id, {
      sourceId: id, fullName: name.trim(), sex: p.gender === 'male' || p.gender === 'female' || p.gender === 'other' ? p.gender : 'unknown',
      birthDate: p.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(p.birthDate) ? p.birthDate : null, ageYears: typeof age === 'number' ? age : null, phone: phone ?? null,
      abhaNumber: abhaNo ? normaliseAbhaNumber(abhaNo) : null, abhaAddress: abhaAddr ? normaliseAbhaAddress(abhaAddr) : null,
      language: p.communication?.[0]?.language?.coding?.[0]?.code ?? null, district: a?.district ?? null, state: a?.state ?? null, pincode: a?.postalCode ?? null, visits: [],
    });
  }

  for (const e of entries) {
    const r = e.resource; if (!r || r.resourceType !== 'Encounter') continue;
    const en = r as Encounter; const id = en.id ?? ref(e.fullUrl); const pid = ref(en.subject?.reference);
    if (!patients.has(pid)) { notes.push({ resource: 'Encounter', id, reason: 'Its patient is not in this file.' }); continue; }
    const visit: ImportedVisit = { sourceId: id, date: en.period?.start?.slice(0, 10) ?? null, complaint: en.reasonCode?.[0]?.text ?? null, vitals: [] };
    patients.get(pid)!.visits.push(visit); visits.set(id, { patientId: pid, visit });
    if (en.diagnosis?.length) notes.push({ resource: 'Encounter', id, reason: 'Diagnoses are not carried over.' });
  }

  for (const e of entries) {
    const r = e.resource; if (!r) continue;
    if (r.resourceType === 'Patient' || r.resourceType === 'Encounter') continue;
    if (r.resourceType !== 'Observation') { unsupported[r.resourceType] = (unsupported[r.resourceType] ?? 0) + 1; continue; }
    const o = r as Observation; const id = o.id ?? ref(e.fullUrl);
    const target = visits.get(ref(o.encounter?.reference));
    if (!target) { notes.push({ resource: 'Observation', id, reason: 'It is not linked to a visit in this file.' }); continue; }
    const at = o.effectiveDateTime ?? null;
    const code = o.code.coding?.[0]?.code ?? '';
    const add = (kind: VitalKind | undefined, v: number | null) => {
      if (!kind || v === null) { notes.push({ resource: 'Observation', id, reason: kind ? 'No usable number.' : `Measurement ${code || 'without a code'} is not one this app records.` }); return; }
      target.visit.vitals.push({ kind, value: v, measuredAt: at });
    };
    if (code === BP_PANEL.code) {
      for (const c of o.component ?? []) { const k = KIND_BY_LOINC.get(c.code.coding?.[0]?.code ?? ''); add(k, k ? valueOf(c, k) : null); }
      continue;
    }
    const kind = KIND_BY_LOINC.get(code) ?? (o.code.coding?.[0]?.code === 'muac' ? 'muac_cm' : undefined);
    add(kind, kind ? valueOf(o, kind) : null);
  }

  const list = [...patients.values()];
  return {
    patients: list, notCarriedOver: notes.slice(0, 500), unsupportedResources: unsupported,
    counts: { patients: list.length, visits: list.reduce((n, p) => n + p.visits.length, 0), vitals: list.reduce((n, p) => n + p.visits.reduce((m, v) => m + v.vitals.length, 0), 0) },
  };
}
