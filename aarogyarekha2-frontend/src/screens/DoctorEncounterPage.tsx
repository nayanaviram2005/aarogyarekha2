import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { AiOpinion } from '../components/AiOpinion';
import { CaseSummary } from '../components/CaseSummary';
import { DecisionTable, ruleName } from '../components/DecisionTable';
import { DoctorNotesPanel } from '../components/DoctorNotesPanel';
import { Fold } from '../components/Fold';
import { FollowupsPanel } from '../components/FollowupsPanel';
import { HandoverButton } from '../components/HandoverButton';
import { HistoryPanel } from '../components/HistoryPanel';
import { LabTrendsPanel } from '../components/LabTrendsPanel';
import { NotesPanel } from '../components/NotesPanel';
import { UrgencyPlate } from '../components/Plate';
import { Banner, Provenance } from '../components/Provenance';
import { RecordContextPanel } from '../components/RecordContextPanel';
import { ReferralPanel } from '../components/ReferralPanel';
import { ReportDetails } from '../components/ReportDetails';
import { ReviewPanel } from '../components/ReviewPanel';
import { Timeline } from '../components/Timeline';
import { TrendPanel } from '../components/TrendPanel';
import { VisitPanel } from '../components/VisitPanel';
import { ageSex, formatTime, languageLabel, scenarioLabel, TIER_WORD, tierOfUrgency, latestVitals, vitalLabel, vitalUnit } from '../lib/format';
import { pushRecent } from '../lib/recentPatients';
import type { EncounterSummary, UrgencyCode } from '../lib/types';
import { DoctorQueuePane } from './DoctorQueuePane';
import { PaneFrame } from './PaneFrame';
import { isDoctorAt } from '../lib/roles';
import { useMe } from './meContext';
import { useQueue } from './queueContext';
import { reviewSentence } from './EncounterPage';

export function DoctorEncounterPage() {
  const { id } = useParams();
  const { api } = useAuth();
  const queue = useQueue();
  const [summary, setSummary] = useState<EncounterSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!api || !id) return;
    try { setSummary(await api.summary(id)); setError(null); }
    catch (e) { setSummary(null); setError((e as Error).message); }
    finally { setLoading(false); }
  }, [api, id]);
  useEffect(() => { setLoading(true); setSummary(null); void load(); }, [load]);
  useEffect(() => { if (summary) pushRecent(sessionStorage, { encounterId: summary.encounter.id, ref: summary.patient.public_ref }); }, [summary?.encounter.id]);
  const changed = useCallback(async () => { await Promise.all([load(), queue.refresh()]); }, [load, queue]);

  const center = loading ? <p className="muted" role="status">Loading…</p>
    : error ? <Banner kind="error" title="Cannot open this record">{error}</Banner>
    : summary ? <DoctorWorkspace summary={summary} onChanged={changed} />
    : null;
  return <PaneFrame startOn="note" resetKey={id} queueLabel="My patients" queue={open => <DoctorQueuePane onOpen={open} />} center={center} context={summary ? <DoctorContext summary={summary} /> : null} />;
}

