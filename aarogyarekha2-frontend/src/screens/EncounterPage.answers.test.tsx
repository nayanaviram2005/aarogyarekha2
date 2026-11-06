import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ api: null as unknown, refresh: vi.fn() }));
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ api: h.api }) }));
vi.mock('./queueContext', () => ({ useQueue: () => ({ entries: [], loading: false, error: null, generatedAt: null, refresh: h.refresh }) }));
vi.mock('./PaneFrame', () => ({ PaneFrame: ({ center }: { center: React.ReactNode }) => <div>{center}</div> }));
vi.mock('./meContext', () => ({ useMe: () => ({ memberships: [{ facilityId: 'f1', role: 'nurse' }] }), canReviewAt: () => false, canWriteDoctorNoteAt: () => false, asksConsent: () => false }));
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (k: string) => k, lang: 'en' }) }));
for (const name of ['ReviewPanel', 'ReferralPanel', 'DocumentsPanel', 'TranslateBar', 'Timeline', 'TextHints', 'HistoryPanel', 'MeasurementForm', 'DoctorNotesPanel', 'NotesPanel', 'ScenarioChecklist', 'TrendPanel', 'FollowupsPanel', 'VoiceInput', 'AiOpinion', 'CaseSummary', 'VisitPanel', 'ReportDetails', 'RecordContextPanel', 'LabTrendsPanel', 'HandoverButton', 'VoiceWalkthrough', 'ConsentForm']) {
  vi.doMock(`../components/${name}`, () => ({ [name]: () => null }));
}
vi.doMock('../components/DecisionTable', () => ({ DecisionTable: () => null, ruleName: () => 'Default rule' }));
vi.doMock('../components/ConsentForm', () => ({ ConsentForm: () => null }));

const mkSummary = (open: { code: string; text: string }[]) => ({
  encounter: { id: 'e1', patient_id: 'p1', facility_id: 'f1', status: 'submitted', scenario: 'opd_queue', language: 'en', chief_complaint_original: 'bloodshot eyes and headache', chief_complaint_translated: null, submitted_at: '2026-11-04T09:00:00Z', closed_at: null, created_at: '2026-11-04T09:00:00Z', updated_at: '2026-11-04T09:00:00Z' },
  patient: { id: 'p1', public_ref: 'AR-1', full_name: 'Test Patient', sex: 'male', birth_date: '1990-01-01', age_years_reported: null, preferred_language: 'en', phone: null, village: null },
  symptoms: [], vitals: [], triageContext: {},
  assessment: { id: 'a1', version: 1, created_at: '2026-11-04T09:01:00Z', urgency_code: 'green', signals: [], note: { tier: 4, potentialTier: 2, missing: open.map(o => ({ code: o.code, label: `Not yet assessed: ${o.text}`, potentialTier: 2 })), log: [], winning: { layer: 'default', ruleId: 'DEFAULT', tier: 4, detail: '', source: '', why: '' }, news2: { applicable: false, score: null }, vulnerable: false, insufficientData: false, ruleSet: { name: 'aarogyarekha-layered', version: '0.3.0', status: 'draft', hash: 'abc' } } },
  followUps: open.map(o => ({ field_code: o.code, question_text: o.text, status: 'open', answer_text: null })),
  queue: { urgency_code: 'green', status: 'waiting', entered_at: '2026-11-04T09:01:00Z' },
  consentActive: true, reviews: [],
});

const FIRST = [{ code: 'sign.worst_headache_sudden', text: 'Did the headache come on suddenly?' }, { code: 'sign.sudden_vision_change', text: 'Did the vision suddenly change?' }];
const NEXT = [{ code: 'sign.sudden_vision_change', text: 'Did the vision suddenly change?' }];

let release: () => void = () => {};
type Fn = ReturnType<typeof vi.fn>;
let api: { summary: Fn; saveInputs: Fn; addVital: Fn; assess: Fn };

