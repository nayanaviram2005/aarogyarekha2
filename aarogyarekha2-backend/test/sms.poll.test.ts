import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeReceivedPoller } from '../src/sms/receivedPoll.js';

const msg = (id: string, sender: string, message: string) => ({ _id: id, sender, message, type: 'RECEIVED', receivedAt: '2026-11-04T10:00:00.000Z' });
const answer = (data: unknown[], status = 200) => new Response(JSON.stringify({ data, meta: {} }), { status });

function setup(responses: (() => Promise<Response>)[], over: Partial<Parameters<typeof makeReceivedPoller>[0]> = {}) {
  const revoked: string[] = []; const logs: string[] = []; let failRevoke = false;
  const queue = [...responses];
  const fetchImpl = vi.fn(async () => (queue.length > 1 ? queue.shift()! : queue[0]!)());
  const poller = makeReceivedPoller({ baseUrl: 'http://localhost:3001/api/v1/', apiKey: 'secret-key', defaultCountry: '+91', store: { revokeByPhone: async p => { if (failRevoke) throw new Error('db'); revoked.push(p); return 1; } }, fetchImpl: fetchImpl as never, log: m => logs.push(m), now: () => Date.parse('2026-11-04T12:00:00Z'), ...over });
  return { poller, revoked, logs, fetchImpl, breakRevoke: (v: boolean) => { failRevoke = v; } };
}

afterEach(() => { vi.useRealTimers(); });

describe('text replies read from TextBee', () => {
  it('asks the account for received messages in the last day and a half, with the key in a header only', async () => {
    const { poller, fetchImpl } = setup([async () => answer([])]); await poller.pollOnce();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]; const u = new URL(url);
    expect(u.origin + u.pathname).toBe('http://localhost:3001/api/v1/gateway/messages'); expect(u.searchParams.get('direction')).toBe('received'); expect(u.searchParams.get('order')).toBe('desc'); expect(u.searchParams.get('limit')).toBe('100');
    expect(u.searchParams.get('from')).toBe('2026-11-03T00:00:00.000Z'); expect(url).not.toContain('secret-key'); expect((init.headers as Record<string, string>)['x-api-key']).toBe('secret-key');
  });
  it('a STOP reply ends that number\'s text consents, whichever way the phone wrote the number', async () => {
    const { poller, revoked } = setup([async () => answer([msg('1', '+919876543210', 'STOP'), msg('2', '09876543211', ' stop '), msg('3', '9876543212', 'Unsubscribe')])]);
    expect(await poller.pollOnce()).toEqual({ read: 3, optedOut: 3, failed: false }); expect(revoked).toEqual(['+919876543210', '+919876543211', '+919876543212']);
  });
  it('any other reply is ignored', async () => {
    const { poller, revoked } = setup([async () => answer([msg('1', '+919876543210', 'when will I be called?'), msg('2', '+919876543210', 'please do not stop')])]);
    expect(await poller.pollOnce()).toMatchObject({ read: 2, optedOut: 0 }); expect(revoked).toEqual([]);
  });
  it('the same reply is acted on once, however many times it is read', async () => {
    const same = async () => answer([msg('1', '+919876543210', 'STOP')]); const { poller, revoked } = setup([same]);
    await poller.pollOnce(); await poller.pollOnce(); await poller.pollOnce(); expect(revoked).toEqual(['+919876543210']);
  });
  it('a sender that is not a usable number is skipped, not guessed, and not retried forever', async () => {
    const { poller, revoked, fetchImpl } = setup([async () => answer([msg('1', 'AD-HDFCBK', 'STOP'), msg('2', '12345', 'STOP')])]);
    expect(await poller.pollOnce()).toMatchObject({ optedOut: 0, failed: false }); await poller.pollOnce(); expect(revoked).toEqual([]); expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it('an opt-out that cannot be recorded is retried on the next read, and never counted as done', async () => {
    const same = async () => answer([msg('1', '+919876543210', 'STOP')]); const { poller, revoked, breakRevoke } = setup([same]);
    breakRevoke(true); expect(await poller.pollOnce()).toMatchObject({ optedOut: 0, failed: true }); expect(revoked).toEqual([]);
    breakRevoke(false); expect(await poller.pollOnce()).toMatchObject({ optedOut: 1, failed: false }); expect(revoked).toEqual(['+919876543210']);
  });
  it('an unreachable TextBee, an error answer or a damaged answer is a quiet failure, not a crash', async () => {
    for (const r of [async () => { throw new Error('down'); }, async () => answer([], 401), async () => answer([], 503), async () => new Response('<html>', { status: 200 })]) {
      const { poller, revoked } = setup([r]); expect(await poller.pollOnce()).toMatchObject({ read: 0, optedOut: 0, failed: true }); expect(revoked).toEqual([]);
    }
  });
  it('an answer that is not a list, or has odd entries, is read safely', async () => {
    const { poller, revoked } = setup([async () => new Response(JSON.stringify({ data: 'nope' }), { status: 200 })]); expect(await poller.pollOnce()).toMatchObject({ read: 0, failed: false });
    const odd = setup([async () => answer([null, 5, {}, { _id: 1, message: 'STOP', sender: '+919876543210' }, { _id: 'x', message: 5, sender: '+919876543210' }, { _id: 'y', message: 'STOP' }] as unknown[])]);
    await odd.poller.pollOnce(); expect(odd.revoked).toEqual([]); expect(revoked).toEqual([]);
  });
  it('never writes a phone number or a message into the log', async () => {
    const { poller, logs, breakRevoke } = setup([async () => answer([msg('1', '+919876543210', 'STOP')])]); breakRevoke(true); await poller.pollOnce(); breakRevoke(false); await poller.pollOnce();
    expect(logs.length).toBeGreaterThan(0); expect(JSON.stringify(logs)).not.toMatch(/9876543210|STOP/);
  });
  it('two reads at the same time do not act twice', async () => {
    let release: () => void = () => {}; const gate = new Promise<void>(r => { release = r; });
    const { poller, revoked } = setup([async () => { await gate; return answer([msg('1', '+919876543210', 'STOP')]); }]);
    const a = poller.pollOnce(); const b = await poller.pollOnce(); release(); await a; expect(b).toEqual({ read: 0, optedOut: 0, failed: false }); expect(revoked).toEqual(['+919876543210']);
  });
  it('reads on a timer once started, stops when asked, and starting twice does not double it', async () => {
    vi.useFakeTimers(); const { poller, fetchImpl } = setup([async () => answer([])]);
    poller.start(1000); poller.start(1000); await vi.advanceTimersByTimeAsync(0); expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000); expect(fetchImpl).toHaveBeenCalledTimes(4); poller.stop(); await vi.advanceTimersByTimeAsync(5000); expect(fetchImpl).toHaveBeenCalledTimes(4);
  });
});
