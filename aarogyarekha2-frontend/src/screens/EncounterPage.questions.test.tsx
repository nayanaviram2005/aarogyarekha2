import { render, screen, waitFor } from '@testing-library/react';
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

interface Q { code: string; text: string; pick?: number; anchored?: boolean; reason?: string; rule?: { id: string; tier: 1 | 2 | 3; label: string; source: string } }
const mkSummary = (qs: Q[], x: { log?: { layer: string; ruleId: string; tier: number; detail: string }[]; pregnant?: boolean; assignedTo?: string; classifiedOn?: string } = {}) => ({
  encounter: { id: 'e1', patient_id: 'p1', facility_id: 'f1', status: 'submitted', scenario: 'opd_queue', language: 'en', chief_complaint_original: 'cough', chief_complaint_translated: null, submitted_at: '2026-11-04T09:00:00Z', closed_at: null, created_at: '2026-11-04T09:00:00Z', updated_at: '2026-11-04T09:00:00Z' },
  patient: { id: 'p1', public_ref: 'AR-1', full_name: 'Test Patient', sex: 'male', birth_date: '1990-01-01', age_years_reported: null, preferred_language: 'en', phone: null, village: null },
  symptoms: [], vitals: [], triageContext: x.pregnant ? { pregnant: true } : {},
  assessment: { id: 'a1', version: 1, created_at: '2026-11-04T09:01:00Z', urgency_code: 'green', signals: [], note: { tier: 4, potentialTier: 2, questionsFrom: 'embedding', ...(x.classifiedOn ? { classifiedOn: x.classifiedOn } : {}), missing: qs.map(q => ({ code: q.code, label: `Not yet assessed: ${q.text}`, potentialTier: 2, ...(q.pick != null ? { pick: q.pick } : {}), ...(q.anchored ? { anchored: true } : {}), ...(q.reason ? { reason: q.reason } : {}), ...(q.rule ? { rule: q.rule } : {}) })), log: x.log ?? [], winning: { layer: 'default', ruleId: 'DEFAULT', tier: 4, detail: '', source: '', why: '' }, news2: { applicable: false, score: null }, vulnerable: false, insufficientData: false, ruleSet: { name: 'aarogyarekha-layered', version: '1.0.0', status: 'draft', hash: 'abc' } } },
  followUps: qs.map(q => ({ field_code: q.code, question_text: q.text, status: 'open', answer_text: null })),
  queue: { urgency_code: 'green', status: 'waiting', entered_at: '2026-11-04T09:01:00Z', ...(x.assignedTo ? { assigned_to: x.assignedTo } : {}) },
  consentActive: true, reviews: [],
});

type Fn = ReturnType<typeof vi.fn>;
let api: { summary: Fn; translateQuestions: Fn };
const setup = async (qs: Q[], x: Parameters<typeof mkSummary>[1] = {}, wait: string | null = qs[0]?.text ?? null) => {
  api = { summary: vi.fn().mockResolvedValue(mkSummary(qs, x)), translateQuestions: vi.fn().mockImplementation(async (_id: string, texts: string[]) => ({ translations: texts.map(t => `HI:${t}`), provider: 'google', model: 'translation-v2', machineTranslation: true })) };
  h.api = api; h.refresh.mockReset().mockResolvedValue(undefined);
  const { EncounterPage } = await import('./EncounterPage');
  render(<MemoryRouter initialEntries={['/encounters/e1']}><Routes><Route path="/encounters/:id" element={<EncounterPage />} /></Routes></MemoryRouter>);
  if (wait) await screen.findByText(wait);
};
beforeEach(() => { vi.resetModules(); });