beforeEach(() => {
  const gate = new Promise<void>(r => { release = r; });
  api = {
    summary: vi.fn().mockResolvedValueOnce(mkSummary(FIRST)).mockResolvedValue(mkSummary(NEXT)),
    saveInputs: vi.fn().mockResolvedValue({}), addVital: vi.fn().mockResolvedValue({}),
    assess: vi.fn().mockImplementation(async () => { await gate; return { aiOpinion: { status: 'unavailable' } }; }),
  };
  h.api = api; h.refresh.mockReset().mockResolvedValue(undefined);
});

async function renderPage() {
  const { EncounterPage } = await import('./EncounterPage');
  render(<MemoryRouter initialEntries={['/encounters/e1']}><Routes><Route path="/encounters/:id" element={<EncounterPage />} /></Routes></MemoryRouter>);
  await screen.findByText('Did the headache come on suddenly?');
}
const group = (q: string) => screen.getByText(q).closest('li')!;

describe('submitting answers on the encounter page', () => {
  it('keeps the chosen answers on screen and locked while the patient is assessed again', async () => {
    await renderPage();
    await userEvent.click(within(group('Did the headache come on suddenly?')).getByRole('button', { name: 'No' }));
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    await waitFor(() => expect(api.assess).toHaveBeenCalledTimes(1));
    expect(api.saveInputs).toHaveBeenCalledWith('e1', { signs: { worst_headache_sudden: false } });

    const no = within(group('Did the headache come on suddenly?')).getByRole('button', { name: 'No' });
    expect(no).toHaveAttribute('aria-pressed', 'true'); expect(no).toBeDisabled();
    expect(within(group('Did the vision suddenly change?')).getByRole('button', { name: 'Yes' })).toBeDisabled();
    expect(screen.getByText(/Your answers are saved\. Checking the priority again/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assessing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    release();
  });

  it('then shows the new list, with nothing left selected and no answered question repeated', async () => {
    await renderPage();
    await userEvent.click(within(group('Did the headache come on suddenly?')).getByRole('button', { name: 'No' }));
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    await waitFor(() => expect(api.assess).toHaveBeenCalled());
    release();
    await waitFor(() => expect(screen.queryByText('Did the headache come on suddenly?')).not.toBeInTheDocument());
    expect(screen.getByText('Did the vision suddenly change?')).toBeInTheDocument();
    const only = within(group('Did the vision suddenly change?'));
    expect(only.getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'false'); expect(only.getByRole('button', { name: 'No' })).toHaveAttribute('aria-pressed', 'false');
    expect(only.getByRole('button', { name: 'Yes' })).toBeEnabled();
    expect(api.summary.mock.calls.length).toBeGreaterThanOrEqual(2); expect(api.saveInputs).toHaveBeenCalledTimes(1);
  });

  it('if the assessment fails the answers stay selected so nothing has to be re-entered', async () => {
    api.assess.mockReset().mockRejectedValue(new Error('The assessment could not be completed. Try again.'));
    await renderPage();
    await userEvent.click(within(group('Did the headache come on suddenly?')).getByRole('button', { name: 'Yes' }));
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByText(/The assessment could not be completed/)).toBeInTheDocument();
    expect(within(group('Did the headache come on suddenly?')).getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group('Did the headache come on suddenly?')).getByRole('button', { name: 'Yes' })).toBeEnabled();
  });

  it('the answers can still be changed before submitting', async () => {
    await renderPage();
    const q = within(group('Did the headache come on suddenly?'));
    await userEvent.click(q.getByRole('button', { name: 'Yes' })); await userEvent.click(q.getByRole('button', { name: 'No' }));
    expect(q.getByRole('button', { name: 'No' })).toHaveAttribute('aria-pressed', 'true'); expect(q.getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/1 answer chosen, not yet submitted/)).toBeInTheDocument();
    release();
  });
});
