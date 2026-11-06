import { describe, expect, it, vi } from 'vitest';
import { asLang, firstName, planKind, renderStatusMessage, segmentCount, STATUS_WORD, type Kind, type Lang, type Tier } from '../src/sms/messages.js';
import { makeStatusSms, type NotifyContext, type SmsLogRow, type SmsStore } from '../src/sms/notify.js';
import { toE164 } from '../src/sms/phone.js';
import { isStopWord, makeMockSender, SmsError, type SmsSender } from '../src/sms/sender.js';
import { makeTextbeeSender, textbeeSignatureValid } from '../src/sms/textbee.js';
import { createHmac } from 'node:crypto';

const LANGS: Lang[] = ['en', 'hi', 'or']; const TIERS: Tier[] = [1, 2, 3, 4];
const render = (lang: Lang, tier: Tier, kind: Kind = 'status', name = 'Asha', facility = 'Seed PHC') => renderStatusMessage({ lang, tier, kind, name, facility });

describe('the messages', () => {
  it('every language and every status has a message, with the name filled in and nothing left to fill', () => {
    for (const l of LANGS) for (const t of TIERS) for (const k of ['status', 'moved_down'] as const) {
      const m = render(l, t, k); expect(m, `${l} ${t} ${k}`).toContain('Asha'); expect(m).not.toMatch(/[{}]/); expect(m.length).toBeGreaterThan(40);
    }
  });
  it('says the status, in words, with the English word beside the Hindi and Odia', () => {
    expect(render('en', 4)).toContain('ROUTINE'); expect(render('en', 3)).toContain('URGENT'); expect(render('en', 2)).toContain('VERY URGENT'); expect(render('en', 1)).toContain('IMMEDIATE');
    for (const l of ['hi', 'or'] as const) for (const t of TIERS) expect(render(l, t)).toContain(STATUS_WORD.en[t]);
  });
  it('says what to do: wait, moved up, stay close to the desk, or move ahead quickly', () => {
    expect(render('en', 4)).toMatch(/wait a little while/); expect(render('en', 3)).toMatch(/moved up the queue/); expect(render('en', 2)).toMatch(/moved up the queue.*close to the desk/); expect(render('en', 1)).toMatch(/immediate attention.*move ahead quickly/);
    expect(render('en', 3, 'moved_down')).toMatch(/moved slightly down the queue.*still be seen/);
  });
  it('only the IMMEDIATE message names the facility (where to go)', () => {
    expect(render('en', 1)).toContain('Seed PHC'); for (const t of [2, 3, 4] as Tier[]) expect(render('en', t)).not.toContain('Seed PHC');
    expect(render('hi', 1)).toContain('Seed PHC'); expect(render('or', 1)).toContain('Seed PHC');
  });
  it('every message ends with how to stop, in its own language', () => {
    for (const l of LANGS) for (const t of TIERS) expect(render(l, t)).toMatch(/STOP/);
    expect(render('en', 4)).toMatch(/Reply STOP to stop these messages\.$/);
  });
  it('is in the right script: Hindi in Devanagari, Odia in Odia, and no Bengali or stray script anywhere', () => {
    for (const t of TIERS) {
      expect(render('hi', t)).toMatch(/[ऀ-ॿ]/); expect(render('or', t)).toMatch(/[଀-୿]/); expect(render('en', t)).not.toMatch(/[ऀ-෿]/);
      expect(render('or', t)).not.toMatch(/[ঀ-৿]/); expect(render('hi', t)).not.toMatch(/[଀-୿]/);
    }
  });
  it('never says why the person is here: no symptom, condition, result or advice words', () => {
    for (const l of LANGS) for (const t of TIERS) for (const k of ['status', 'moved_down'] as const) expect(render(l, t, k, 'Asha')).not.toMatch(/fever|pain|pregnan|bleed|diagnos|medicine|tablet|dose|blood pressure|chest/i);
  });
  it('uses the first name only, and cleans odd names', () => {
    expect(firstName('Meera Kumari Das')).toBe('Meera'); expect(firstName('  Ravi ')).toBe('Ravi'); expect(firstName(null)).toBe('there'); expect(firstName('{evil}')).toBe('evil'); expect(firstName('x'.repeat(100))).toHaveLength(30);
  });
  it('a name or facility cannot inject a placeholder into the template', () => {
    const m = render('en', 1, 'status', '{facility}', 'A{b}c'); expect(m).not.toMatch(/[{}]/); expect(m).toContain('Hi facility,'); expect(m).toContain('Abc triage desk');
  });
  it('any language other than Hindi or Odia means English', () => { expect(asLang('ta')).toBe('en'); expect(asLang(null)).toBe('en'); expect(asLang('hi')).toBe('hi'); expect(asLang('or')).toBe('or'); });
});

