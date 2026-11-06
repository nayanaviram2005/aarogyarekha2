import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { AuditEvent, Deps, UserReader, UserWriter } from '../src/deps.js';
import type { EncounterRow } from '../src/fhir/project.js';
import type { ReviewResult } from '../src/review/record.js';
import type { StatusSms, StatusSmsResult } from '../src/sms/notify.js';

const P = '11111111-1111-4111-8111-111111111111', F = '22222222-2222-4222-8222-222222222222', E = '33333333-3333-4333-8333-333333333333', A = '44444444-4444-4444-8444-444444444444';
const enc = { id: E, patient_id: P, facility_id: F, status: 'submitted' } as unknown as EncounterRow;
const SECRET = 'a-long-shared-secret-123456';
const signed = (raw: string, secret = SECRET) => createHmac('sha256', secret).update(raw).digest('hex');
const received = (sender: string, message: string, extra: Record<string, unknown> = {}) => JSON.stringify({ smsId: 's1', message, deviceId: 'd1', webhookSubscriptionId: 'w1', webhookEvent: 'MESSAGE_RECEIVED', idempotencyKey: 'k1', sender, receivedAt: '2026-11-04T10:00:00.000Z', ...extra });

interface World { calls: { encounterId: string; effectiveUrgency: string }[]; sms: StatusSmsResult | Error; revoked: string[]; audits: AuditEvent[]; reviewFails: boolean; inboundOn: boolean; revokeFails: boolean }
let w: World;
const result: ReviewResult = { reviewId: 'r1', action: 'approve', fromUrgency: 'orange', effectiveUrgency: 'orange', rulesUrgency: 'orange', downgrade: false, belowRuleFloor: false, facilityId: F, patientId: P } as ReviewResult;

const make = async (withSms = true) => {
  const statusSms: StatusSms = { afterSignOff: async a => { w.calls.push(a); if (w.sms instanceof Error) throw w.sms; return w.sms; } };
  const deps = {
    verifyToken: async (t: string) => (t === 'clinician' ? { userId: 'u-c', aal: 'aal2' } : null),
    userReader: () => ({ getEncounter: async () => enc, getMe: async () => ({ displayName: 'N', memberships: [] }) }) as unknown as UserReader,
    userWriter: () => ({ hasActiveConsent: async () => true }) as unknown as UserWriter,
    review: async () => { if (w.reviewFails) throw new Error('db down'); return result; },
    ...(withSms ? { statusSms } : {}),
    ...(w.inboundOn ? { smsInbound: { secret: SECRET, defaultCountry: '+91', store: { context: async () => null, log: async () => {}, revokeByPhone: async (p: string) => { if (w.revokeFails) throw new Error('db'); w.revoked.push(p); return 1; } } } } : {}),
    audit: async (e: AuditEvent) => { w.audits.push(e); },
  } as unknown as Deps;
  return buildApp({ allowedOrigins: [] }, deps);
};
type App = Awaited<ReturnType<typeof make>>;
const review = (app: App, token: string | null = 'clinician') => app.inject({ method: 'POST', url: `/encounters/${E}/review`, payload: { action: 'approve', assessmentId: A }, headers: token ? { authorization: `Bearer ${token}` } : {} });
const inbound = (app: App, raw: string, signature: string | undefined = signed(raw), type = 'application/json') =>
  app.inject({ method: 'POST', url: '/sms/inbound', payload: raw, headers: { 'content-type': type, ...(signature ? { 'x-signature': signature } : {}) } });

beforeEach(() => { w = { calls: [], sms: { status: 'sent', language: 'hi', segments: 2, kind: 'status' }, revoked: [], audits: [], reviewFails: false, inboundOn: true, revokeFails: false }; });

describe('the sign-off sends the status message', () => {
  it('after the decision is recorded, with the effective urgency, and tells the screen what happened (no number, no text)', async () => {
    const r = await review(await make());
    expect(r.statusCode).toBe(201); expect(w.calls).toEqual([{ encounterId: E, effectiveUrgency: 'orange' }]); expect(r.json().sms).toEqual({ status: 'sent', reason: null, language: 'hi' });
    expect(JSON.stringify(r.json())).not.toMatch(/\+91|Hi |नमस्ते/);
  });
  it('audits the send with counts and codes only', async () => {
    await review(await make()); const a = w.audits.find(x => x.entityType === 'status_sms')!;
    expect(a).toMatchObject({ patientId: P, facilityId: F, outcome: 'success', details: { status: 'sent', language: 'hi', kind: 'status', segments: 2 } }); expect(JSON.stringify(a)).not.toMatch(/Test Patient|\+91/);
  });
  it('a skipped message says why (for example no consent) and is not an error', async () => {
    w.sms = { status: 'skipped', reason: 'no_consent', language: 'en' }; const r = await review(await make()); expect(r.statusCode).toBe(201); expect(r.json().sms).toMatchObject({ status: 'skipped', reason: 'no_consent' });
  });
  it('a failing or throwing sender never undoes or blocks the sign-off', async () => {
    w.sms = new Error('provider exploded'); const r = await review(await make()); expect(r.statusCode).toBe(201); expect(r.json().sms).toMatchObject({ status: 'failed' }); expect(r.json().reviewId).toBe('r1');
    w.sms = { status: 'failed', reason: 'provider_error' }; expect((await review(await make())).statusCode).toBe(201);
  });
  it('nothing is sent when the sign-off itself failed', async () => { w.reviewFails = true; const r = await review(await make()); expect(r.statusCode).toBe(502); expect(w.calls).toEqual([]); });
  it('nothing is sent for someone who is not signed in', async () => { const r = await review(await make(), null); expect(r.statusCode).toBe(401); expect(w.calls).toEqual([]); });
  it('with text messages not set up the sign-off works and has no sms field', async () => { const r = await review(await make(false)); expect(r.statusCode).toBe(201); expect(r.json()).not.toHaveProperty('sms'); });
});

