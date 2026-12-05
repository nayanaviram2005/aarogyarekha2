import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { Banner } from '../components/Provenance';
import { formatTime } from '../lib/format';
import type { OutbreakAlertView, OutbreakLevel, OutbreakSignals, OutbreakTestRun } from '../lib/types';
import { PaneFrame } from './PaneFrame';

export const LEVEL_LABEL: Record<OutbreakLevel, string> = { watch: 'Watch', cluster: 'Cluster', possible_outbreak: 'Possible outbreak' };
const LEVEL_CLASS: Record<OutbreakLevel, string> = { watch: 'chip chip--warn', cluster: 'chip chip--orange', possible_outbreak: 'chip chip--red' };
const LANG_LABEL = { en: 'English', hi: 'Hindi', or: 'Odia' } as const;

export function OutbreakPage() {
  return <PaneFrame startOn="note" center={<Outbreak />} context={<div style={{ padding: 16 }}><p className="small muted">This groups similar complaints from the same village. It does not name patients and it does not diagnose. Treat each signal as a reason to look, then confirm with the district surveillance officer and with tests.</p></div>} />;
}

function Bars({ days }: { days: { date: string; cases: number }[] }) {
  const max = Math.max(1, ...days.map(d => d.cases));
  return (
    <div role="img" aria-label={'Cases per day: ' + days.map(d => `${d.date} ${d.cases}`).join(', ')} style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 48 }}>
      {days.map(d => <div key={d.date} title={`${d.date}: ${d.cases}`} style={{ width: 18, height: Math.max(2, Math.round((d.cases / max) * 44)), background: d.cases ? 'var(--ink)' : 'var(--rule)' }} />)}
    </div>
  );
}

export function AlertCard({ a }: { a: OutbreakAlertView }) {
  const age = a.ages;
  return (
    <section className="block" aria-label={`${LEVEL_LABEL[a.level]}: ${a.label} in ${a.area}`}>
      <div className="block__head"><h3>{a.label} in {a.area} <span className={LEVEL_CLASS[a.level]}>{LEVEL_LABEL[a.level]}</span></h3></div>
      <div className="block__body">
        <p className="small"><strong>{a.cases} cases</strong> · {a.last48h} in the last 48 hours · {a.previousWindow} in the window before · first {formatTime(a.firstSeen)}, latest {formatTime(a.lastSeen)}</p>
        <p className="small muted">{a.reason}.</p>
        <Bars days={a.byDay} />
        <p className="small">Ages: under 5 {age.under5} · 5 to 17 {age.age5to17} · 18 to 59 {age.age18to59} · 60 and over {age.age60plus}{age.unknown ? ` · not recorded ${age.unknown}` : ''}</p>
        {a.alsoIn.length > 0 && <p className="small"><strong>Same signal also in:</strong> {a.alsoIn.join(', ')}</p>}
        <p className="small"><strong>Could be:</strong> {a.possibleCauses.join(', ')}. Tests are needed to tell.</p>
        <ul className="small" aria-label="Suggested steps">{a.suggestedSteps.map(s => <li key={s}>{s}</li>)}</ul>
      </div>
    </section>
  );
}