describe('what each message costs (segments)', () => {
  it('plain English is 1 or 2 segments; Hindi and Odia use more because they travel as Unicode', () => {
    for (const t of TIERS) expect(segmentCount(render('en', t)), `en ${t}`).toBeLessThanOrEqual(2);
    for (const t of TIERS) { expect(segmentCount(render('hi', t))).toBeGreaterThanOrEqual(2); expect(segmentCount(render('or', t))).toBeGreaterThanOrEqual(2); }
  });
  it('counts the boundaries correctly', () => {
    expect(segmentCount('a'.repeat(160))).toBe(1); expect(segmentCount('a'.repeat(161))).toBe(2); expect(segmentCount('नमस्ते'.repeat(11))).toBeGreaterThanOrEqual(1);
    expect(segmentCount('अ'.repeat(70))).toBe(1); expect(segmentCount('अ'.repeat(71))).toBe(2); expect(segmentCount('अ'.repeat(134))).toBe(2); expect(segmentCount('अ'.repeat(135))).toBe(3);
  });
});

describe('which message to send', () => {
  it('the first one is the status; the same news is never sent twice', () => {
    expect(planKind(null, 4)).toBe('status'); expect(planKind(3, 3)).toBe('none');
  });
  it('a more urgent status sends the new status; a less urgent one sends the gentle "moved down"', () => {
    expect(planKind(4, 2)).toBe('status'); expect(planKind(2, 3)).toBe('moved_down'); expect(planKind(1, 4)).toBe('moved_down');
  });
});

describe('phone numbers', () => {
  it('a 10-digit Indian mobile becomes +91, with or without 0, 91 or +91 and spaces or dashes', () => {
    for (const x of ['9876543210', '09876543210', '919876543210', '+91 98765 43210', '98765-43210', ' 9876543210 ']) expect(toE164(x), x).toBe('+919876543210');
  });
  it('refuses anything that is not clearly a mobile number; a wrong number is never guessed', () => {
    for (const x of ['', null, undefined, '12345', '5876543210', '98765432100', '+91123', 'abc', '98765 4321']) expect(toE164(x as never), String(x)).toBeNull();
  });
  it('keeps a number written with + and a country code', () => { expect(toE164('+44 7700 900123')).toBe('+447700900123'); expect(toE164('+1')).toBeNull(); });
});

const ctx = (o: Partial<NotifyContext> = {}): NotifyContext => ({ patientId: 'p1', facilityId: 'f1', facilityName: 'Seed PHC', fullName: 'Asha Rao', language: 'hi', phone: '9876543210', consentActive: true, optedOut: false, lastTier: null, ...o });
function setup(c: NotifyContext | null = ctx(), sender: SmsSender = makeMockSender()) {
  const logs: SmsLogRow[] = []; const revoked: string[] = [];
  const store: SmsStore = { context: async () => c, log: async r => { logs.push(r); }, revokeByPhone: async p => { revoked.push(p); return 1; } };
  return { svc: makeStatusSms(store, sender), logs, revoked, sender };
}

