import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Api, DoctorLoad } from '../lib/types';
import { suggestionReason } from '../lib/roles';
import { DoctorLoadBars, DoctorLoadChart, loadBarRows } from './DoctorLoadBars';

const doc = (name: string, open: Partial<DoctorLoad['open']> = {}, onDuty = true): DoctorLoad => { const o = { red: 0, orange: 0, yellow: 0, green: 0, ...open }; return { userId: `id-${name}`, name, role: 'doctor', onDuty, open: { ...o, total: o.red + o.orange + o.yellow + o.green } }; };

describe('loadBarRows', () => {
  it('sizes every segment against the busiest doctor', () => {
    const rows = loadBarRows([doc('A', { red: 2, green: 2 }), doc('B', { orange: 1 })]);
    expect(rows[0]!.segs.find(s => s.key === 'red')!.pct).toBe(50); expect(rows[1]!.segs.find(s => s.key === 'orange')!.pct).toBe(25); expect(rows[1]!.total).toBe(1);
  });
  it('copes with nobody waiting', () => { expect(loadBarRows([doc('A')])[0]!.segs.every(s => s.pct === 0)).toBe(true); });
});

describe('DoctorLoadChart', () => {
  it('names each doctor with the load in words, marks you, the suggested one, and off duty', () => {
    render(<DoctorLoadChart doctors={[doc('Rao', { red: 1 }), doc('Sen'), doc('Pal', {}, false)]} selfId="id-Rao" suggestedId="id-Sen" />);
    expect(screen.getByRole('img', { name: 'Rao: 1 waiting: 1 Immediate' })).toBeInTheDocument(); expect(screen.getByRole('img', { name: 'Sen: No one waiting' })).toBeInTheDocument();
    expect(screen.getByText('(you)')).toBeInTheDocument(); expect(screen.getByText('Fewest urgent')).toBeInTheDocument(); expect(screen.getByText(/off duty/)).toBeInTheDocument();
  });
  it('says plainly when there are no doctors', () => { render(<DoctorLoadChart doctors={[]} />); expect(screen.getByText(/No doctors are set up/)).toBeInTheDocument(); });
});

describe('DoctorLoadBars', () => {
  it('loads the doctors for the facility and refreshes on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const doctors = vi.fn().mockResolvedValue([doc('Rao', { orange: 2 })]); const api = { doctors } as unknown as Api;
    render(<DoctorLoadBars api={api} facilityId="f1" pollMs={1000} />);
    await waitFor(() => expect(screen.getByRole('img', { name: 'Rao: 2 waiting: 2 Very urgent' })).toBeInTheDocument()); expect(doctors).toHaveBeenCalledWith('f1');
    await vi.advanceTimersByTimeAsync(1100); await waitFor(() => expect(doctors.mock.calls.length).toBeGreaterThan(1));
    vi.useRealTimers();
  });
  it('shows the server message when the load cannot be fetched', async () => {
    const api = { doctors: vi.fn().mockRejectedValue(new Error('Doctors could not be loaded.')) } as unknown as Api;
    render(<DoctorLoadBars api={api} facilityId="f1" />); expect(await screen.findByText(/Doctors could not be loaded/)).toBeInTheDocument();
  });
});

describe('suggestionReason', () => {
  it('compares the suggested doctor with the next lightest', () => {
    const a = doc('Sen'); const b = doc('Rao', { red: 1 });
    expect(suggestionReason([a, b], a)).toBe('Sen has the lightest load (no one waiting). Next lightest is Rao (1 waiting: 1 Immediate).');
  });
  it('handles a lone doctor, a tie, and nobody', () => {
    const a = doc('Sen'); expect(suggestionReason([a, doc('Off', {}, false)], a)).toBe('Sen is the only doctor on duty.');
    expect(suggestionReason([doc('Amy'), doc('Ben')], doc('Amy'))).toContain('same load'); expect(suggestionReason([], null)).toBeNull();
  });
});