describe('replies from patients (POST /sms/inbound)', () => {
  it("a signed STOP ends the number's text consents and answers with a small JSON ok", async () => {
    const app = await make(); const r = await inbound(app, received('+919876543210', 'STOP'));
    expect(r.statusCode).toBe(200); expect(r.json()).toEqual({ ok: true }); expect(w.revoked).toEqual(['+919876543210']);
  });
  it('understands the number written the way a phone reports it: with 0, without the country code, with spaces', async () => {
    const app = await make(); for (const n of ['09876543210', '9876543210', '+91 98765 43210', '919876543210']) await inbound(app, received(n, 'STOP'));
    expect(w.revoked).toEqual(['+919876543210', '+919876543210', '+919876543210', '+919876543210']);
  });
  it('accepts the other opt-out words in any case', async () => { const app = await make(); for (const b of ['stop', ' Stopall ', 'UNSUBSCRIBE', 'cancel', 'end', 'quit']) await inbound(app, received('+911111111111', b)); expect(w.revoked).toHaveLength(6); });
  it('any other reply is ignored, politely', async () => { const r = await inbound(await make(), received('+919876543210', 'when will I be called?')); expect(r.statusCode).toBe(200); expect(w.revoked).toEqual([]); });
  it('only a received message can opt a number out: a sent or failed notice that says STOP does nothing', async () => {
    const app = await make(); for (const ev of ['MESSAGE_SENT', 'MESSAGE_DELIVERED', 'MESSAGE_FAILED', 'UNKNOWN_STATE']) await inbound(app, received('+919876543210', 'STOP', { webhookEvent: ev }));
    expect(w.revoked).toEqual([]);
  });
  it('a sender that is not a usable number is ignored, not guessed', async () => { const app = await make(); for (const n of ['', '12345', 'SHOPNAME', 'AD-HDFCBK']) { const r = await inbound(app, received(n, 'STOP')); expect(r.statusCode).toBe(200); } expect(w.revoked).toEqual([]); });
  it('refuses a request without a good signature, and says nothing about why', async () => {
    const app = await make(); const raw = received('+919876543210', 'STOP');
    for (const sig of [undefined, '', 'AAAA', signed(raw, 'wrong-secret-value-1234567'), signed(raw + ' ')]) { const r = await inbound(app, raw, sig ?? ''); expect(r.statusCode).toBe(403); expect(r.body).toBe(''); }
    expect(w.revoked).toEqual([]);
  });
  it('a body tampered with after signing is refused', async () => { const sig = signed(received('+919876543210', 'hello')); const r = await inbound(await make(), received('+919876543210', 'STOP'), sig); expect(r.statusCode).toBe(403); expect(w.revoked).toEqual([]); });
  it('is checked against the exact bytes sent, so spacing in the JSON cannot be changed after signing', async () => {
    const raw = received('+919876543210', 'STOP'); const spaced = JSON.stringify(JSON.parse(raw), null, 2); const r = await inbound(await make(), spaced, signed(raw)); expect(r.statusCode).toBe(403); expect(w.revoked).toEqual([]);
  });
  it('is not set up without the signing secret: 503', async () => { w.inboundOn = false; expect((await inbound(await make(), received('+91', 'STOP'))).statusCode).toBe(503); });
  it('an opt-out that cannot be recorded is an error (so TextBee retries), not a silent success', async () => { w.revokeFails = true; const r = await inbound(await make(), received('+919876543210', 'STOP')); expect(r.statusCode).toBe(500); });
  it("the sender's number is never written to the audit log", async () => { await inbound(await make(), received('+919876543210', 'STOP')); expect(JSON.stringify(w.audits)).not.toContain('9876543210'); });
  it('broken or oversized JSON is refused before anything is checked', async () => {
    const app = await make(); const bad = await inbound(app, '{not json', signed('{not json')); expect(bad.statusCode).toBe(400);
    const big = JSON.stringify({ message: 'x'.repeat(20000) }); expect((await inbound(app, big, signed(big))).statusCode).toBe(413); expect(w.revoked).toEqual([]);
  });
  it('only POST is allowed', async () => { expect((await (await make()).inject({ method: 'GET', url: '/sms/inbound' })).statusCode).toBe(404); });
  it('other routes still take ordinary JSON, and still refuse form bodies', async () => {
    const app = await make(); expect((await review(app)).statusCode).toBe(201);
    const r = await app.inject({ method: 'POST', url: `/encounters/${E}/review`, payload: 'action=approve', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Bearer clinician' } });
    expect([400, 415]).toContain(r.statusCode);
  });
});