describe('after a sign-off', () => {
  it('sends ONE message in the patient\'s language to the registered number, and logs ids only', async () => {
    const { svc, logs, sender } = setup(); const r = await svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'orange' });
    expect(r).toMatchObject({ status: 'sent', language: 'hi', kind: 'status' }); const sent = (sender as ReturnType<typeof makeMockSender>).sent;
    expect(sent).toHaveLength(1); expect(sent[0]!.to).toBe('+919876543210'); expect(sent[0]!.body).toContain('Asha'); expect(sent[0]!.body).not.toContain('Rao'); expect(sent[0]!.body).toContain('VERY URGENT');
    expect(logs).toEqual([expect.objectContaining({ encounterId: 'e1', kind: 'status', tier: 2, language: 'hi', result: 'sent', provider: 'mock', providerId: 'MOCK1' })]);
    expect(JSON.stringify(logs)).not.toMatch(/9876543210|Asha/);
  });
  it('sends nothing without the status-message consent, or without a usable number, and says why', async () => {
    for (const [o, reason] of [[{ consentActive: false }, 'no_consent'], [{ phone: null }, 'no_phone'], [{ phone: '12345' }, 'bad_phone']] as const) {
      const { svc, logs, sender } = setup(ctx(o)); const r = await svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'red' });
      expect(r).toMatchObject({ status: 'skipped', reason }); expect((sender as ReturnType<typeof makeMockSender>).sent).toHaveLength(0); expect(logs[0]).toMatchObject({ result: 'skipped', reason });
    }
  });
  it('English when the language is anything else', async () => {
    const { svc, sender } = setup(ctx({ language: 'ta' })); await svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'green' }); expect((sender as ReturnType<typeof makeMockSender>).sent[0]!.body).toMatch(/^Hi Asha, your status is ROUTINE/);
  });
  it('the same status is not sent twice; a lower status sends "moved down"; a higher one sends the new status', async () => {
    const same = setup(ctx({ lastTier: 3 })); expect((await same.svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'yellow' })).reason).toBe('duplicate'); expect(same.logs).toHaveLength(0);
    const down = setup(ctx({ lastTier: 2, language: 'en' })); expect((await down.svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'yellow' })).kind).toBe('moved_down'); expect((down.sender as ReturnType<typeof makeMockSender>).sent[0]!.body).toMatch(/moved slightly down/);
    const up = setup(ctx({ lastTier: 4, language: 'en' })); expect((await up.svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'red' })).kind).toBe('status'); expect((up.sender as ReturnType<typeof makeMockSender>).sent[0]!.body).toMatch(/IMMEDIATE/);
  });
  it('a failure never throws: it is logged as failed, with the reason in words and no number or text', async () => {
    const boom: SmsSender = { name: 'textbee', configured: true, send: async () => { throw new SmsError('busy', 'busy'); } };
    const { svc, logs } = setup(ctx(), boom); expect(await svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'red' })).toMatchObject({ status: 'failed', reason: 'provider_error' });
    expect(logs[0]).toMatchObject({ result: 'failed', reason: 'provider_error', provider: 'textbee' }); expect(JSON.stringify(logs)).not.toMatch(/9876543210/);
  });
  it('a recipient who replied STOP to the provider is opted out here too', async () => {
    const stopped: SmsSender = { name: 'textbee', configured: true, send: async () => { throw new SmsError('opted_out', 'x'); } };
    const { svc, revoked, logs } = setup(ctx(), stopped); expect(await svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'red' })).toMatchObject({ status: 'skipped', reason: 'opted_out' });
    expect(revoked).toEqual(['+919876543210']); expect(logs[0]).toMatchObject({ result: 'skipped', reason: 'opted_out' });
  });
  it('a number that has texted STOP is skipped first, even when this facility does not ask for the text-message consent', async () => {
    for (const consentActive of [false, true]) {
      const sender = makeMockSender(); const logs: SmsLogRow[] = [];
      const store: SmsStore = { context: async () => ctx({ optedOut: true, consentActive }), log: async r => { logs.push(r); }, revokeByPhone: async () => 0 };
      const r = await makeStatusSms(store, sender, '+91', false).afterSignOff({ encounterId: 'e1', effectiveUrgency: 'red' });
      expect(r).toMatchObject({ status: 'skipped', reason: 'opted_out' }); expect(sender.sent).toHaveLength(0); expect(logs).toEqual([expect.objectContaining({ result: 'skipped', reason: 'opted_out', provider: 'mock' })]);
    }
  });
  it('an invalid number is skipped as a bad phone; an unknown encounter or an unset-up database skips quietly', async () => {
    const bad: SmsSender = { name: 'textbee', configured: true, send: async () => { throw new SmsError('invalid_number', 'x'); } };
    expect((await setup(ctx(), bad).svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'red' })).reason).toBe('bad_phone');
    expect((await setup(null).svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'red' })).status).toBe('skipped');
    const store: SmsStore = { context: async () => { throw new Error('relation does not exist'); }, log: async () => {}, revokeByPhone: async () => 0 };
    expect((await makeStatusSms(store, makeMockSender()).afterSignOff({ encounterId: 'e1', effectiveUrgency: 'red' })).reason).toBe('not_configured');
  });
  it('an unknown urgency is ignored', async () => { expect((await setup().svc.afterSignOff({ encounterId: 'e1', effectiveUrgency: 'purple' })).status).toBe('skipped'); });
});

const okFetch = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
const cfg = { baseUrl: 'http://localhost:3001/api/v1/', apiKey: 'secret-key', deviceId: 'dev123' };

