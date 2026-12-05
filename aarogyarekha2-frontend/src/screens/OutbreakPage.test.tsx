import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, OutbreakAlertView, OutbreakSignals, OutbreakTestRun } from '../lib/types';

const h = vi.hoisted(() => ({ api: null as unknown }));
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ api: h.api, user: { id: 'u' } }) }));
vi.mock('./queueContext', () => ({ useQueue: () => ({ entries: [], loading: false, refresh: vi.fn() }) }));
vi.mock('./QueuePane', () => ({ QueuePane: () => null }));
import { OutbreakPage } from './OutbreakPage';

const alert = (over: Partial<OutbreakAlertView> = {}): OutbreakAlertView => ({
  key: 'diarrhoeal|kantapada', syndrome: 'diarrhoeal', label: 'Diarrhoea and vomiting', area: 'Kantapada', level: 'possible_outbreak', cases: 20, last48h: 9, previousWindow: 2,
  firstSeen: '2026-11-06T08:00:00Z', lastSeen: '2026-11-12T08:00:00Z', byDay: [{ date: '2026-11-11', cases: 4 }, { date: '2026-11-12', cases: 9 }],
  ages: { under5: 3, age5to17: 4, age18to59: 10, age60plus: 3, unknown: 0 }, sexes: { female: 10, male: 10, other: 0, unknown: 0 }, alsoIn: ['Nuagaon'],
  possibleCauses: ['Contaminated drinking water or food', 'Cholera'], suggestedSteps: ['Check the water source the cases share'], reason: '20 cases in the window, at or above 8', ...over,
});
const signals = (alerts: OutbreakAlertView[] = [alert()]): OutbreakSignals => ({ generatedAt: '2026-11-12T10:00:00Z', windowDays: 7, casesInWindow: 31, classified: 24, unplaced: 2, alerts, thresholds: { watch: 3, cluster: 5, outbreak: 8, fastRise: 3 } });
const run = (over: Partial<OutbreakTestRun> = {}): OutbreakTestRun => ({
  note: 'x', passed: true, result: signals([alert({ key: 't1' })]),
  cases: [{ id: 'test-01', text: 'watery loose motions since morning', language: 'en', village: 'Kantapada', ageYears: 4, sex: 'female', hoursAgo: 6 }, { id: 'test-02', text: 'ଝାଡ଼ା ଓ ବାନ୍ତି', language: 'or', village: 'Kantapada', ageYears: 30, sex: 'male', hoursAgo: 9 }],
  checks: [{ syndrome: 'diarrhoeal', area: 'Kantapada', expected: 'possible_outbreak', got: 'possible_outbreak', why: '20 cases', ok: true }], extra: [], ...over,
});
const mk = (over: Record<string, unknown> = {}) => ({ outbreakSignals: vi.fn().mockResolvedValue(signals()), outbreakTest: vi.fn().mockResolvedValue(run()), ...over }) as unknown as Api & Record<string, ReturnType<typeof vi.fn>>;
const view = () => render(<MemoryRouter><OutbreakPage /></MemoryRouter>);

beforeEach(() => { h.api = mk(); });

describe('Outbreak watch', () => {
  it('shows each signal with its level, counts and next steps, and says it is not a diagnosis', async () => {
    view();
    expect(await screen.findByRole('region', { name: /Possible outbreak: Diarrhoea and vomiting in Kantapada/ })).toBeTruthy();
    expect(screen.getByText('20 cases')).toBeTruthy(); expect(screen.getByText(/Check the water source/)).toBeTruthy(); expect(screen.getByText(/Nuagaon/)).toBeTruthy();
    expect(screen.getByText(/not a diagnosis/i)).toBeTruthy();
    expect(screen.getByText(/2 had no village or PIN code/)).toBeTruthy();
  });
  it('says plainly when there is nothing', async () => {
    h.api = mk({ outbreakSignals: vi.fn().mockResolvedValue(signals([])) }); view();
    expect(await screen.findByText(/No clusters found in the last 7 days/)).toBeTruthy();
  });
  it('asks again for a longer look back', async () => {
    const a = mk(); h.api = a; view(); await screen.findByRole('region', { name: /Kantapada/ });
    await userEvent.selectOptions(screen.getByLabelText('Look back'), '14');
    await waitFor(() => expect(a.outbreakSignals).toHaveBeenLastCalledWith(14));
  });
  it('shows a load failure', async () => {
    h.api = mk({ outbreakSignals: vi.fn().mockRejectedValue(new Error('Cases could not be loaded. Try again.')) }); view();
    expect(await screen.findByText('Cases could not be loaded. Try again.')).toBeTruthy();
  });
});

describe('Test with 50 sample cases', () => {
  it('runs the test, shows pass and the sample complaints', async () => {
    const a = mk(); h.api = a; view();
    await userEvent.click(await screen.findByRole('button', { name: 'Run test' }));
    expect(await screen.findByText('Test passed')).toBeTruthy();
    expect(a.outbreakTest).toHaveBeenCalledTimes(1);
    expect(screen.getByText('1 of 1 expected results matched.')).toBeTruthy();
    expect(screen.getByText('watery loose motions since morning')).toBeTruthy(); expect(screen.getByText('Odia')).toBeTruthy();
  });
  it('shows a failed check and an unexpected alert', async () => {
    h.api = mk({ outbreakTest: vi.fn().mockResolvedValue(run({ passed: false, checks: [{ syndrome: 'jaundice', area: 'Kantapada', expected: 'watch', got: null, why: '4 cases', ok: false }], extra: [{ syndrome: 'red_eye', area: 'Balia', got: 'watch' }] })) }); view();
    await userEvent.click(await screen.findByRole('button', { name: 'Run test' }));
    expect(await screen.findByText('Test failed')).toBeTruthy();
    expect(screen.getByText(/0 of 1 expected results matched, and 1 unexpected alert appeared/)).toBeTruthy();
  });
  it('shows an error if the test cannot run', async () => {
    h.api = mk({ outbreakTest: vi.fn().mockRejectedValue(new Error('Too many requests. Wait a minute and try again.')) }); view();
    await userEvent.click(await screen.findByRole('button', { name: 'Run test' }));
    expect(await screen.findByText('Too many requests. Wait a minute and try again.')).toBeTruthy();
  });
});
