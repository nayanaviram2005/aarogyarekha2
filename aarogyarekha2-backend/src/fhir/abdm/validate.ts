import type { Bundle, Composition, Observation, Patient } from 'fhir/r4';
import { OP_CONSULT_TYPE, PROFILE } from './opConsult.js';

export interface Issue { severity: 'error' | 'warning'; where: string; message: string }
export interface ValidationResult {
  valid: boolean; issues: Issue[]; checked: 'structure only';
  note: string;
}

const NOTE = 'These are structural checks written from the published ABDM document rules. They are not the official NRCeS profile validator. Run the bundle through that, or the ABDM sandbox, before relying on it.';
const ABHA_NUMBER = /^\d{2}-\d{4}-\d{4}-\d{4}$/;
const ABHA_ADDRESS = /^[a-z0-9][a-z0-9._-]{2,30}@(abdm|sbx)$/;

export function validateOpConsult(b: Bundle): ValidationResult {
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ severity: 'error', where, message });
  const warn = (where: string, message: string) => issues.push({ severity: 'warning', where, message });

  if (b.type !== 'document') err('Bundle.type', 'A consultation record must be a document bundle.');
  if (!b.identifier?.value) err('Bundle.identifier', 'A bundle identifier is needed.');
  if (!b.timestamp) err('Bundle.timestamp', 'A bundle timestamp is needed.');
  if (!b.meta?.profile?.includes(PROFILE.bundle)) warn('Bundle.meta.profile', 'The document bundle profile is not declared.');
  const entries = b.entry ?? [];
  if (entries.length === 0) { err('Bundle.entry', 'The bundle is empty.'); return finish(issues); }

  const byUrl = new Map(entries.map(e => [e.fullUrl ?? '', e.resource]));
  const first = entries[0]!.resource;
  if (first?.resourceType !== 'Composition') { err('Bundle.entry[0]', 'The first entry must be the Composition.'); return finish(issues); }
  if (new Set(entries.map(e => e.fullUrl)).size !== entries.length || entries.some(e => !e.fullUrl)) err('Bundle.entry.fullUrl', 'Every entry needs its own fullUrl.');

  const c = first as Composition;
  if (!c.meta?.profile?.includes(PROFILE.composition)) warn('Composition.meta.profile', 'The consultation record profile is not declared.');
  if (c.status !== 'final') warn('Composition.status', 'A shared record is normally final.');
  if (!c.type?.coding?.some(x => x.code === OP_CONSULT_TYPE.code)) err('Composition.type', `The type must be SNOMED ${OP_CONSULT_TYPE.code} (${OP_CONSULT_TYPE.display}).`);
  if (!c.title) err('Composition.title', 'A title is needed.');
  if (!c.date || Number.isNaN(Date.parse(c.date))) err('Composition.date', 'A valid date is needed.');
  if (!c.author?.length) err('Composition.author', 'An author is needed.');
  if (!c.subject?.reference) err('Composition.subject', 'The patient is needed.');

  const resolve = (ref: string | undefined, where: string, type?: string) => {
    if (!ref) return undefined;
    const r = byUrl.get(ref);
    if (!r) { err(where, `${ref} is not in the bundle.`); return undefined; }
    if (type && r.resourceType !== type) err(where, `Expected a ${type} but found a ${r.resourceType}.`);
    return r;
  };
  const patient = resolve(c.subject?.reference, 'Composition.subject', 'Patient') as Patient | undefined;
  c.author?.forEach((a, i) => resolve(a.reference, `Composition.author[${i}]`));
  resolve(c.custodian?.reference, 'Composition.custodian', 'Organization');
  resolve(c.encounter?.reference, 'Composition.encounter', 'Encounter');
  c.section?.forEach((s, i) => s.entry?.forEach((e, j) => resolve(e.reference, `Composition.section[${i}].entry[${j}]`)));
  if (!c.custodian) warn('Composition.custodian', 'The organisation holding the record is missing.');

  if (patient) {
    if (!patient.name?.[0]?.text && !patient.name?.[0]?.family) err('Patient.name', 'A name is needed.');
    if (!patient.gender) err('Patient.gender', 'Gender is needed.');
    if (!patient.birthDate) warn('Patient.birthDate', 'No birth date. Only an approximate age is held.');
    for (const i of patient.identifier ?? []) {
      if (i.system?.includes('healthid') && i.system.endsWith('/address') && !ABHA_ADDRESS.test(i.value ?? '')) err('Patient.identifier', 'The ABHA address is not in the form name@abdm.');
      else if (i.system === 'https://healthid.ndhm.gov.in' && !ABHA_NUMBER.test(i.value ?? '')) err('Patient.identifier', 'The ABHA number is not 14 digits in 2-4-4-4 groups.');
    }
    if (!patient.identifier?.some(i => i.system?.startsWith('https://healthid.'))) warn('Patient.identifier', 'No ABHA number or address. Linking to ABDM needs one.');
    if (!patient.meta?.profile?.includes(PROFILE.patient)) warn('Patient.meta.profile', 'The patient profile is not declared.');
  }

  for (const e of entries) {
    const r = e.resource; if (!r) { err('Bundle.entry', 'An entry has no resource.'); continue; }
    if (r.resourceType === 'Observation') {
      const o = r as Observation;
      if (!o.code?.coding?.length) err(`Observation/${o.id}`, 'A code is needed.');
      if (!o.valueQuantity && !o.component?.length) err(`Observation/${o.id}`, 'A value is needed.');
      if (!o.subject?.reference || !byUrl.has(o.subject.reference)) err(`Observation/${o.id}`, 'Its patient is not in the bundle.');
    }
    if (r.resourceType === 'Practitioner' && !(r as { name?: unknown[] }).name?.length) err(`Practitioner/${r.id}`, 'A name is needed.');
    if (r.resourceType === 'Organization' && !(r as { name?: string }).name) err(`Organization/${r.id}`, 'A name is needed.');
  }
  return finish(issues);
}

function finish(issues: Issue[]): ValidationResult {
  return { valid: !issues.some(i => i.severity === 'error'), issues, checked: 'structure only', note: NOTE };
}