function DoctorWorkspace({ summary: s, onChanged }: { summary: EncounterSummary; onChanged: () => Promise<void> }) {
  const { api } = useAuth();
  const me = useMe();
  const a = s.assessment;
  const lang = s.encounter.language;
  const facility = s.encounter.facility_id;
  const doctorHere = isDoctorAt(me, facility);
  const effUrgency = (s.queue?.urgency_code ?? a?.urgency_code ?? null) as UrgencyCode | null;
  const effTier = tierOfUrgency(effUrgency);
  const isReview = (r: { action: string }) => r.action === 'approve' || r.action === 'override_urgency';
  const forCurrent = a ? s.reviews.filter(r => r.assessment_id === a.id && isReview(r)) : [];
  const currentReview = forCurrent[forCurrent.length - 1] ?? null;
  const changedByReviewer = !!a && !!effUrgency && effUrgency !== a.urgency_code;
  const open = !['closed', 'referred', 'cancelled'].includes(s.encounter.status);
  const vitals = latestVitals(s.vitals);
  const assignedElsewhere = !!s.queue?.assigned_doctor && s.queue.assigned_doctor !== me?.userId;
  const refresh = async () => { await onChanged(); };

  return (
    <>
      <header>
        <h2>{s.patient.full_name}</h2>
        <p className="muted small">{s.patient.public_ref} · {ageSex(s.patient)} · {languageLabel(s.patient.preferred_language)} · {scenarioLabel(s.encounter.scenario)}</p>
        <p lang={lang} style={{ marginTop: 8, fontSize: 'var(--fs-16)' }}>{s.encounter.chief_complaint_original ?? <span className="muted">No complaint recorded</span>}</p>
        {s.encounter.chief_complaint_translated && <p className="small muted">In English (machine translation, not verified): {s.encounter.chief_complaint_translated}</p>}
      </header>

      {api && s.consentActive !== false && <RecordContextPanel api={api} encounterId={s.encounter.id} refreshKey={0} />}
      {!open && <Banner kind="info">This visit is {s.encounter.status} and can no longer be changed.</Banner>}
      {assignedElsewhere && open && <Banner kind="warn" title="This patient was sent to another doctor">You can read the record. Ask the nurse to move the patient to you before seeing them.</Banner>}
      {!currentReview && open && <Banner kind="warn" title="The priority has not been signed off">A nurse signs it off first. You can still read the record.</Banner>}

      {a && (
        <Provenance label="Triage assessment" reviewedBy={currentReview ? currentReview.reviewer_name ?? 'a reviewer' : null} reviewedAt={currentReview ? formatTime(currentReview.created_at) : null}>
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <UrgencyPlate tier={effTier ?? a.note.tier} large />
              <span className="muted small">Assessment {a.version} · {formatTime(a.created_at)}</span>
              {a.note.vulnerable && <span className="chip">Priority group: age or pregnancy</span>}
              {changedByReviewer && <span className="chip chip--warn">Changed after the rules · rules said {TIER_WORD[a.note.tier]}</span>}
            </div>
            {changedByReviewer && currentReview?.action === 'override_urgency' && <p className="small">{currentReview.reviewer_name ?? 'A reviewer'} changed it: {currentReview.reason}</p>}
            <div>
              <h4>Why this priority</h4>
              <p>{a.note.winning.ruleId.startsWith('EXT-') && a.note.aiOpinion ? a.note.aiOpinion.reason : a.note.winning.detail}</p>
              <p className="tiny muted">Rule {ruleName(a.note.winning)}</p>
            </div>
            {a.note.aiOpinion && <AiOpinion opinion={a.note.aiOpinion} />}
            {a.note.news2.applicable && a.note.news2.score != null && <p className="small">Early-warning score from vital signs: <strong>{a.note.news2.score}</strong></p>}
            <details><summary className="small strong" style={{ cursor: 'pointer' }}>How this was decided</summary><DecisionTable log={a.note.log} ruleSet={a.note.ruleSet} /></details>
          </>
        </Provenance>
      )}

      {vitals.length > 0 && (
        <section className="block" aria-label="Measurements"><div className="block__head"><h3>Measurements</h3></div>
          <div className="block__body"><dl className="kv">{vitals.map(v => <><dt key={`${v.kind}-t`}>{vitalLabel(v.kind)}</dt><dd key={`${v.kind}-d`}>{String(v.value)} {vitalUnit(v.kind)}</dd></>)}</dl></div></section>
      )}

      {api && open && (
        <section className="block" aria-label="Visit">
          <div className="block__head"><h3>Visit</h3></div>
          <div className="block__body">
            <VisitPanel bare requireCallIn api={api} summary={s} canReview={doctorHere} reviewedCurrent={!!currentReview} onChanged={refresh} />
            <DoctorNotesPanel api={api} encounterId={s.encounter.id} signedOff={!!currentReview} canWrite={doctorHere} disabled={s.consentActive === false} />
          </div>
        </section>
      )}
      {api && !open && <DoctorNotesPanel api={api} encounterId={s.encounter.id} signedOff canWrite={false} />}

      {api && a && open && (
        <Fold title="Change the priority" hint="If the patient looks different to you">
          <ReviewPanel api={api} encounterId={s.encounter.id} patientId={s.patient.id} assessmentId={a.id} rulesUrgency={a.urgency_code} effectiveUrgency={effUrgency ?? a.urgency_code}
            ruleFloor={['floor', 'pregnancy_bp'].includes(a.note.winning.layer)} current={currentReview} reviewerName={me?.displayName ?? null} canReview={doctorHere} changeOnly
            disabled={s.consentActive === false} onDone={() => void refresh()} />
        </Fold>
      )}

      {api && a && (
        <Fold title="Refer to another hospital" hint="Send this patient to a facility with more capability" defaultOpen={s.encounter.status === 'referred'}>
          <ReferralPanel api={api} encounterId={s.encounter.id} patientId={s.patient.id} effectiveUrgency={(effUrgency ?? a.urgency_code) as UrgencyCode}
            signedOff={!!currentReview} canReview={doctorHere} disabled={s.consentActive === false} onChanged={() => void refresh()} />
        </Fold>
      )}
      {api && a && <HandoverButton api={api} encounterId={s.encounter.id} patientLanguage={s.patient.preferred_language} />}

      <Fold title="What was recorded" hint="Answers, measurements and the story so far" defaultOpen>
        <CaseSummary summary={s} />
        <Timeline summary={s} />
      </Fold>
      <Fold title="Background" hint="History, trends, reminders, nurse notes">
        {api && <HistoryPanel api={api} patientId={s.patient.id} editable={s.consentActive !== false} canConfirm={doctorHere} defaultLanguage={lang ?? 'en'} />}
        {api && (s.encounter.scenario === 'chronic_checkin' || s.vitals.some(v => v.kind === 'blood_glucose_mgdl' || v.kind === 'bp_systolic_mmhg')) && <TrendPanel api={api} patientId={s.patient.id} refreshKey={s.vitals.length} />}
        {api && <FollowupsPanel api={api} encounterId={s.encounter.id} patientId={s.patient.id} editable={s.consentActive !== false} />}
        {api && <NotesPanel api={api} encounterId={s.encounter.id} assessmentId={a?.id ?? null} canWrite={doctorHere} disabled={s.consentActive === false} />}
      </Fold>
      <Fold title="Reports" hint="Key details read from reports, and trends">
        {api && s.consentActive !== false && <LabTrendsPanel api={api} patientId={s.patient.id} refreshKey={0} />}
        {api && <ReportDetails api={api} encounterId={s.encounter.id} refreshKey={0} />}
      </Fold>
    </>
  );
}