describe('questions on the encounter page', () => {
  it('shows the first four picked questions and keeps the rest behind a button', async () => {
    const qs: Q[] = Array.from({ length: 7 }, (_, i) => ({ code: `sign.q${i}`, text: `Question number ${i}?`, pick: i }));
    await setup(qs);
    for (let i = 0; i < 4; i++) expect(screen.getByText(`Question number ${i}?`)).toBeInTheDocument();
    for (let i = 4; i < 7; i++) expect(screen.queryByText(`Question number ${i}?`)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show 3 more questions' }));
    for (let i = 4; i < 7; i++) expect(screen.getByText(`Question number ${i}?`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show fewer questions' })).toBeInTheDocument();
  });

  it('shows why a question was asked and the triage rule behind it', async () => {
    await setup([{ code: 'sign.chest_pain', text: 'Does the patient have chest pain?', pick: 0, reason: 'Closely matches what the patient described.', rule: { id: 'PROP-C1', tier: 2, label: 'Chest pain', source: 'Local addition' } }]);
    expect(screen.getByText(/Why asked: Closely matches what the patient described\./)).toBeInTheDocument();
    expect(screen.getByText(/Triage rule PROP-C1: a Yes gives very urgent priority\. Source: Local addition/)).toBeInTheDocument();
  });

  it('translates a generated question that has no stored translation, and labels it as a machine translation', async () => {
    await setup([{ code: 'sign.chest_pain', text: 'Does the patient have chest pain?', pick: 0 }, { code: 'ai.fifth', text: 'Has the cough changed since last week?', pick: 1 }]);
    await userEvent.selectOptions(screen.getByLabelText('Show questions also in'), 'hi');
    await waitFor(() => expect(api.translateQuestions).toHaveBeenCalledWith('e1', ['Has the cough changed since last week?'], 'hi'));
    expect(await screen.findByText('HI:Has the cough changed since last week?')).toBeInTheDocument();
    expect(screen.getAllByText(/Machine translation, not verified/)).toHaveLength(1);
  });

  it('does not ask the service again for the same questions, and does nothing in English', async () => {
    await setup([{ code: 'ai.fifth', text: 'Has the cough changed since last week?', pick: 0 }]);
    expect(api.translateQuestions).not.toHaveBeenCalled();
    await userEvent.selectOptions(screen.getByLabelText('Show questions also in'), 'hi');
    await screen.findByText('HI:Has the cough changed since last week?');
    await userEvent.selectOptions(screen.getByLabelText('Show questions also in'), 'en');
    await userEvent.selectOptions(screen.getByLabelText('Show questions also in'), 'hi');
    await screen.findByText('HI:Has the cough changed since last week?');
    expect(api.translateQuestions).toHaveBeenCalledTimes(1);
  });

  it('keeps showing the English question when the translation fails', async () => {
    await setup([{ code: 'ai.fifth', text: 'Has the cough changed since last week?', pick: 0 }]);
    api.translateQuestions.mockRejectedValueOnce(new Error('not set up'));
    await userEvent.selectOptions(screen.getByLabelText('Show questions also in'), 'hi');
    await waitFor(() => expect(api.translateQuestions).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Has the cough changed since last week?')).toBeInTheDocument(); expect(screen.queryByText(/Machine translation/)).toBeNull();
  });
});

describe('the anchored fifth question on the encounter page', () => {
  const plain = (n: number): Q[] => Array.from({ length: n }, (_, i) => ({ code: `sign.q${i}`, text: `Question number ${i}?`, pick: i }));
  const tailored: Q = { code: 'sign.chest_pain', text: 'Has the patient felt a tight chest while coughing?', pick: 4, anchored: true, rule: { id: 'PROP-C1', tier: 2, label: 'Chest pain', source: 'Local addition' } };

  it('is shown after the four, even when it comes first in the list and others are folded away', async () => {
    await setup([tailored, ...plain(6)]);
    const asked = screen.getAllByRole('listitem').map(li => li.textContent ?? '');
    expect(asked.findIndex(t => t.includes('Question number 3?'))).toBeLessThan(asked.findIndex(t => t.includes('tight chest')));
    expect(asked[asked.length - 1]).toContain('tight chest');
    expect(screen.queryByText('Question number 4?')).toBeNull(); expect(screen.getByRole('button', { name: 'Show 2 more questions' })).toBeInTheDocument();
  });
  it('says it was worded for this patient, and names the approved rule behind it', async () => {
    await setup([...plain(4), tailored]);
    expect(screen.getByText(/Worded for this patient/)).toBeInTheDocument();
    expect(screen.getByText(/Triage rule PROP-C1: a Yes gives very urgent priority/)).toBeInTheDocument();
  });
  it('is translated by the translation service, not by the stored text of the rule it is tied to', async () => {
    await setup([...plain(4), tailored]);
    await userEvent.selectOptions(screen.getByLabelText('Show questions also in'), 'hi');
    await waitFor(() => expect(api.translateQuestions).toHaveBeenCalledWith('e1', expect.arrayContaining(['Has the patient felt a tight chest while coughing?']), 'hi'));
    expect(await screen.findByText('HI:Has the patient felt a tight chest while coughing?')).toBeInTheDocument();
    expect(screen.queryByText(/क्या मरीज़ को सीने में दर्द/)).toBeNull();
    expect(screen.getAllByText(/Machine translation, not verified/).length).toBeGreaterThanOrEqual(1);
  });
  it('an ordinary question keeps its stored translation and is not sent out', async () => {
    await setup([{ code: 'sign.chest_pain', text: 'Does the patient have chest pain?', pick: 0 }]);
    await userEvent.selectOptions(screen.getByLabelText('Show questions also in'), 'hi');
    await waitFor(() => expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0));
    expect(api.translateQuestions).not.toHaveBeenCalled(); expect(screen.queryByText(/Machine translation/)).toBeNull();
  });
});
