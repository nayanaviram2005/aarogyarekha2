import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { prescriptionData, type PrescriptionData } from '../lib/prescription';
import type { Api, EncounterSummary } from '../lib/types';
import { useMe } from '../screens/meContext';

export function PrescriptionSheet({ d }: { d: PrescriptionData }) {
  return (
    <div className="rx-sheet" aria-hidden="true">
      <header className="rx-sheet__head">
        <div><strong className="rx-sheet__app">AarogyaRekha</strong>{d.facility && <div>{d.facility}</div>}</div>
        <div className="rx-sheet__when">Prescription<br />{d.printedAt}</div>
      </header>
      <dl className="rx-sheet__kv">
        <dt>Patient</dt><dd><strong>{d.patientName}</strong></dd>
        <dt>Patient ID</dt><dd>{d.patientRef}</dd>
        {d.abha && <><dt>ABHA ID</dt><dd>{d.abha}</dd></>}
        <dt>Age, sex</dt><dd>{d.ageSex}</dd>
        <dt>Triage status</dt><dd>{d.triage}</dd>
        {d.doctor && <><dt>Doctor</dt><dd>{d.doctor}</dd></>}
        <dt>Complaint</dt><dd lang={d.originalLang}>{d.complaintOriginal ?? 'Not recorded'}</dd>
        {d.complaintEnglish && <><dt>In English</dt><dd lang="en">{d.complaintEnglish}</dd></>}
      </dl>
      <div className="rx-sheet__body"><span className="rx-sheet__rx">Rx</span></div>
      <footer className="rx-sheet__foot"><span>Doctor&rsquo;s signature and stamp</span></footer>
    </div>
  );
}

export function PrintPrescription({ api, summary, doctorName }: { api: Api; summary: EncounterSummary; doctorName: string | null }) {
  const me = useMe();
  const [data, setData] = useState<PrescriptionData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    const done = () => setData(null);
    window.addEventListener('afterprint', done);
    const t = window.setTimeout(() => { window.print(); }, 50);
    return () => { window.clearTimeout(t); window.removeEventListener('afterprint', done); };
  }, [data]);

  async function open() {
    if (busy) return;
    setBusy(true); setError(null);
    let abha: string | null = null;
    try { const r = await api.patientAbha(summary.patient.id); abha = r.abhaNumber ?? r.abhaAddress; } catch { abha = null; }
    const facility = me?.memberships.find(m => m.facilityId === summary.encounter.facility_id)?.facilityName ?? null;
    setData(prescriptionData(summary, { facility, doctor: doctorName, abha }));
    setBusy(false);
  }

  return (
    <>
      <button type="button" className="btn btn--small" disabled={busy} onClick={() => void open()}>Print prescription</button>
      {error && <span className="small" role="alert">{error}</span>}
      {data && createPortal(<PrescriptionSheet d={data} />, document.body)}
    </>
  );
}
