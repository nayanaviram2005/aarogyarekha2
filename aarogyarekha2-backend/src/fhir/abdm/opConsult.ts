import { SYS } from '../codes.js';
import { plainId, relink, UUID, uuidOf } from '../refs.js';
import { codeSymptoms, type SymptomCoding } from '../snomed.js';
import type { Bundle, BundleEntry, Composition, Condition, Encounter, Observation, Organization, Patient, Practitioner, Resource } from 'fhir/r4';

export const NRCES = 'https://nrces.in/ndhm/fhir/r4/StructureDefinition';
export const PROFILE = {
  bundle: `${NRCES}/DocumentBundle`, composition: `${NRCES}/OPConsultRecord`, patient: `${NRCES}/Patient`,
  practitioner: `${NRCES}/Practitioner`, observation: `${NRCES}/Observation`, condition: `${NRCES}/Condition`, organization: `${NRCES}/Organization`, encounter: `${NRCES}/Encounter`,
} as const;
export const SNOMED = 'http://snomed.info/sct';
export const OP_CONSULT_TYPE = { system: SNOMED, code: '371530004', display: 'Clinical consultation report' } as const;
export const SECTION = {
  chiefComplaint: { system: SNOMED, code: '422843007', display: 'Chief complaint section' },
  examination: { system: SNOMED, code: '425044008', display: 'Physical exam section' },
} as const;

const IDENTIFIER_TYPE_SYSTEM = 'https://nrces.in/ndhm/fhir/r4/CodeSystem/ndhm-identifier-type-code';
const ID_TYPE = {
  abha: { system: IDENTIFIER_TYPE_SYSTEM, code: 'ABHA', display: 'Ayushman Bharat Health Account (ABHA) ID' },
  hin: { system: IDENTIFIER_TYPE_SYSTEM, code: 'HIN', display: 'Health ID issued by NDHM' },
  other: { system: IDENTIFIER_TYPE_SYSTEM, code: 'OIN', display: 'Other identifier' },
} as const;
const LOCAL_ID = 'https://aarogyarekha.example/fhir/identifier';

const typedPatient = (p: Patient, id: string): Patient => {
  const own = (p.identifier ?? []).map(i => ({ ...i, type: i.type ?? { coding: [i.system === SYS.abhaNumber ? ID_TYPE.abha : i.system === SYS.abhaAddress ? ID_TYPE.hin : ID_TYPE.other] } }));
  return { ...p, identifier: own.length ? own : [{ type: { coding: [ID_TYPE.other] }, system: `${LOCAL_ID}/patient`, value: id }] };
};

const typedEncounter = (e: Encounter, coded: SymptomCoding[]): Encounter => ({
  ...e,
  ...(e.type ? { type: e.type.map(t => ({ ...t, ...(t.coding ? { coding: t.coding.map(c => ({ ...c, display: c.display ?? c.code?.replace(/_/g, ' ') })) } : {}) })) } : {}),
  ...(coded.length ? { reasonCode: [...(e.reasonCode ?? []), ...coded.map(c => ({ coding: [c] }))] } : {}),
});

export interface DocumentContext {
  organization: { id?: string; name: string };
  author: { id?: string; name: string; licenceNumber?: string };
  now?: Date;
}
export interface DocumentSet { documents: Bundle[]; skipped: { encounter: string; reason: string }[] }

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
    const obs = observations.filter(o => plainId(o.encounter?.reference) === enc.id && !o.category?.some(c => c.coding?.some(k => k.code === 'laboratory')));
    const date = enc.period?.start ?? now;
    const compId = uuidOf('composition', enc.id!);
    const ids = new Map<string, string>([[enc.id!, enc.id!], [pid, pid], [orgId, orgId], [authorId, authorId], [compId, compId], ...obs.map(o => [o.id!, o.id!] as [string, string])]);

    const organization: Organization = {
      resourceType: 'Organization', id: orgId, meta: { profile: [PROFILE.organization] },
      identifier: [{ type: { coding: [ID_TYPE.other] }, system: `${LOCAL_ID}/facility`, value: orgId }],
      name: ctx.organization.name, type: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/organization-type', code: 'prov', display: 'Healthcare Provider' }] }],
    };
    const practitioner: Practitioner = {
      resourceType: 'Practitioner', id: authorId, meta: { profile: [PROFILE.practitioner] }, name: [{ text: ctx.author.name }],
      ...(ctx.author.licenceNumber ? { identifier: [{ type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'MD', display: 'Medical License number' }] }, system: 'https://doctor.ndhm.gov.in', value: ctx.author.licenceNumber }] } : {}),
    };
    const sections: NonNullable<Composition['section']> = [];
    const complaint = enc.reasonCode?.[0]?.text;
    const coded = codeSymptoms(complaint);
    const conditions: Condition[] = complaint
      ? (coded.length ? coded.map(c => ({ key: c.code, code: { coding: [c], text: c.display } })) : [{ key: '', code: { text: complaint } }]).map(c => {
          const id = c.key ? uuidOf('condition', enc.id!, c.key) : uuidOf('condition', enc.id!);
          ids.set(id, id);
          return { resourceType: 'Condition' as const, id, meta: { profile: [PROFILE.condition] }, code: c.code, subject: { reference: pid }, encounter: { reference: enc.id! }, recordedDate: date };
        })
      : [];
    if (complaint) sections.push({ title: 'Chief complaints', code: { coding: [{ ...SECTION.chiefComplaint }] }, text: { status: 'generated', div: `<div xmlns="http://www.w3.org/1999/xhtml">${esc(complaint)}</div>` }, entry: conditions.map(c => ({ reference: c.id!, display: 'Condition' })) });
    if (obs.length) sections.push({ title: 'Physical examination', code: { coding: [{ ...SECTION.examination }] }, entry: obs.map(o => ({ reference: o.id! })) });
    const composition: Composition = {
      resourceType: 'Composition', id: compId, meta: { profile: [PROFILE.composition], lastUpdated: now },
      identifier: { system: 'https://aarogyarekha.example/fhir/document', value: compId }, status: 'final',
      type: { coding: [{ ...OP_CONSULT_TYPE }], text: OP_CONSULT_TYPE.display }, subject: { reference: pid },
      encounter: { reference: enc.id! }, date, author: [{ reference: authorId }], title: 'Consultation Report',
      custodian: { reference: orgId }, ...(sections.length ? { section: sections } : {}),
    };
    const dressed = (r: Resource, profile?: string): Resource => (profile ? { ...r, meta: { ...(r.meta ?? {}), profile: [profile] } } : r);
    const parts: Resource[] = [composition, dressed(typedPatient(patient, pid), PROFILE.patient), practitioner, organization, dressed(typedEncounter(enc, coded), PROFILE.encounter), ...conditions, ...obs.map(o => dressed(o, PROFILE.observation))];
    const entry: BundleEntry[] = parts.map(r => ({ fullUrl: `urn:uuid:${r.id}`, resource: relink(r, ref => { const t = ids.get(plainId(ref)); return t ? `urn:uuid:${t}` : undefined; }) }));
    documents.push({
      resourceType: 'Bundle', id: uuidOf('bundle', enc.id!), meta: { versionId: '1', profile: [PROFILE.bundle], lastUpdated: now, security: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality', code: 'V', display: 'very restricted' }] },
      identifier: { system: 'https://aarogyarekha.example/fhir/bundle', value: uuidOf('bundle', enc.id!) }, type: 'document', timestamp: now, entry,
    });
  }
  return { documents, skipped };
}

function esc(s: string): string { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
