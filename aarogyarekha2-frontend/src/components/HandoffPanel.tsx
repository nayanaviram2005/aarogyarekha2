import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Banner } from './Provenance';
import { PrintPrescription } from './PrintPrescription';
import { formatTime } from '../lib/format';
import { loadWords, suggestDoctor, suggestionReason } from '../lib/roles';
import { DoctorLoadChart } from './DoctorLoadBars';
import type { DoctorsState } from '../lib/useDoctors';
import type { Api, EncounterSummary } from '../lib/types';

export function HandoffPanel({ api, summary, signedOff, onChanged, onLeave, directory, withoutDoctor }: { api: Api; summary: EncounterSummary; signedOff: boolean; onChanged: () => Promise<void> | void; onLeave?: () => void; directory: DoctorsState; withoutDoctor: ReactNode }) {
  const { doctors, error: loadError, reload } = directory;
  const [choice, setChoiceRaw] = useState('');
  const [touched, setTouched] = useState(false);
  const setChoice = (id: string) => { setTouched(true); setChoiceRaw(id); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [justSent, setJustSent] = useState<string | null>(null);
  const status = summary.encounter.status;
  const queue = summary.queue;
  const current = queue?.assigned_doctor ?? null;

  const suggested = useMemo(() => suggestDoctor(doctors ?? []), [doctors]);
  useEffect(() => {
    if (!doctors || (touched && choice)) return;
    setChoiceRaw(current && doctors.some(d => d.userId === current && d.onDuty) ? current : suggested?.userId ?? '');
  }, [doctors, suggested, current, choice, touched]);

  if (status === 'closed') return <Banner kind="info" title="Visit completed">This patient has left the queue.</Banner>;
  if (status === 'referred') return <Banner kind="info" title="Referred">A referral was sent, so this patient has left the queue.</Banner>;
  if (!queue || (status !== 'submitted' && status !== 'in_review')) return null;
  if (loadError) return <Banner kind="error" title="The doctors could not be loaded"><span>{loadError} </span><button type="button" className="btn btn--small" onClick={() => void reload()}>Try again</button></Banner>;
  if (doctors === null) return <p className="muted small" role="status">Loading doctors…</p>;
  if (doctors.length === 0) return <>{withoutDoctor}</>;

  const nameOf = (id: string | null) => doctors.find(d => d.userId === id)?.name ?? 'a doctor';
  const beingSeen = queue.status === 'in_review' && !!queue.assigned_to;
  const chosen = doctors.find(d => d.userId === choice) ?? null;

  async function send() {
    if (!chosen) return;
    setBusy(true); setError(null);
    try { await api.handOff(summary.encounter.id, chosen.userId); setJustSent(chosen.name ?? 'the doctor'); await onChanged(); await reload(); } catch (e) { setError((e as Error).message); await reload(); } finally { setBusy(false); }
  }
  async function left() {
    setBusy(true); setError(null);
    try { await api.completeVisit(summary.encounter.id, 'did_not_wait'); setLeaving(false); await onChanged(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <section className="block" aria-label="Send to a doctor">
      <div className="block__head"><h3>Send to a doctor</h3>{current && <span className="chip chip--ok">With {nameOf(current)}</span>}</div>
      <div className="block__body">
        {error && <Banner kind="error" title="Not done">{error}</Banner>}
        {justSent && <Banner kind="info" title={`Sent to ${justSent}`}>The patient has left your queue and is in the doctor&rsquo;s list, in the order of priority.</Banner>}
        {current && (
          <p className="small" role="status" style={{ margin: 0 }}>
            {beingSeen ? `${nameOf(current)} is seeing this patient.` : `Sent to ${nameOf(current)}${queue.handed_off_at ? ` at ${formatTime(queue.handed_off_at)}` : ''}. The doctor sees patients in the order of priority.`}
          </p>
        )}
        {current && <div><PrintPrescription api={api} summary={summary} doctorName={nameOf(current)} /></div>}
        {!current && queue.released_at && <p className="small" role="status" style={{ margin: 0 }}>This patient went back to the shared list when their doctor went off duty. Choose another doctor, or a doctor can take the patient.</p>}
        {!signedOff && <p className="small" role="status" style={{ margin: 0 }}>Sign off the priority first. Then choose a doctor.</p>}
        {signedOff && !beingSeen && (
          <>
            {suggested && !current && <p className="small" style={{ margin: 0 }}><strong>Suggested: {suggested.name ?? 'a doctor'}.</strong> {suggestionReason(doctors, suggested)} You can choose someone else.</p>}
            <DoctorLoadChart doctors={doctors} suggestedId={suggested?.userId ?? null} />
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 8 }}>
              <legend className="small strong" style={{ marginBottom: 4 }}>{current ? 'Move to a different doctor' : 'Choose a doctor'}</legend>
              {doctors.map(d => (
                <label key={d.userId} className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', opacity: d.onDuty ? 1 : 0.6 }}>
                  <input type="radio" name="doctor" value={d.userId} checked={choice === d.userId} disabled={!d.onDuty || busy} onChange={() => setChoice(d.userId)} />
                  <span>
                    <strong>{d.name ?? 'Doctor'}</strong>{d.role === 'medical_officer' && <span className="muted"> · medical officer</span>}
                    {suggested?.userId === d.userId && <span className="chip chip--ok" style={{ marginLeft: 8 }}>Fewest urgent patients</span>}
                    {d.userId === current && <span className="chip" style={{ marginLeft: 8 }}>Current</span>}
                    <span className="muted" style={{ display: 'block' }}>{d.onDuty ? loadWords(d) : d.switchOn && d.inHours === false ? 'Outside their hours' : 'Off duty'}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {!suggested && <Banner kind="warn" title="No doctor is on duty">Ask a doctor to switch to on duty. The patient stays in the queue meanwhile.</Banner>}
            <div><button type="button" className="btn btn--primary" disabled={busy || !chosen || chosen.userId === current} onClick={() => void send()}>{busy ? 'Sending…' : chosen ? `${current ? 'Move' : 'Send'} to ${chosen.name ?? 'the doctor'}` : 'Choose a doctor'}</button></div>
          </>
        )}
        {current && onLeave && <div><button type="button" className="btn btn--primary" onClick={onLeave}>Back to the queue</button></div>}
        {!beingSeen && (
          <div>
            {!leaving
              ? <button type="button" className="btn btn--small btn--quiet" disabled={busy} onClick={() => setLeaving(true)}>Patient left without waiting</button>
              : <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="small">Record that this patient left before being seen?</span>
                  <button type="button" className="btn btn--small btn--primary" disabled={busy} onClick={() => void left()}>Yes, record it</button>
                  <button type="button" className="btn btn--small" disabled={busy} onClick={() => setLeaving(false)}>No</button>
                </div>}
          </div>
        )}
      </div>
    </section>
  );
}
