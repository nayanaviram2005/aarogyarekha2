import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { alertLine, newAlertIds, redAlerts, titleWith } from '../lib/redAlerts';
import { doctorFacilityIds } from '../lib/roles';
import { useMe } from '../screens/meContext';
import { useQueue } from '../screens/queueContext';

const KEY = 'ar.redsound';
const readSound = (): boolean => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };

export function beep(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx(); const osc = ctx.createOscillator(); const gain = ctx.createGain();
    osc.type = 'square'; osc.frequency.value = 880; gain.gain.value = 0.08; osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.25); osc.onended = () => { void ctx.close(); };
  } catch { return; }
}

export function RedAlertBar({ play = beep }: { play?: () => void }) {
  const { entries } = useQueue();
  const me = useMe();
  const nav = useNavigate();
  const [sound, setSound] = useState(readSound);
  const seen = useRef<Set<string> | null>(null);
  const facilityIds = useMemo(() => doctorFacilityIds(me), [me]);
  const alerts = useMemo(() => (facilityIds.length ? redAlerts(entries, me?.userId, facilityIds) : []), [entries, me?.userId, facilityIds]);
  const ids = alerts.map(a => a.encounterId).join(',');

  useEffect(() => {
    const current = alerts.map(a => a.encounterId);
    if (seen.current === null) { seen.current = new Set(current); } else if (newAlertIds(current, seen.current).length > 0 && sound) play();
    current.forEach(id => seen.current!.add(id));
  }, [ids]);

  useEffect(() => {
    const original = document.title;
    document.title = titleWith(original, alerts.length);
    return () => { document.title = titleWith(document.title, 0); };
  }, [alerts.length]);

  if (alerts.length === 0) return null;
  const toggle = () => { const next = !sound; setSound(next); try { localStorage.setItem(KEY, next ? 'on' : 'off'); } catch { return; } };
  return (
    <div className="banner banner--error" role="alert" aria-label="Red priority patients" style={{ margin: 0, borderRadius: 0 }}>
      <p className="banner__title" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span>{alerts.length === 1 ? 'A red priority patient is waiting' : `${alerts.length} red priority patients are waiting`}</span>
        <span className="grow" />
        <label className="small" style={{ fontWeight: 400 }}><input type="checkbox" checked={sound} onChange={toggle} /> Sound</label>
      </p>
      <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 4 }}>
        {alerts.map(a => (
          <li key={a.encounterId} className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span>{alertLine(a)}</span>
            <button type="button" className="btn btn--small" onClick={() => nav(`/doctor/encounters/${a.encounterId}`)}>Open</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
