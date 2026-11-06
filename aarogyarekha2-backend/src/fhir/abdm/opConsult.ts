import { createHash } from 'node:crypto';
import type { Bundle, BundleEntry, Composition, Condition, Encounter, Observation, Organization, Patient, Practitioner, Resource } from 'fhir/r4';

export const NRCES = 'https://nrces.in/ndhm/fhir/r4/StructureDefinition';
export const PROFILE = {
  bundle: `${NRCES}/DocumentBundle`, composition: `${NRCES}/OPConsultRecord`, patient: `${NRCES}/Patient`,
  practitioner: `${NRCES}/Practitioner`, condition: `${NRCES}/Condition`, organization: `${NRCES}/Organization`, encounter: `${NRCES}/Encounter`,
} as const;
export const SNOMED = 'http://snomed.info/sct';
export const OP_CONSULT_TYPE = { system: SNOMED, code: '371530004', display: 'Clinical consultation report' } as const;
export const SECTION = {
  chiefComplaint: { system: SNOMED, code: '422843007', display: 'Chief complaint section' },
  examination: { system: SNOMED, code: '425044008', display: 'Physical exam section' },
} as const;

export interface DocumentContext {
  organization: { id?: string; name: string };
  author: { id?: string; name: string; licenceNumber?: string };
  now?: Date;
}
export interface DocumentSet { documents: Bundle[]; skipped: { encounter: string; reason: string }[] }

const uuidOf = (...parts: string[]): string => {
  const h = createHash('sha1').update(parts.join('\u0000')).digest();
  h[6] = (h[6]! & 0x0f) | 0x50; h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plainId = (r?: string): string => r?.replace(/^urn:uuid:/, '').split('/').pop() ?? '';

function relink<T>(node: T, ids: Map<string, string>): T {
  if (Array.isArray(node)) return node.map(n => relink(n, ids)) as unknown as T;
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'reference' && typeof v === 'string') { const t = ids.get(plainId(v)); out[k] = t ? `urn:uuid:${t}` : v; } else out[k] = relink(v, ids);
    }
    return out as T;
  }
  return node;
}

export function toOpConsultDocuments(source: Bundle, ctx: DocumentContext): DocumentSet {
  const now = (ctx.now ?? new Date()).toISOString();
  const patients = new Map<string, Patient>(); const encounters: Encounter[] = []; const observations: Observation[] = [];
  for (const e of source.entry ?? []) {
    const r = e.resource; if (!r) continue;
    const id = r.id ?? plainId(e.fullUrl);
    if (r.resourceType === 'Patient') patients.set(id, { ...(r as Patient), id });
    else if (r.resourceType === 'Encounter') encounters.push({ ...(r as Encounter), id });
    else if (r.resourceType === 'Observation') observations.push({ ...(r as Observation), id });
  }
  const orgId = ctx.organization.id && UUID.test(ctx.organization.id) ? ctx.organization.id : uuidOf('organization', ctx.organization.name);
  const authorId = ctx.author.id && UUID.test(ctx.author.id) ? ctx.author.id : uuidOf('practitioner', ctx.author.name, ctx.author.licenceNumber ?? '');
  const documents: Bundle[] = []; const skipped: DocumentSet['skipped'] = [];

  for (const enc of encounters) {
    const pid = plainId(enc.subject?.reference); const patient = patients.get(pid);
    if (!patient) { skipped.push({ encounter: enc.id!, reason: 'Its patient is not in the file.' }); continue; }
    const obs = observations.filter(o => plainId(o.encounter?.reference) === enc.id);
    const date = enc.period?.start ?? now;
    const compId = uuidOf('composition', enc.id!);
    const ids = new Map<string, string>([[enc.id!, enc.id!], [pid, pid], [orgId, orgId], [authorId, authorId], [compId, compId], ...obs.map(o => [o.id!, o.id!] as [string, string])]);

    const organization: Organization = { resourceType: 'Organization', id: orgId, meta: { profile: [PROFILE.organization] }, name: ctx.organization.name, type: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'PRN', display: 'Provider number' }] }] };
    const practitioner: Practitioner = {
      resourceType: 'Practitioner', id: authorId, meta: { profile: [PROFILE.practitioner] }, name: [{ text: ctx.author.name }],
      ...(ctx.author.licenceNumber ? { identifier: [{ type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'MD', display: 'Medical License number' }] }, system: 'https://doctor.ndhm.gov.in', value: ctx.author.licenceNumber }] } : {}),
    };
    const sections: NonNullable<Composition['section']> = [];
    const complaint = enc.reasonCode?.[0]?.text;
    const conditionId = uuidOf('condition', enc.id!);
    ids.set(conditionId, conditionId);
    const condition: Condition | null = complaint ? { resourceType: 'Condition', id: conditionId, meta: { profile: [PROFILE.condition] }, code: { text: complaint }, subject: { reference: pid }, encounter: { reference: enc.id! }, recordedDate: date } : null;
    if (enc.reasonCode?.[0]?.text) sections.push({ title: 'Chief complaints', code: { coding: [{ ...SECTION.chiefComplaint }] }, text: { status: 'generated', div: `<div xmlns="http://www.w3.org/1999/xhtml">${esc(enc.reasonCode[0].text)}</div>` }, entry: [{ reference: conditionId, display: 'Condition' }] });
    if (obs.length) sections.push({ title: 'Physical examination', code: { coding: [{ ...SECTION.examination }] }, entry: obs.map(o => ({ reference: o.id! })) });
    const composition: Composition = {
      resourceType: 'Composition', id: compId, meta: { profile: [PROFILE.composition], lastUpdated: now },
      identifier: { system: 'https://aarogyarekha.example/fhir/document', value: compId }, status: 'final',
      type: { coding: [{ ...OP_CONSULT_TYPE }], text: OP_CONSULT_TYPE.display }, subject: { reference: pid },
      encounter: { reference: enc.id! }, date, author: [{ reference: authorId }], title: 'Consultation Report',
      custodian: { reference: orgId }, ...(sections.length ? { section: sections } : {}),
    };
    const dressed = (r: Resource, profile?: string): Resource => (profile ? { ...r, meta: { ...(r.meta ?? {}), profile: [profile] } } : r);
    const parts: Resource[] = [composition, dressed(patient, PROFILE.patient), practitioner, organization, dressed(enc, PROFILE.encounter), ...(condition ? [condition] : []), ...obs];
    const entry: BundleEntry[] = parts.map(r => ({ fullUrl: `urn:uuid:${r.id}`, resource: relink(r, ids) }));
    documents.push({
      resourceType: 'Bundle', id: uuidOf('bundle', enc.id!), meta: { profile: [PROFILE.bundle], lastUpdated: now, security: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality', code: 'V', display: 'very restricted' }] },
      identifier: { system: 'https://aarogyarekha.example/fhir/bundle', value: uuidOf('bundle', enc.id!) }, type: 'document', timestamp: now, entry,
    });
  }
  return { documents, skipped };
}

function esc(s: string): string { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
