import { isStopWord } from './sender.js';
import { toE164 } from './phone.js';

export interface ReceivedPollOptions {
  baseUrl: string; apiKey: string; defaultCountry: string;
  store: { revokeByPhone(phone: string): Promise<number> };
  fetchImpl?: typeof fetch; log?: (message: string) => void; now?: () => number; windowHours?: number; timeoutMs?: number;
}
export interface PollResult { read: number; optedOut: number; failed: boolean }
export interface ReceivedPoller { pollOnce(): Promise<PollResult>; start(everyMs?: number): void; stop(): void }

const MAX_REMEMBERED = 2000;

export function makeReceivedPoller(o: ReceivedPollOptions): ReceivedPoller {
  const base = o.baseUrl.trim().replace(/\/+$/, ''), fetchImpl = o.fetchImpl ?? fetch, now = o.now ?? Date.now;
  const done = new Set<string>(); let timer: ReturnType<typeof setInterval> | null = null; let running = false;

  async function pollOnce(): Promise<PollResult> {
    if (running) return { read: 0, optedOut: 0, failed: false };
    running = true;
    try {
      const from = new Date(now() - (o.windowHours ?? 36) * 3_600_000).toISOString();
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), o.timeoutMs ?? 15000);
      let res: Response;
      try { res = await fetchImpl(`${base}/gateway/messages?direction=received&order=desc&limit=100&from=${encodeURIComponent(from)}`, { headers: { 'x-api-key': o.apiKey }, signal: ctl.signal }); }
      catch { o.log?.('text replies: TextBee could not be reached'); return { read: 0, optedOut: 0, failed: true }; }
      finally { clearTimeout(t); }
      if (!res.ok) { o.log?.(`text replies: TextBee answered ${res.status}`); return { read: 0, optedOut: 0, failed: true }; }
      let json: { data?: { _id?: unknown; message?: unknown; sender?: unknown }[] } = {};
      try { json = (await res.json()) as typeof json; } catch { return { read: 0, optedOut: 0, failed: true }; }
      const items = Array.isArray(json.data) ? json.data : [];
      let optedOut = 0, failed = false;
      for (const m of items) {
        if (!m || typeof m !== 'object') continue;
        const id = typeof m._id === 'string' ? m._id : null;
        if (!id || done.has(id) || typeof m.message !== 'string' || typeof m.sender !== 'string') continue;
        if (!isStopWord(m.message)) { done.add(id); continue; }
        const phone = toE164(m.sender, o.defaultCountry);
        if (phone) {
          try { await o.store.revokeByPhone(phone); optedOut++; } catch { failed = true; o.log?.('text replies: an opt-out could not be recorded, will retry'); continue; }
        }
        done.add(id);
      }
      if (done.size > MAX_REMEMBERED) for (const k of [...done].slice(0, done.size - MAX_REMEMBERED)) done.delete(k);
      if (optedOut > 0) o.log?.(`text replies: ${optedOut} opt-out(s) recorded`);
      return { read: items.length, optedOut, failed };
    } finally { running = false; }
  }

  return {
    pollOnce,
    start(everyMs = 60_000) { if (timer) return; void pollOnce().catch(() => {}); timer = setInterval(() => { void pollOnce().catch(() => {}); }, everyMs); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}
