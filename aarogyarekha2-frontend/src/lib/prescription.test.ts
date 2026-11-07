import { describe, expect, it } from 'vitest';
import { prescriptionData } from './prescription';
import type { EncounterSummary } from './types';

const sum = (enc: object = {}, queue: object | null = { urgency_code: 'orange' }): EncounterSummary => ({
  encounter: { id: 'e1', facility_id: 'f1', language: 'hi', chief_complaint_original: 'सीने में दर्द', chief_complaint_translated: 'Chest pain', ...enc },
  patient: { id: 'p1', public_ref: 'ARF694B12CC8', full_name: 'G.S. Panigrahi', sex: 'male', birth_date: null, age_years_reported: 52, preferred_language: 'hi' },
  queue, assessment: null,
}) as unknown as EncounterSummary;
const x = { facility: 'PHC Jatni', doctor: 'Dr Rao', abha: null as string | null, now: new Date('2026-11-07T05:00:00Z') };

describe('prescriptionData', () => {
  it('carries the name, id, triage word, and the complaint in both languages', () => {
    const d = prescriptionData(sum(), { ...x, abha: '91-1234-5678-9012' });
    expect(d).toMatchObject({ patientName: 'G.S. Panigrahi', patientRef: 'ARF694B12CC8', abha: '91-1234-5678-9012', triage: 'Very urgent (priority 2)', complaintOriginal: 'सीने में दर्द', complaintEnglish: 'Chest pain', doctor: 'Dr Rao', facility: 'PHC Jatni' });
  });
  it('does not repeat an English complaint, and has no ABHA line when there is none', () => {
    const d = prescriptionData(sum({ language: 'en', chief_complaint_original: 'Cough', chief_complaint_translated: 'Cough' }), x);
    expect(d.complaintEnglish).toBeNull(); expect(d.complaintOriginal).toBe('Cough'); expect(d.abha).toBeNull();
    expect(prescriptionData(sum({ chief_complaint_translated: ' chest  PAIN', chief_complaint_original: 'chest pain' }), x).complaintEnglish).toBeNull();
  });
  it('says waiting for triage when there is no priority yet, and not recorded when there is no complaint', () => {
    const d = prescriptionData(sum({ chief_complaint_original: null, chief_complaint_translated: null }, null), x);
    expect(d.triage).toBe('Waiting for triage'); expect(d.complaintOriginal).toBeNull(); expect(d.complaintEnglish).toBeNull();
  });
});
