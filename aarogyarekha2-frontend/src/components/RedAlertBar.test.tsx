import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, Me, QueueEntry, ScheduleDay } from '../lib/types';

const h = vi.hoisted(() => ({ me: null as unknown, queue: { entries: [] as unknown[] } }));
vi.mock('../screens/meContext', () => ({ useMe: () => h.me }));
vi.mock('../screens/queueContext', () => ({ useQueue: () => h.queue }));
import { RedAlertBar } from './RedAlertBar';
import { SchedulePanel } from './SchedulePanel';

const me = (...roles: string[]): Me => ({ userId: 'me', displayName: 'Dr Me', memberships: roles.map(role => ({ facilityId: 'f1', facilityName: 'PHC', facilityType: 'phc', role })) });
const entry = (id: string, over: Partial<QueueEntry> = {}): QueueEntry => ({ encounterId: id, patient: { id: 'p', public_ref: id, full_name: `Patient ${id}`, sex: 'female', birth_date: null, age_years_reported: 30, preferred_language: 'en' }, scenario: 'walk_in', facilityId: 'f1', chiefComplaint: null, chiefComplaintTranslated: null, assessed: true, urgencyCode: 'red', tier: 1, potentialTier: null, missingCount: 0, winningLabel: null, vulnerable: false, queueStatus: 'waiting', waitingSince: null, assessmentVersion: 1, engineTier: 1, reviewed: true, assignedDoctorId: null, ...over });
const bar = (play = vi.fn()) => ({ play, ui: () => <MemoryRouter><Routes><Route path="/" element={<RedAlertBar play={play} />} /><Route path="/doctor/encounters/:id" element={<p>Opened the patient</p>} /></Routes></MemoryRouter> });

beforeEach(() => { h.me = me('doctor'); h.queue = { entries: [] }; document.title = 'AarogyaRekha'; try { localStorage.clear(); } catch { return; } });

describe('RedAlertBar', () => {
  it('shows nothing for a nurse, or when no red patient is waiting', () => {
    h.me = me('nurse'); h.queue.entries = [entry('1')]; const { container, unmount } = render(bar().ui()); expect(container).toBeEmptyDOMElement(); unmount();
    h.me = me('doctor'); h.queue.entries = [entry('2', { urgencyCode: 'orange' })]; expect(render(bar().ui()).container).toBeEmptyDOMElement();
  });
  it('lists each red patient with where they are, puts the count in the tab title, and opens the patient', async () => {
    h.queue.entries = [entry('1', { reviewed: false }), entry('2', { assignedDoctorId: 'me' })]; const user = userEvent.setup(); render(bar().ui());
    expect(screen.getByRole('alert')).toHaveTextContent('2 red priority patients are waiting'); expect(screen.getByText('Patient 1: red priority, waiting for a nurse to sign off')).toBeInTheDocument(); expect(screen.getByText('Patient 2: red priority, sent to you')).toBeInTheDocument();
    expect(document.title).toBe('(2 RED) AarogyaRekha'); await user.click(screen.getAllByRole('button', { name: 'Open' })[1]!); expect(await screen.findByText('Opened the patient')).toBeInTheDocument();
  });
  it('does not sound for patients already waiting when the page opens, and sounds once for a new red patient', async () => {
    const { play, ui } = bar(); h.queue.entries = [entry('1')]; const { rerender } = render(ui()); expect(play).not.toHaveBeenCalled();
    h.queue.entries = [entry('1'), entry('2')]; rerender(ui()); await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    rerender(ui()); expect(play).toHaveBeenCalledTimes(1);
  });
  it('stays silent when the sound is switched off, and remembers that', async () => {
    const { play, ui } = bar(); h.queue.entries = [entry('1')]; const user = userEvent.setup(); const { rerender } = render(ui());
    await user.click(screen.getByRole('checkbox', { name: 'Sound' })); expect(localStorage.getItem('ar.redsound')).toBe('off');
    h.queue.entries = [entry('1'), entry('2')]; rerender(ui()); expect(play).not.toHaveBeenCalled(); expect(screen.getByRole('checkbox', { name: 'Sound' })).not.toBeChecked();
  });
  it('goes away, and the title goes back, once the patient is being seen', () => {
    h.queue.entries = [entry('1')]; const { ui } = bar(); const { rerender } = render(ui()); expect(document.title).toBe('(1 RED) AarogyaRekha');
    h.queue.entries = [entry('1', { queueStatus: 'in_review' })]; rerender(ui()); expect(screen.queryByRole('alert')).toBeNull(); expect(document.title).toBe('AarogyaRekha');
  });
});

