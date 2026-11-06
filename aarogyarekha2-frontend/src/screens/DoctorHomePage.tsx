import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { UrgencyPlate } from '../components/Plate';
import { SchedulePanel } from '../components/SchedulePanel';
import { useAuth } from '../auth/AuthProvider';
import { isTier, TIER_WORD } from '../lib/format';
import { doctorFacilityIds } from '../lib/roles';
import { DoctorQueuePane, doctorLists } from './DoctorQueuePane';
import { PaneFrame } from './PaneFrame';
import { useMe } from './meContext';
import { useQueue } from './queueContext';

export function DoctorHomePage() {
  return <PaneFrame startOn="queue" queueLabel="My patients" queue={open => <DoctorQueuePane onOpen={open} />} context={null} center={<DoctorStart />} />;
}

function DoctorStart() {
  const { entries, loading } = useQueue();
  const me = useMe();
  const nav = useNavigate();
  const { api } = useAuth();
  const facilityId = doctorFacilityIds(me)[0] ?? null;
  const lists = useMemo(() => doctorLists(entries, me?.userId, doctorFacilityIds(me)), [entries, me]);
  const next = lists.mine.find(e => e.queueStatus === 'in_review') ?? lists.mine[0] ?? lists.open[0] ?? null;
  const seeing = lists.mine.some(e => e.queueStatus === 'in_review');
  return (
    <div className="starthere">
      <header><h2>My patients</h2><p className="muted small">Patients appear once a nurse has signed off the priority and sent them to you, most urgent first.</p></header>
      {!loading && !next && <p className="muted">Nobody is waiting for you. New patients appear here as nurses send them.</p>}
      {next && (
        <section className="nextstep" aria-label="Next patient">
          <p className="nextstep__eyebrow">{seeing ? 'You are seeing' : lists.mine.includes(next) ? 'Next for you' : 'Not assigned to any doctor'}</p>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <UrgencyPlate tier={next.tier} assessed={next.assessed} />
            <h3 className="nextstep__title">{next.patient.full_name}</h3>
          </div>
          <p className="nextstep__detail small" lang={next.patient.preferred_language}>{next.chiefComplaint ?? 'No complaint recorded'}{isTier(next.tier) ? ` · ${TIER_WORD[next.tier]}` : ''}</p>
          <div className="nextstep__actions"><button type="button" className="btn btn--primary btn--big" onClick={() => nav(`/doctor/encounters/${next.encounterId}`)}>Open</button></div>
        </section>
      )}
      <ul className="starthere__counts" aria-label="Summary">
        <li><strong>{lists.mine.length}</strong> sent to you</li>
        {lists.open.length > 0 && <li><strong>{lists.open.length}</strong> not assigned to a doctor</li>}
        {lists.withNurse > 0 && <li><strong>{lists.withNurse}</strong> still with the nurses</li>}
      </ul>
      {api && facilityId && <SchedulePanel api={api} facilityId={facilityId} />}
    </div>
  );
}
