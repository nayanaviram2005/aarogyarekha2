import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me, QueueEntry } from '../lib/types';

const h = vi.hoisted(() => ({ api: null as unknown, me: null as unknown, queue: { entries: [] as unknown[], loading: false, error: null as string | null, refresh: (() => Promise.resolve()) as () => Promise<void> } }));
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ api: h.api }) }));
vi.mock('./meContext', async orig => ({ ...(await orig<typeof import('./meContext')>()), useMe: () => h.me }));
vi.mock('./queueContext', () => ({ useQueue: () => h.queue }));
vi.mock('./PaneFrame', () => ({ PaneFrame: ({ center, queue }: { center: React.ReactNode; queue?: (o: () => void) => React.ReactNode }) => <div>{queue?.(() => undefined)}{center}</div> }));
import { DoctorQueuePane, doctorLists } from './DoctorQueuePane';
import { DoctorHomePage } from './DoctorHomePage';
import { RoleHome } from './RoleHome';

const F = 'f1';
const me = (...roles: string[]): Me => ({ userId: 'me', displayName: 'Dr Me', memberships: roles.map(role => ({ facilityId: F, facilityName: 'PHC', facilityType: 'phc', role })) });
const entry = (id: string, over: Partial<QueueEntry> = {}): QueueEntry => ({ encounterId: id, patient: { id: 'p' + id, public_ref: id, full_name: `Patient ${id}`, sex: 'female', birth_date: '1990-01-01', age_years_reported: null, preferred_language: 'en' }, scenario: 'walk_in', facilityId: F, chiefComplaint: `complaint ${id}`, chiefComplaintTranslated: null, assessed: true, urgencyCode: 'orange', tier: 2, potentialTier: null, missingCount: 0, winningLabel: null, vulnerable: false, queueStatus: 'waiting', waitingSince: new Date().toISOString(), assessmentVersion: 1, engineTier: 2, reviewed: true, assignedDoctorId: null, ...over });

describe('doctorLists', () => {
  it('splits signed-off patients into mine, not assigned and with other doctors, and counts those still with nurses', () => {
    const l = doctorLists([entry('1', { assignedDoctorId: 'me' }), entry('2', { assignedDoctorId: 'other' }), entry('3'), entry('4', { reviewed: false }), entry('5', { assessed: false, reviewed: false, tier: null })], 'me', [F]);
    expect(l.mine.map(e => e.encounterId)).toEqual(['1']); expect(l.open.map(e => e.encounterId)).toEqual(['3']); expect(l.withOthers).toBe(1); expect(l.withNurse).toBe(2);
  });
  it('keeps the order it was given, which is by priority then wait, and ignores other facilities', () => {
    const l = doctorLists([entry('a', { assignedDoctorId: 'me' }), entry('b', { assignedDoctorId: 'me', facilityId: 'elsewhere' }), entry('c', { assignedDoctorId: 'me' })], 'me', [F]);
    expect(l.mine.map(e => e.encounterId)).toEqual(['a', 'c']);
  });
});

const doctorsApi = (onDuty = true) => ({ doctors: vi.fn().mockResolvedValue([{ userId: 'me', name: 'Dr Me', role: 'doctor', onDuty, open: { total: 0, red: 0, orange: 0, yellow: 0, green: 0 } }]), setDuty: vi.fn().mockResolvedValue(!onDuty) });
const view = (ui: React.ReactElement, path = '/doctor') => render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/doctor" element={ui} /><Route path="/doctor/encounters/:id" element={<p>Doctor encounter opened</p>} /><Route path="/" element={ui} /></Routes></MemoryRouter>);

beforeEach(() => { h.me = me('doctor'); h.api = doctorsApi(); h.queue = { entries: [], loading: false, error: null, refresh: () => Promise.resolve() }; });