const apiFor = (days: ScheduleDay[] = [], over: Record<string, unknown> = {}) => ({ getSchedule: vi.fn().mockResolvedValue(days), setSchedule: vi.fn().mockResolvedValue(undefined), ...over }) as unknown as Api & { getSchedule: ReturnType<typeof vi.fn>; setSchedule: ReturnType<typeof vi.fn> };

describe('SchedulePanel', () => {
  it('says no hours are set, saves chosen days, and sends only the days that are on', async () => {
    const api = apiFor(); const user = userEvent.setup(); render(<SchedulePanel api={api} facilityId="f1" />);
    expect(await screen.findByText(/No hours set/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Monday/ })); await user.click(screen.getByRole('checkbox', { name: /Thursday/ }));
    await user.clear(screen.getByLabelText('From', { selector: '#sch-s-4' })); await user.type(screen.getByLabelText('From', { selector: '#sch-s-4' }), '14:30');
    await user.click(screen.getByRole('button', { name: 'Save hours' }));
    await waitFor(() => expect(api.setSchedule).toHaveBeenCalledWith('f1', [{ weekday: 1, starts: '09:00', ends: '17:00' }, { weekday: 4, starts: '14:30', ends: '17:00' }]));
    expect(await screen.findByText('Saved.')).toBeInTheDocument(); expect(screen.getByText('Mon 09:00 to 17:00, Thu 14:30 to 17:00')).toBeInTheDocument();
  });
  it('shows the saved hours and fills the days in', async () => {
    render(<SchedulePanel api={apiFor([{ weekday: 2, starts: '10:00', ends: '12:00' }])} facilityId="f1" />);
    expect(await screen.findByText('Tue 10:00 to 12:00')).toBeInTheDocument(); expect(screen.getByRole('checkbox', { name: /Tuesday/ })).toBeChecked(); expect(screen.getByRole('checkbox', { name: /Monday/ })).not.toBeChecked();
  });
  it('will not save an end before the start, and says which day', async () => {
    const user = userEvent.setup(); render(<SchedulePanel api={apiFor()} facilityId="f1" />); await screen.findByText(/No hours set/);
    await user.click(screen.getByRole('checkbox', { name: /Friday/ })); await user.clear(screen.getByLabelText('to', { selector: '#sch-e-5' })); await user.type(screen.getByLabelText('to', { selector: '#sch-e-5' }), '08:00');
    expect(screen.getByText(/Friday: the end must be after the start/)).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Save hours' })).toBeDisabled();
  });
  it('shows the server message when the hours cannot be saved or loaded', async () => {
    const user = userEvent.setup(); const api = apiFor([], { setSchedule: vi.fn().mockRejectedValue(new Error('Only a doctor has working hours.')) }); render(<SchedulePanel api={api} facilityId="f1" />);
    await screen.findByText(/No hours set/); await user.click(screen.getByRole('checkbox', { name: /Monday/ })); await user.click(screen.getByRole('button', { name: 'Save hours' })); expect(await screen.findByText('Only a doctor has working hours.')).toBeInTheDocument();
    render(<SchedulePanel api={apiFor([], { getSchedule: vi.fn().mockRejectedValue(new Error('The list could not be loaded.')) })} facilityId="f1" />); expect(await screen.findByText('The list could not be loaded.')).toBeInTheDocument();
  });
});
