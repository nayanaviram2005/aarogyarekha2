import { useCallback, useEffect, useState } from 'react';
import { Banner } from './Provenance';
import { daysFromWeek, describeHours, emptyWeek, WEEK, weekFromDays, weekProblems, type WeekEdit } from '../lib/schedule';
import type { Api, ScheduleDay } from '../lib/types';

export function SchedulePanel({ api, facilityId }: { api: Api; facilityId: string }) {
  const [saved, setSaved] = useState<ScheduleDay[] | null>(null);
  const [week, setWeek] = useState<WeekEdit>(emptyWeek());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try { const d = await api.getSchedule(facilityId); setSaved(d); setWeek(weekFromDays(d)); } catch (e) { setError((e as Error).message); }
  }, [api, facilityId]);
  useEffect(() => { void load(); }, [load]);

  const problems = weekProblems(week);
  const setDay = (weekday: number, patch: Partial<WeekEdit[number]>) => { setDone(false); setWeek(w => ({ ...w, [weekday]: { ...w[weekday]!, ...patch } })); };

  async function save() {
    setBusy(true); setError(null); setDone(false);
    try { const days = daysFromWeek(week); await api.setSchedule(facilityId, days); setSaved(days); setDone(true); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <section className="block" aria-label="My hours">
      <div className="block__head"><h3>My hours</h3></div>
      <div className="block__body">
        <p className="small muted" style={{ margin: 0 }}>Nurses are only offered you during these hours (India time) and while the On duty switch is on. Patients still waiting for you when your hours end go back to the shared list. Leave every day off to be available whenever the switch is on.</p>
        {error && <Banner kind="error" title="Hours not saved or loaded">{error}</Banner>}
        {saved !== null && <p className="small" style={{ margin: 0 }} role="status">{describeHours(saved)}</p>}
        <table className="table"><tbody>
          {WEEK.map(d => {
            const e = week[d.weekday]!;
            return (
              <tr key={d.weekday}>
                <th scope="row" style={{ fontWeight: 500, width: '34%' }}><label className="small" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={e.on} onChange={ev => setDay(d.weekday, { on: ev.target.checked })} /> {d.label}</label></th>
                <td><label className="tiny muted" htmlFor={`sch-s-${d.weekday}`}>From </label><input id={`sch-s-${d.weekday}`} className="input" type="time" value={e.starts} disabled={!e.on} onChange={ev => setDay(d.weekday, { starts: ev.target.value })} style={{ width: 120 }} />
                  {' '}<label className="tiny muted" htmlFor={`sch-e-${d.weekday}`}>to </label><input id={`sch-e-${d.weekday}`} className="input" type="time" value={e.ends} disabled={!e.on} onChange={ev => setDay(d.weekday, { ends: ev.target.value })} style={{ width: 120 }} /></td>
              </tr>
            );
          })}
        </tbody></table>
        {problems.length > 0 && <Banner kind="warn" title="Check the hours">{problems.map(p => <div key={p}>{p}</div>)}</Banner>}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn--primary" disabled={busy || problems.length > 0 || saved === null} onClick={() => void save()}>{busy ? 'Saving…' : 'Save hours'}</button>
          {done && <span className="small" role="status">Saved.</span>}
        </div>
      </div>
    </section>
  );
}
