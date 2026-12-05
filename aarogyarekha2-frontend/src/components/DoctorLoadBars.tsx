import { useEffect } from 'react';
import { loadWords } from '../lib/roles';
import { useDoctors } from '../lib/useDoctors';
import type { Api, DoctorLoad } from '../lib/types';

const SEGMENTS = [['red', 'Immediate', 'var(--urg-red)'], ['orange', 'Very urgent', 'var(--urg-orange)'], ['yellow', 'Urgent', 'var(--urg-yellow)'], ['green', 'Routine', 'var(--urg-green)']] as const;
const LABEL: Record<string, string> = Object.fromEntries(SEGMENTS.map(([key, label]) => [key, label]));

export function loadBarRows(doctors: DoctorLoad[]): { id: string; name: string; onDuty: boolean; total: number; segs: { key: string; n: number; pct: number }[]; words: string }[] {
  const max = Math.max(1, ...doctors.map(d => d.open.total));
  return doctors.map(d => ({ id: d.userId, name: d.name ?? 'Doctor', onDuty: d.onDuty, total: d.open.total, words: loadWords(d), segs: SEGMENTS.map(([key]) => ({ key, n: d.open[key], pct: (d.open[key] / max) * 100 })) }));
}

export function DoctorLoadChart({ doctors, selfId, suggestedId }: { doctors: DoctorLoad[]; selfId?: string | null; suggestedId?: string | null }) {
  const rows = loadBarRows(doctors);
  if (rows.length === 0) return <p className="small muted">No doctors are set up at this facility yet.</p>;
  return (
    <div className="load-bars">
      <ul className="load-bars__list">
        {rows.map(r => (
          <li key={r.id} className={`load-bars__row${r.onDuty ? '' : ' load-bars__row--off'}`}>
            <div className="load-bars__name small">
              <strong>{r.name}</strong>{r.id === selfId && <span className="muted"> (you)</span>}
              {r.id === suggestedId && <span className="chip chip--ok" style={{ marginLeft: 6 }}>Fewest urgent</span>}
              {!r.onDuty && <span className="muted"> · off duty</span>}
            </div>
            <div className="load-bars__track" role="img" aria-label={`${r.name}: ${r.words}`}>
              {r.segs.filter(s => s.n > 0).map(s => <span key={s.key} className={`load-bars__seg load-bars__seg--${s.key}`} style={{ width: `${s.pct}%` }} title={`${s.n} ${LABEL[s.key]}`} />)}
            </div>
            <div className="load-bars__num small" aria-hidden="true">{r.total}</div>
          </li>
        ))}
      </ul>
      <p className="load-bars__key tiny muted" aria-hidden="true">
        {SEGMENTS.map(([key, label]) => <span key={key}><span className={`load-bars__swatch load-bars__seg--${key}`} />{label}</span>)}
      </p>
    </div>
  );
}

export function DoctorLoadBars({ api, facilityId, facilityName, selfId, title = 'Doctor workload', pollMs = 30_000 }: { api: Api | null; facilityId: string | null; facilityName?: string | null; selfId?: string | null; title?: string; pollMs?: number }) {
  const { doctors, error, reload } = useDoctors(api, facilityId);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, pollMs);
    return () => window.clearInterval(t);
  }, [reload, pollMs]);
  if (!facilityId) return null;
  return (
    <section className="load-bars-box" aria-label={title}>
      <h3 className="small strong" style={{ margin: 0 }}>{title}{facilityName ? <span className="muted"> · {facilityName}</span> : null}</h3>
      {error && <p className="small" role="alert">{error} <button type="button" className="linklike" onClick={() => void reload()}>Try again</button></p>}
      {!error && doctors === null && <p className="small muted" role="status">Loading…</p>}
      {doctors && <DoctorLoadChart doctors={doctors} selfId={selfId ?? null} />}
    </section>
  );
}