function Outbreak() {
  const { api } = useAuth();
  const [days, setDays] = useState(7);
  const [data, setData] = useState<OutbreakSignals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<OutbreakTestRun | null>(null);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!api) return;
    setError(null);
    try { setData(await api.outbreakSignals(days)); } catch (e) { setError((e as Error).message); setData(null); }
  }, [api, days]);
  useEffect(() => { setData(null); void load(); }, [load]);

  async function runTest() {
    if (!api) return;
    setTesting(true); setTestError(null);
    try { setTest(await api.outbreakTest()); } catch (e) { setTestError((e as Error).message); setTest(null); } finally { setTesting(false); }
  }

  return (
    <>
      <header><h2>Outbreak watch</h2><p className="muted small">Groups of similar complaints from the same village.</p></header>
      <Banner kind="warn" title="A signal to look into, not a diagnosis">The levels use fixed counts (watch from {data?.thresholds.watch ?? 3} cases, cluster from {data?.thresholds.cluster ?? 5}, possible outbreak from {data?.thresholds.outbreak ?? 8}). They are working defaults that have not been checked against real surveillance data. The district surveillance officer decides what counts as an outbreak.</Banner>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <label className="small" htmlFor="ow-days">Look back</label>
        <select id="ow-days" className="input" style={{ width: 'auto' }} value={days} onChange={e => setDays(Number(e.target.value))}>
          {[7, 14, 21, 30].map(d => <option key={d} value={d}>{d} days</option>)}
        </select>
        <button className="btn btn--small" onClick={() => void load()}>Refresh</button>
      </div>

      {error && <Banner kind="error">{error}</Banner>}
      {!data && !error && <p className="small muted" role="status">Loading…</p>}
      {data && (
        <>
          <p className="small muted">{data.casesInWindow} complaints in the last {data.windowDays} days, {data.classified} matched a tracked illness group{data.unplaced > 0 ? `, ${data.unplaced} had no village or PIN code so could not be placed` : ''}.{data.truncated ? ' Only the most recent 5000 visits were read.' : ''}</p>
          {data.alerts.length === 0 && <p className="small">No clusters found in the last {data.windowDays} days.</p>}
          {data.alerts.map(a => <AlertCard key={a.key} a={a} />)}
        </>
      )}

      <section className="block" aria-label="Test with sample cases">
        <div className="block__head"><h3>Test with 50 sample cases</h3></div>
        <div className="block__body">
          <p className="small">Runs the detector on fifty made-up complaints, mostly English with a few Hindi and Odia, spread over several villages. Nothing is read from or saved to your patient records.</p>
          <button className="btn btn--primary" onClick={() => void runTest()} disabled={testing}>{testing ? 'Running…' : 'Run test'}</button>
          {testError && <Banner kind="error">{testError}</Banner>}
          {test && (
            <div style={{ marginTop: 12 }}>
              <Banner kind={test.passed ? 'info' : 'error'} title={test.passed ? 'Test passed' : 'Test failed'}>{test.checks.filter(c => c.ok).length} of {test.checks.length} expected results matched{test.extra.length ? `, and ${test.extra.length} unexpected alert${test.extra.length > 1 ? 's' : ''} appeared` : ''}.</Banner>
              <table className="table small" aria-label="Expected and actual results">
                <thead><tr><th>Village</th><th>Illness group</th><th>Expected</th><th>Got</th><th>Why</th></tr></thead>
                <tbody>
                  {test.checks.map(c => (
                    <tr key={c.syndrome + c.area}><td>{c.area}</td><td>{c.syndrome.replace(/_/g, ' ')}</td><td>{c.expected ? LEVEL_LABEL[c.expected] : 'No alert'}</td><td>{c.got ? LEVEL_LABEL[c.got] : 'No alert'} {c.ok ? '✓' : '✗'}</td><td>{c.why}</td></tr>
                  ))}
                  {test.extra.map(c => <tr key={'x' + c.syndrome + c.area}><td>{c.area}</td><td>{c.syndrome.replace(/_/g, ' ')}</td><td>No alert</td><td>{LEVEL_LABEL[c.got]} ✗</td><td>Not expected</td></tr>)}
                </tbody>
              </table>
              {test.result.alerts.map(a => <AlertCard key={'t' + a.key} a={a} />)}
              <details>
                <summary className="small">The {test.cases.length} sample complaints</summary>
                <table className="table small" aria-label="Sample complaints">
                  <thead><tr><th>Complaint</th><th>Language</th><th>Village</th><th>Age</th><th>Hours ago</th></tr></thead>
                  <tbody>{test.cases.map(c => <tr key={c.id}><td>{c.text}</td><td>{LANG_LABEL[c.language]}</td><td>{c.village}</td><td>{c.ageYears ?? '–'}</td><td>{c.hoursAgo}</td></tr>)}</tbody>
                </table>
              </details>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