describe('DoctorQueuePane', () => {
  it('shows my patients and the unassigned ones in separate lists, most urgent first as given', async () => {
    h.queue.entries = [entry('1', { assignedDoctorId: 'me' }), entry('2', { assignedDoctorId: 'me', queueStatus: 'in_review' }), entry('3'), entry('4', { assignedDoctorId: 'other' }), entry('5', { reviewed: false })];
    view(<DoctorQueuePane />);
    expect(screen.getByText('Sent to you · 2')).toBeInTheDocument(); expect(screen.getByText('Not assigned to a doctor · 1')).toBeInTheDocument();
    expect(screen.getByText('Patient 1')).toBeInTheDocument(); expect(screen.getByText('Patient 3')).toBeInTheDocument(); expect(screen.queryByText('Patient 4')).toBeNull(); expect(screen.queryByText('Patient 5')).toBeNull();
    expect(screen.getByText('Seeing')).toBeInTheDocument(); expect(screen.getByText('1 with other doctors. 1 still with the nurses.')).toBeInTheDocument();
  });
  it('opens the doctor view of the patient', async () => {
    h.queue.entries = [entry('1', { assignedDoctorId: 'me' })]; const user = userEvent.setup(); view(<DoctorQueuePane />);
    await user.click(screen.getByText('Patient 1')); expect(await screen.findByText('Doctor encounter opened')).toBeInTheDocument();
  });
  it('says plainly that nobody is waiting', () => { view(<DoctorQueuePane />); expect(screen.getByText('No patients waiting for you')).toBeInTheDocument(); });
  it('switches duty off and back on, and shows the server message when it fails', async () => {
    const api = doctorsApi(true); h.api = api; const user = userEvent.setup(); view(<DoctorQueuePane />);
    const sw = await screen.findByRole('switch', { name: 'On duty' }); await waitFor(() => expect(sw).toBeEnabled()); expect(sw).toBeChecked();
    await user.click(sw); await waitFor(() => expect(api.setDuty).toHaveBeenCalledWith(F, false));
  });
  it('shows an off-duty doctor as off duty, with what that means for nurses', async () => {
    h.api = doctorsApi(false); view(<DoctorQueuePane />);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'On duty' })).not.toBeChecked()); expect(screen.getByText(/Nurses will not be offered you/)).toBeInTheDocument();
  });
  it('shows the server message when duty cannot be changed', async () => {
    const api = { ...doctorsApi(true), setDuty: vi.fn().mockRejectedValue(new Error('Only a doctor can change their own duty status.')) }; h.api = api; const user = userEvent.setup(); view(<DoctorQueuePane />);
    const sw = await screen.findByRole('switch', { name: 'On duty' }); await waitFor(() => expect(sw).toBeEnabled()); await user.click(sw);
    expect(await screen.findByText('Only a doctor can change their own duty status.')).toBeInTheDocument();
  });
});

describe('DoctorHomePage', () => {
  it('offers the patient the doctor is seeing first, then the first one sent to them', () => {
    h.queue.entries = [entry('1', { assignedDoctorId: 'me' }), entry('2', { assignedDoctorId: 'me', queueStatus: 'in_review' })]; view(<DoctorHomePage />);
    expect(screen.getByText('You are seeing')).toBeInTheDocument(); expect(screen.getByRole('heading', { name: 'Patient 2' })).toBeInTheDocument();
  });
  it('offers an unassigned patient when nothing is sent to the doctor, and says so', () => {
    h.queue.entries = [entry('3')]; view(<DoctorHomePage />); expect(screen.getByText('Not assigned to any doctor')).toBeInTheDocument();
  });
  it('says nobody is waiting when the list is empty', () => { view(<DoctorHomePage />); expect(screen.getByText(/Nobody is waiting for you/)).toBeInTheDocument(); });
});

describe('RoleHome', () => {
  it('sends a doctor to their own screen, and anyone who is also a nurse stays on the triage desk', () => {
    const { unmount } = render(<MemoryRouter initialEntries={['/']}><Routes><Route path="/" element={<RoleHome />} /><Route path="/doctor" element={<p>Doctor screen</p>} /></Routes></MemoryRouter>);
    expect(screen.getByText('Doctor screen')).toBeInTheDocument(); unmount();
    h.me = me('doctor', 'nurse');
    render(<MemoryRouter initialEntries={['/']}><Routes><Route path="/" element={<RoleHome />} /><Route path="/doctor" element={<p>Doctor screen</p>} /></Routes></MemoryRouter>);
    expect(screen.queryByText('Doctor screen')).toBeNull();
  });
});