describe('TextBee sender', () => {
  it('posts JSON to the send-sms address with the key in a header, and the key is never in the URL', async () => {
    const f = okFetch(200, { data: { smsBatchId: 'B123', recipientCount: 1 } }); const r = await makeTextbeeSender(cfg, f as never).send('+919876543210', 'Hello');
    expect(r).toEqual({ id: 'B123' }); const [url, init] = f.mock.calls[0]!; expect(String(url)).toBe('http://localhost:3001/api/v1/gateway/send-sms'); expect(String(url)).not.toContain('secret-key');
    expect(init.method).toBe('POST'); expect((init.headers as Record<string, string>)['x-api-key']).toBe('secret-key'); expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({ recipients: ['+919876543210'], message: 'Hello', deviceId: 'dev123' });
  });
  it('leaves the device out when none is set, so TextBee uses the default device', async () => {
    const f = okFetch(200, { data: { smsBatchId: 'B1' } }); await makeTextbeeSender({ ...cfg, deviceId: undefined }, f as never).send('+919876543210', 'x');
    expect(JSON.parse(String(f.mock.calls[0]![1].body))).not.toHaveProperty('deviceId');
  });
  it('accepts an address with or without a trailing slash', async () => {
    for (const baseUrl of ['http://localhost:3001/api/v1', 'http://localhost:3001/api/v1/', 'http://localhost:3001/api/v1///']) { const f = okFetch(200, { data: { smsBatchId: 'B' } }); await makeTextbeeSender({ ...cfg, baseUrl }, f as never).send('+919876543210', 'x'); expect(String(f.mock.calls[0]![0])).toBe('http://localhost:3001/api/v1/gateway/send-sms'); }
  });
  it('reads success from the direct push answer too, which has no batch id', async () => {
    const r = await makeTextbeeSender(cfg, okFetch(200, { data: { successCount: 1, failureCount: 0, responses: [] } }) as never).send('+919876543210', 'x'); expect(r.id).toMatch(/^textbee-\d+$/);
  });
  it('a push that reached no phone is a failure even when the answer is 200', async () => {
    await expect(makeTextbeeSender(cfg, okFetch(200, { data: { successCount: 0, failureCount: 1 } }) as never).send('+919876543210', 'x')).rejects.toMatchObject({ kind: 'rejected' });
  });
  it('is not configured without an address and a key, and then sends nothing', async () => {
    for (const c of [{}, { baseUrl: 'http://x/api/v1' }, { apiKey: 'k' }, { baseUrl: '  ', apiKey: 'k' }]) { const f = vi.fn(); const s = makeTextbeeSender(c, f as never); expect(s.configured).toBe(false); await expect(s.send('+919876543210', 'x')).rejects.toMatchObject({ kind: 'not_configured' }); expect(f).not.toHaveBeenCalled(); }
  });
  it('turns the answers into specific errors without surfacing the body', async () => {
    const run = (status: number, body: unknown): Promise<SmsError> => makeTextbeeSender(cfg, okFetch(status, body) as never).send('+919876543210', 'x').then(() => { throw new Error('expected a failure'); }, e => e as SmsError);
    expect((await run(401, {})).kind).toBe('auth'); expect((await run(403, {})).kind).toBe('auth'); expect((await run(429, {})).kind).toBe('busy'); expect((await run(503, {})).kind).toBe('busy');
    expect((await run(400, { success: false, error: 'SECRET BODY 9876543210' })).kind).toBe('rejected'); const e = await run(400, { error: 'SECRET BODY 9876543210' }); expect(e.message).not.toMatch(/SECRET|9876543210/);
  });
  it('a network failure is a "network" error, and a hang is cut off', async () => {
    await expect(makeTextbeeSender(cfg, vi.fn().mockRejectedValue(new Error('down')) as never).send('+919876543210', 'x')).rejects.toMatchObject({ kind: 'network' });
    const hang = vi.fn((_u: unknown, init: { signal: AbortSignal }) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))));
    await expect(makeTextbeeSender({ ...cfg, timeoutMs: 20 }, hang as never).send('+919876543210', 'x')).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('TextBee webhook signature', () => {
  const secret = 'a-long-shared-secret-123456'; const body = JSON.stringify({ webhookEvent: 'MESSAGE_RECEIVED', sender: '+919876543210', message: 'STOP' });
  const sign = (s = secret, b = body) => createHmac('sha256', s).update(b).digest('hex');
  it('accepts the signature TextBee computes: HMAC-SHA256 of the exact body, as hex', () => { expect(textbeeSignatureValid(secret, body, sign())).toBe(true); expect(textbeeSignatureValid(secret, body, sign().toUpperCase())).toBe(true); });
  it('refuses a wrong secret, a changed body, and a missing, short or malformed signature', () => {
    expect(textbeeSignatureValid(secret, body, sign('other-secret-value-1234567'))).toBe(false); expect(textbeeSignatureValid(secret, body + ' ', sign())).toBe(false);
    expect(textbeeSignatureValid(secret, body, undefined)).toBe(false); expect(textbeeSignatureValid(secret, body, '')).toBe(false); expect(textbeeSignatureValid(secret, body, 'abc')).toBe(false); expect(textbeeSignatureValid('', body, sign())).toBe(false);
  });
});

describe('stop words', () => {
  it('recognises the words that mean stop, in any case, and nothing else', () => {
    for (const w of ['STOP', 'stop', ' Stop ', 'STOPALL', 'unsubscribe', 'CANCEL', 'end', 'QUIT']) expect(isStopWord(w), w).toBe(true);
    for (const w of ['please do not stop', 'stop it now', 'yes', '', undefined, 'STOP2']) expect(isStopWord(w as never), String(w)).toBe(false);
  });
});
