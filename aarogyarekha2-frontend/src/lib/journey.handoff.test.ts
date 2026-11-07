import { describe, expect, it } from 'vitest';
import { journey, type JourneyInput } from './journey';

const base: JourneyInput = { consent: true, status: 'submitted', hasAssessment: true, recorded: true, openQuestions: 0, signedOff: true, queueStatus: 'waiting', canReview: true, handsOff: true };
const j = (o: Partial<JourneyInput> = {}) => journey({ ...base, ...o });

describe('journey where nurses hand patients to a doctor', () => {
  it('after sign-off the next step is to send the patient to a doctor, and the last step is called Doctor', () => {
    const x = j(); expect(x.next).toBe('hand_off'); expect(x.title).toBe('Send the patient to a doctor'); expect(x.recommended).toBe('visit');
    expect(x.steps[3]).toMatchObject({ key: 'visit', label: 'Doctor', note: 'Choose a doctor', state: 'current' });
  });
  it('once sent, it waits for that doctor, and says so while the doctor is seeing the patient', () => {
    expect(j({ handedToName: 'Dr Rao' })).toMatchObject({ next: 'with_doctor', title: 'Waiting for Dr Rao' });
    expect(j({ handedToName: 'Dr Rao' }).steps[3]!.note).toBe('Waiting for doctor');
    expect(j({ queueStatus: 'in_review', beingSeen: true, handedToName: 'Dr Rao' })).toMatchObject({ next: 'with_doctor', title: 'With Dr Rao' });
    expect(j({ queueStatus: 'in_review', beingSeen: true }).title).toBe('With a doctor');
  });
  it('sign-off still comes first, and a finished visit still reads as finished', () => {
    expect(j({ signedOff: false }).next).toBe('signoff');
    expect(j({ status: 'closed' }).next).toBe('finished');
  });
  it('without a doctor at the facility nothing changes: the nurse calls the patient in', () => {
    expect(j({ handsOff: false }).next).toBe('call_in'); expect(j({ handsOff: false, queueStatus: 'in_review' }).steps[3]!.label).toBe('Visit');
  });
});
