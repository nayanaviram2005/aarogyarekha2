import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, DoctorLoad, EncounterSummary, QueueEntry } from '../lib/types';
import { I18nProvider } from '../i18n/I18n';
import { journey, type JourneyInput } from '../lib/journey';
import { redAlerts } from '../lib/redAlerts';

const h = vi.hoisted(() => ({ entries: [] as unknown[], api: null as unknown }));
vi.mock('./queueContext', () => ({ useQueue: () => ({ entries: h.entries, loading: false, error: null, generatedAt: null, refresh: vi.fn() }) }));
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ api: h.api }) }));
vi.mock('./meContext', async orig => ({ ...(await orig<typeof import('./meContext')>()), useMe: () => ({ userId: 'nurse', displayName: 'Nurse', memberships: [] }) }));
vi.mock('../components/QueueFlow', () => ({ QueueCounts: () => null, DoneToday: () => null }));
import { QueuePane } from './QueuePane';
import { HandoffPanel } from '../components/HandoffPanel';

const entry = (id: string, over: Partial<QueueEntry> = {}): QueueEntry => ({ encounterId: id, patient: { id: 'p' + id, public_ref: id, full_name: `Patient ${id}`, sex: 'female', birth_date: null, age_years_reported: 30, preferred_language: 'en' }, scenario: 'walk_in', facilityId: 'f1', chiefComplaint: 'cough', chiefComplaintTranslated: null, assessed: true, urgencyCode: 'red', tier: 1, potentialTier: null, missingCount: 0, winningLabel: null, vulnerable: false, queueStatus: 'in_review', waitingSince: null, assessmentVersion: 1, engineTier: 1, reviewed: true, assignedDoctorId: null, calledInBy: null, ...over });

describe('signed off, not yet called in by anyone (the state right after the nurse signs off)', () => {
  const signedOff = { status: 'in_review', assigned_to: null as string | null };
  const doc = (name: string, over: Partial<DoctorLoad['open']> = {}): DoctorLoad => { const open = { red: 0, orange: 0, yellow: 0, green: 0, ...over }; return { userId: `id-${name}`, name, role: 'doctor', onDuty: true, open: { ...open, total: open.red + open.orange + open.yellow + open.green } }; };
  const sum = (queue: object) => ({ encounter: { id: 'e1', facility_id: 'f1', status: 'in_review' }, queue: { urgency_code: 'red', entered_at: '2026-11-07T05:00:00Z', ...queue } }) as unknown as EncounterSummary;
  const api = () => ({ handOff: vi.fn().mockResolvedValue(undefined), completeVisit: vi.fn() }) as unknown as Api & { handOff: ReturnType<typeof vi.fn> };
  const panel = (s: EncounterSummary, a: Api, extra: { onLeave?: () => void } = {}) => <HandoffPanel api={a} summary={s} signedOff onChanged={() => undefined} directory={{ doctors: [doc('Dr Rao', { red: 1 }), doc('Dr Sen')], error: null, reload: vi.fn().mockResolvedValue(undefined) }} withoutDoctor={<p>Nurse completes the visit</p>} {...extra} />;

  it('the nurse is shown the doctors and can send the patient, instead of an empty panel', async () => {
    const a = api(); const user = userEvent.setup(); render(panel(sum({ ...signedOff }), a));
    expect(screen.getByRole('radio', { name: /Dr Sen/ })).toBeChecked(); expect(screen.queryByText(/is seeing this patient/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send to Dr Sen' })); await waitFor(() => expect(a.handOff).toHaveBeenCalledWith('e1', 'id-Dr Sen'));
  });
  it('once sent, it says so and offers a way back to the queue', async () => {
    const a = api(); const leave = vi.fn(); const user = userEvent.setup(); render(panel(sum({ ...signedOff, assigned_doctor: 'id-Dr Rao', handed_off_at: '2026-11-07T05:10:00Z' }), a, { onLeave: leave }));
    expect(screen.getByText(/Sent to Dr Rao/)).toBeInTheDocument(); await user.click(screen.getByRole('button', { name: 'Back to the queue' })); expect(leave).toHaveBeenCalled();
  });
  it('only says a doctor is seeing the patient once a doctor has called them in', () => {
    render(panel(sum({ status: 'in_review', assigned_to: 'id-Dr Rao', assigned_doctor: 'id-Dr Rao' }), api()));
    expect(screen.getByText('Dr Rao is seeing this patient.')).toBeInTheDocument(); expect(screen.queryByRole('radio')).toBeNull();
  });
  it('the journey asks for a doctor to be chosen, and does not claim one is already seeing the patient', () => {
    const base: JourneyInput = { consent: true, status: 'in_review', hasAssessment: true, recorded: true, openQuestions: 0, signedOff: true, queueStatus: 'in_review', canReview: true, handsOff: true };
    expect(journey({ ...base, beingSeen: false })).toMatchObject({ next: 'hand_off', title: 'Send the patient to a doctor' });
    expect(journey({ ...base, beingSeen: false, handedToName: 'Dr Rao' })).toMatchObject({ next: 'with_doctor', title: 'Waiting for Dr Rao' });
    expect(journey({ ...base, beingSeen: true, handedToName: 'Dr Rao' })).toMatchObject({ title: 'With Dr Rao' });
  });
  it('a red patient in this state still alerts doctors, until one calls them in', () => {
    expect(redAlerts([entry('1')], 'doc', ['f1']).map(e => e.encounterId)).toEqual(['1']);
    expect(redAlerts([entry('1', { calledInBy: 'doc2' })], 'doc', ['f1'])).toEqual([]);
  });
});

describe('the nurse queue once patients are with doctors', () => {
  beforeEach(() => { h.api = {}; });
  const view = () => render(<I18nProvider><MemoryRouter><QueuePane /></MemoryRouter></I18nProvider>);
  it('no longer lists a patient who has been sent to a doctor, but keeps them findable under "With a doctor"', async () => {
    h.entries = [entry('1', { reviewed: false, queueStatus: 'waiting' }), entry('2', { assignedDoctorId: 'd1' }), entry('3', { assignedDoctorId: 'd1', calledInBy: 'd1' })];
    const user = userEvent.setup(); view();
    expect(screen.getAllByText('Patient 1')).toHaveLength(1); expect(screen.getByText('With a doctor (2)')).toBeInTheDocument();
    expect(screen.getAllByText('Patient 2')).toHaveLength(1); expect(screen.getByText('Seeing')).toBeInTheDocument();
    const lists = document.querySelectorAll('ul'); expect(lists[0]!.textContent).toContain('Patient 1'); expect(lists[0]!.textContent).not.toContain('Patient 2');
    await user.click(screen.getByText('With a doctor (2)'));
  });
  it('shows no such section when nobody is with a doctor, and a patient returned to the shared list is back in the queue', () => {
    h.entries = [entry('1', { releasedAt: '2026-11-07T05:00:00Z', assignedDoctorId: null })]; view();
    expect(screen.queryByText(/With a doctor/)).toBeNull(); expect(screen.getByText('Patient 1')).toBeInTheDocument();
  });
});
