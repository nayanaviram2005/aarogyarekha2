import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Api, DoctorLoad, EncounterSummary } from '../lib/types';
import { HandoffPanel } from './HandoffPanel';

const doc = (name: string, over: Partial<DoctorLoad['open']> = {}, onDuty = true, role = 'doctor'): DoctorLoad => {
  const open = { red: 0, orange: 0, yellow: 0, green: 0, ...over }; return { userId: `id-${name}`, name, role, onDuty, open: { ...open, total: open.red + open.orange + open.yellow + open.green } };
};
const waiting = { urgency_code: 'orange', status: 'waiting', entered_at: '2026-11-05T05:00:00Z' };
const summary = (over: { status?: string; queue?: object | null } = {}) => ({ encounter: { id: 'e1', facility_id: 'f1', status: over.status ?? 'submitted' }, queue: over.queue === undefined ? waiting : over.queue }) as unknown as EncounterSummary;
const apiMock = (over: Record<string, unknown> = {}) => ({ handOff: vi.fn().mockResolvedValue(undefined), completeVisit: vi.fn().mockResolvedValue({}), ...over }) as unknown as Api & { handOff: ReturnType<typeof vi.fn>; completeVisit: ReturnType<typeof vi.fn> };
const dir = (doctors: DoctorLoad[] | null, error: string | null = null) => ({ doctors, error, reload: vi.fn().mockResolvedValue(undefined) });
const view = (p: { api?: Api; s?: EncounterSummary; signed?: boolean; directory?: ReturnType<typeof dir>; changed?: () => void }) => render(<HandoffPanel api={p.api ?? apiMock()} summary={p.s ?? summary()} signedOff={p.signed ?? true} onChanged={p.changed ?? (() => undefined)} directory={p.directory ?? dir([doc('Dr Rao', { red: 1 }), doc('Dr Sen', { green: 1 })])} withoutDoctor={<p>Nurse completes the visit</p>} />);

describe('HandoffPanel', () => {
  it('lists the doctors with their load, suggests the one with the fewest urgent patients, and sends to the choice', async () => {
    const api = apiMock(); const changed = vi.fn(); const user = userEvent.setup(); view({ api, changed });
    expect(screen.getByText('1 waiting: 1 Immediate')).toBeInTheDocument(); expect(screen.getByText('1 waiting: 1 Routine')).toBeInTheDocument(); expect(screen.getAllByText('Fewest urgent patients')).toHaveLength(1);
    expect(screen.getByRole('radio', { name: /Dr Sen/ })).toBeChecked(); expect(screen.getByRole('button', { name: 'Send to Dr Sen' })).toBeEnabled();
    await user.click(screen.getByRole('radio', { name: /Dr Rao/ })); await user.click(screen.getByRole('button', { name: 'Send to Dr Rao' }));
    await waitFor(() => expect(api.handOff).toHaveBeenCalledWith('e1', 'id-Dr Rao')); expect(changed).toHaveBeenCalled();
  });
  it('shows an off-duty doctor but will not let the nurse choose one, and says when nobody is on duty', () => {
    view({ directory: dir([doc('Dr Rao', {}, false), doc('Dr Sen', {}, false)]) });
    expect(screen.getAllByText('Off duty')).toHaveLength(2); expect(screen.getByRole('radio', { name: /Dr Rao/ })).toBeDisabled(); expect(screen.getByText('No doctor is on duty')).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Choose a doctor' })).toBeDisabled();
  });
  it('marks a medical officer as one', () => { view({ directory: dir([doc('Dr Mishra', {}, true, 'medical_officer')]) }); expect(screen.getByText(/medical officer/)).toBeInTheDocument(); });
  it('asks for the sign-off first and offers no sending until then', () => {
    view({ signed: false }); expect(screen.getByText('Sign off the priority first. Then choose a doctor.')).toBeInTheDocument(); expect(screen.queryByRole('button', { name: /^Send to/ })).toBeNull();
  });
  it('shows who the patient is with, and moves them to another doctor only when chosen', async () => {
    const api = apiMock(); const user = userEvent.setup();
    view({ api, s: summary({ queue: { ...waiting, assigned_doctor: 'id-Dr Rao', handed_off_at: '2026-11-05T05:10:00Z' } }) });
    expect(screen.getAllByText(/With Dr Rao/).length).toBeGreaterThan(0); expect(screen.getByText('Current')).toBeInTheDocument(); expect(screen.getByRole('radio', { name: /Dr Rao/ })).toBeChecked(); expect(screen.getByRole('button', { name: 'Move to Dr Rao' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /Dr Sen/ })); await user.click(screen.getByRole('button', { name: 'Move to Dr Sen' })); await waitFor(() => expect(api.handOff).toHaveBeenCalledWith('e1', 'id-Dr Sen'));
  });
  it('once a doctor is seeing the patient there is nothing to choose', () => {
    view({ s: summary({ queue: { ...waiting, status: 'in_review', assigned_doctor: 'id-Dr Rao', assigned_to: 'id-Dr Rao' } }) });
    expect(screen.getByText('Dr Rao is seeing this patient.')).toBeInTheDocument(); expect(screen.queryByRole('radio')).toBeNull(); expect(screen.queryByRole('button', { name: /left without waiting/ })).toBeNull();
  });
  it('falls back to the nurse visit panel where the facility has no doctor', () => { view({ directory: dir([]) }); expect(screen.getByText('Nurse completes the visit')).toBeInTheDocument(); });
  it('says so, in the server words, when sending fails, and reloads the doctors', async () => {
    const api = apiMock({ handOff: vi.fn().mockRejectedValue(new Error('That doctor is off duty. Choose another doctor.')) }); const d = dir([doc('Dr Rao')]); const user = userEvent.setup();
    view({ api, directory: d }); await user.click(screen.getByRole('button', { name: 'Send to Dr Rao' }));
    expect(await screen.findByText('That doctor is off duty. Choose another doctor.')).toBeInTheDocument(); expect(d.reload).toHaveBeenCalled();
  });
  it('records that a patient left, after asking', async () => {
    const api = apiMock(); const user = userEvent.setup(); view({ api });
    await user.click(screen.getByRole('button', { name: 'Patient left without waiting' })); expect(api.completeVisit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Yes, record it' })); await waitFor(() => expect(api.completeVisit).toHaveBeenCalledWith('e1', 'did_not_wait'));
  });
  it('can try again when the doctors could not be loaded, and shows a finished visit as finished', async () => {
    const d = dir(null, 'The list could not be loaded.'); const user = userEvent.setup(); const { unmount } = view({ directory: d });
    await user.click(screen.getByRole('button', { name: 'Try again' })); expect(d.reload).toHaveBeenCalled(); unmount();
    view({ s: summary({ status: 'closed' }) }); expect(screen.getByText('Visit completed')).toBeInTheDocument();
  });
});
