import { ageSex, formatTime, TIER_WORD, tierOfUrgency } from './format';
import type { EncounterSummary } from './types';

export interface PrescriptionData {
  facility: string | null;
  doctor: string | null;
  printedAt: string;
  patientName: string;
  patientRef: string;
  abha: string | null;
  ageSex: string;
  triage: string;
  complaintOriginal: string | null;
  complaintEnglish: string | null;
  originalLang: string;
}

const sameText = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

export function prescriptionData(s: EncounterSummary, extra: { facility: string | null; doctor: string | null; abha: string | null; now?: Date }): PrescriptionData {
  const original = s.encounter.chief_complaint_original?.trim() || null;
  const translated = s.encounter.chief_complaint_translated?.trim() || null;
  const lang = s.encounter.language || 'en';
  let english: string | null = null;
  if (lang === 'en') english = null;
  else if (translated && !(original && sameText(original, translated))) english = translated;
  const tier = tierOfUrgency(s.queue?.urgency_code ?? s.assessment?.urgency_code ?? null);
  return {
    facility: extra.facility, doctor: extra.doctor, printedAt: formatTime((extra.now ?? new Date()).toISOString()),
    patientName: s.patient.full_name, patientRef: s.patient.public_ref, abha: extra.abha, ageSex: ageSex(s.patient),
    triage: tier ? `${TIER_WORD[tier]} (priority ${tier})` : 'Waiting for triage',
    complaintOriginal: original, complaintEnglish: english, originalLang: lang,
  };
}
