import { useState } from 'react';
import type { Api } from '../lib/types';

const PHONE = /^\+?[0-9][0-9 -]{7,14}$/;

export function PhoneEditor({ api, patientId }: { api: Api; patientId: string }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<string | null | undefined>(undefined);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function show() {
    setOpen(true); setMsg(null);
    try { const p = await api.patientPhone(patientId); setCurrent(p); setValue(p ?? ''); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
  }

  async function save(next: string | null) {
    if (busy) return;
    if (next !== null && !PHONE.test(next.trim())) { setMsg({ ok: false, text: 'Enter a phone number with 8 to 15 digits.' }); return; }
    setBusy(true); setMsg(null);
    try { const p = await api.setPatientPhone(patientId, next === null ? null : next.trim()); setCurrent(p); setValue(p ?? ''); setMsg({ ok: true, text: p ? 'Phone number saved.' : 'Phone number removed.' }); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
    finally { setBusy(false); }
  }

  if (!open) return <button type="button" className="btn btn--small btn--quiet" onClick={() => void show()}>Phone number</button>;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="field">
        <label htmlFor={`phone-${patientId}`}>Phone number</label>
        <input id={`phone-${patientId}`} className="input" inputMode="tel" autoComplete="off" value={value} onChange={e => setValue(e.target.value)} disabled={busy || current === undefined} maxLength={20} />
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn--small btn--primary" disabled={busy || current === undefined || value.trim() === (current ?? '')} onClick={() => void save(value)}>Save number</button>
        {current ? <button type="button" className="btn btn--small" disabled={busy} onClick={() => void save(null)}>Remove number</button> : null}
        <button type="button" className="btn btn--small btn--quiet" onClick={() => setOpen(false)}>Close</button>
      </div>
      {msg && <p className={`small ${msg.ok ? 'muted' : ''}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}
