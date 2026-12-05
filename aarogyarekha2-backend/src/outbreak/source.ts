import type { SupabaseClient } from '@supabase/supabase-js';
import type { OutbreakCase } from './detect.js';

export interface OutbreakSource { cases(facilityIds: string[], sinceIso: string, limit: number): Promise<OutbreakCase[]> }

interface Row {
  id: string; patient_id: string; created_at: string; chief_complaint_original: string | null; chief_complaint_translated: string | null;
  patient: PatientPart | PatientPart[] | null;
}
interface PatientPart { village_town: string | null; pincode: string | null; district: string | null; birth_date: string | null; age_years_reported: number | null; sex: string | null }

const ageOf = (p: PatientPart, at: number): number | null => {
  if (p.birth_date) { const b = Date.parse(p.birth_date); if (Number.isFinite(b)) return Math.max(0, Math.floor((at - b) / (365.25 * 86_400_000))); }
  return p.age_years_reported ?? null;
};

export function makeOutbreakSource(sb: SupabaseClient): OutbreakSource {
  return {
    async cases(facilityIds, sinceIso, limit) {
      if (facilityIds.length === 0) return [];
      const { data, error } = await sb.from('encounters')
        .select('id, patient_id, created_at, chief_complaint_original, chief_complaint_translated, patient:patients(village_town, pincode, district, birth_date, age_years_reported, sex)')
        .in('facility_id', facilityIds).gte('created_at', sinceIso).is('deleted_at', null).order('created_at', { ascending: false }).limit(limit);
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as Row[]).flatMap(r => {
        const p = Array.isArray(r.patient) ? r.patient[0] : r.patient;
        const text = [r.chief_complaint_translated, r.chief_complaint_original].filter(Boolean).join(' . ');
        if (!p || !text) return [];
        return [{ id: r.id, patientId: r.patient_id, at: r.created_at, text, village: p.village_town, pincode: p.pincode, district: p.district, ageYears: ageOf(p, Date.parse(r.created_at)), sex: p.sex }];
      });
    },
  };
}
