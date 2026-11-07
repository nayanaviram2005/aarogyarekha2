import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { UrgencyPlate } from '../components/Plate';
import { ageSex, formatWait } from '../lib/format';
import { doctorFacilityIds } from '../lib/roles';
import type { QueueEntry } from '../lib/types';
import { useDoctors } from '../lib/useDoctors';
import { DoctorLoadBars } from '../components/DoctorLoadBars';
import { useMe } from './meContext';
import { useQueue } from './queueContext';

export interface DoctorLists { mine: QueueEntry[]; open: QueueEntry[]; withOthers: number; withNurse: number }

export function doctorLists(entries: QueueEntry[], userId: string | undefined, facilityIds: string[]): DoctorLists {
  const here = entries.filter(e => e.facilityId === undefined || facilityIds.includes(e.facilityId));
  const signed = here.filter(e => e.assessed && e.reviewed);
  return {
    mine: signed.filter(e => !!userId && e.assignedDoctorId === userId),
    open: signed.filter(e => !e.assignedDoctorId),
    withOthers: signed.filter(e => !!e.assignedDoctorId && e.assignedDoctorId !== userId).length,
    withNurse: here.filter(e => !(e.assessed && e.reviewed)).length,
  };
}

export function DoctorQueuePane({ onOpen }: { onOpen?: () => void }) {
  const { entries, loading, error, refresh } = useQueue();
  const me = useMe();
  const { api } = useAuth();
  const nav = useNavigate();
  const { id: current } = useParams();
  const facilityIds = useMemo(() => doctorFacilityIds(me), [me]);
  const directory = useDoctors(api, facilityIds[0] ?? null);
  const [busy, setBusy] = useState(false);
  const [dutyError, setDutyError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(t); }, []);
  const lists = useMemo(() => doctorLists(entries, me?.userId, facilityIds), [entries, me?.userId, facilityIds]);
  const mine_ = directory.doctors?.find(d => d.userId === me?.userId);
  const onDuty = mine_?.switchOn ?? mine_?.onDuty ?? true;
  const outsideHours = onDuty && mine_?.inHours === false;

  async function toggleDuty() {
    if (!api || !facilityIds[0]) return;
    setBusy(true); setDutyError(null);
    try { await api.setDuty(facilityIds[0], !onDuty); await directory.reload(); } catch (e) { setDutyError((e as Error).message); } finally { setBusy(false); }
  }

  const row = (e: QueueEntry, claim = false) => (
    <li key={e.encounterId} className="queue-item">
      <button className="queue-row" aria-current={e.encounterId === current} onClick={() => { nav(`/doctor/encounters/${e.encounterId}`); onOpen?.(); }}>
        <span className="queue-row__name"><span>{e.patient.full_name}</span><span className="muted small strong">{ageSex(e.patient, now)}</span></span>
        <span className="queue-row__side">
          <UrgencyPlate tier={e.tier} assessed={e.assessed} />
          {e.calledInBy && <span className="chip chip--ok">Seeing</span>}
          {claim && <span className="chip">{e.releasedAt ? 'Returned to the list' : 'Not assigned'}</span>}
          {e.waitingLong && <span className="chip" title="Has waited a long time for this priority. A person should look.">Waiting long</span>}
          <span className="queue-row__wait">{formatWait(e.waitingSince, now)}</span>
        </span>
        <span className="queue-row__sub" lang={e.patient.preferred_language}>{e.chiefComplaint ?? 'No complaint recorded'}</span>
      </button>
    </li>
  );

  return (
    <section className="pane pane--queue" aria-label="My patients">
      <div className="pane__head">
        <h2>My patients</h2>
        <span className="muted small" aria-live="polite">{loading ? 'Loading…' : ''}</span>
        <span className="grow" />
        <button className="btn btn--small btn--quiet" onClick={() => void refresh()}>Refresh</button>
      </div>
      <div style={{ padding: '8px 16px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid var(--rule)' }}>
        <label className="small" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" role="switch" checked={onDuty} disabled={busy || directory.doctors === null} onChange={() => void toggleDuty()} /> On duty
        </label>
        <span className="tiny muted">{outsideHours ? 'Outside your hours, so nurses will not be offered you. Patients already being seen stay with you.' : onDuty ? 'Nurses can send you patients.' : 'Nurses will not be offered you. Patients waiting for you went back to the shared list.'}</span>
        {dutyError && <span className="tiny" role="alert" style={{ color: 'var(--urg-red)' }}>{dutyError}</span>}
      </div>
      {error && <div className="banner banner--warn" role="status" style={{ margin: 8 }}><div className="small">The list may be out of date. {error}</div></div>}
      <div className="pane__body">
        {!loading && lists.mine.length === 0 && lists.open.length === 0 && !error && (
          <div className="empty"><h3>No patients waiting for you</h3><p>Patients appear here once a nurse has signed off the priority and sent them to you.</p></div>
        )}
        {lists.mine.length > 0 && <><h3 className="small strong" style={{ padding: '8px 16px 0' }}>Sent to you · {lists.mine.length}</h3><ul>{lists.mine.map(e => row(e))}</ul></>}
        {lists.open.length > 0 && <><h3 className="small strong" style={{ padding: '8px 16px 0' }}>Not assigned to a doctor · {lists.open.length}</h3><ul>{lists.open.map(e => row(e, true))}</ul></>}
        {(lists.withOthers > 0 || lists.withNurse > 0) && (
          <p className="tiny muted" style={{ padding: '8px 16px' }}>
            {lists.withOthers > 0 && `${lists.withOthers} with other doctors. `}{lists.withNurse > 0 && `${lists.withNurse} still with the nurses.`}
          </p>
        )}
      </div>
      {api && facilityIds[0] && <div className="pane__foot"><DoctorLoadBars api={api} facilityId={facilityIds[0]} selfId={me?.userId ?? null} title="Doctors' workload" /></div>}
    </section>
  );
}