function DoctorContext({ summary: s }: { summary: EncounterSummary }) {
  const sent = s.queue && s.queue.handed_off_at ? formatTime(s.queue.handed_off_at) : null;
  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section><h3 style={{ marginBottom: 8 }}>Patient</h3>
        <dl className="kv"><dt>Name</dt><dd>{s.patient.full_name}</dd><dt>Record</dt><dd>{s.patient.public_ref}</dd><dt>Age, sex</dt><dd>{ageSex(s.patient)}</dd><dt>Language</dt><dd>{languageLabel(s.patient.preferred_language)}</dd></dl></section>
      <section><h3 style={{ marginBottom: 8 }}>Visit</h3>
        <dl className="kv"><dt>Status</dt><dd>{s.encounter.status.replace('_', ' ')}</dd><dt>Started</dt><dd>{formatTime(s.encounter.created_at)}</dd><dt>Sent to a doctor</dt><dd>{sent ?? '—'}</dd></dl></section>
      {s.reviews.length > 0 && <section><h3 style={{ marginBottom: 8 }}>Priority history</h3>
        <ul>{[...s.reviews].reverse().map(r => (
          <li key={r.id} className="small" style={{ padding: '8px 0', borderBottom: '1px solid var(--rule)' }}>
            <strong>{r.reviewer_name ?? 'A reviewer'}</strong> <span className="muted">· {formatTime(r.created_at)}</span>
            <div>{reviewSentence(r)}</div>{r.reason && <div className="muted">{r.reason}</div>}
          </li>))}</ul></section>}
      <p className="tiny muted">This view of the record has been logged.</p>
    </div>
  );
}
