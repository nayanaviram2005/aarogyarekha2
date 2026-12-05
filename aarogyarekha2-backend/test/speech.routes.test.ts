import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { AiError } from '../src/ai/provider.js';
import type { Speaker } from '../src/ai/tts.js';
import type { Deps, UserReader, UserWriter } from '../src/deps.js';

const F = '22222222-2222-4222-8222-222222222222';
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WAVE'), Buffer.alloc(60, 1)]);

const make = async (speaker: Speaker | undefined, roles: string[] = ['nurse']) => {
  const reader = (): UserReader => ({
    getPatient: async () => null, getIdentifiers: async () => [], getEncounter: async () => null, getVitals: async () => [], listPatients: async () => [], getQueue: async () => [],
    getEncounterSummary: async () => null, getMe: async () => ({ displayName: null, memberships: roles.map(role => ({ facilityId: F, facilityName: null, facilityType: null, role })) }), listFacilities: async () => [], getFacility: async () => null, getReferral: async () => null, listReferrals: async () => [], getConsents: async () => [], getNames: async () => ({}),
    listDocuments: async () => [], getDocument: async () => null, getExtraction: async () => null,
  });
  const deps: Deps = {
    verifyToken: async t => (t === 'staff' ? { userId: 'u1' } : null), userReader: reader, userWriter: () => ({}) as UserWriter,
    assess: async () => { throw new Error('unused'); }, review: async () => { throw new Error('unused'); }, sendReferral: async () => { throw new Error('unused'); },
    translator: { name: 'mock', model: 'mock', generate: async () => ({ text: '{}', provider: 'mock', model: 'mock' }) },
    ...(speaker ? { speaker } : {}),
    saveSymptomTranslations: async () => {}, logExternalRun: async () => {},
    readText: async () => ({ engine: 'mock', engineVersion: null, text: '', confidence: 1, language: null }), finishUpload: async () => {}, failUpload: async () => {}, saveExtraction: async () => ({ extractionId: 'x' }),
    audit: async () => {},
  };
  return buildApp({ allowedOrigins: [] }, deps);
};
const say = (app: Awaited<ReturnType<typeof make>>, payload: unknown, token = 'staff') =>
  app.inject({ method: 'POST', url: '/speech', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
const fake = (over: Partial<Speaker> = {}): Speaker & { seen: { text: string; language: string }[] } => {
  const seen: { text: string; language: string }[] = [];
  return { name: 'sarvam', model: 'bulbul:v3', supported: true, seen, speak: async a => { seen.push(a); return { audio: WAV, mime: 'audio/wav', provider: 'sarvam', model: 'bulbul:v3' }; }, ...over };
};

describe('POST /speech', () => {
  it('returns the audio for a question', async () => {
    const sp = fake(); const app = await make(sp);
    const r = await say(app, { text: 'Is there chest pain?', language: 'hi' });
    expect(r.statusCode).toBe(200); expect(r.headers['content-type']).toMatch(/audio\/wav/); expect(r.rawPayload.subarray(0, 4).toString()).toBe('RIFF');
    expect(sp.seen).toEqual([{ text: 'Is there chest pain?', language: 'hi' }]);
  });
  it('needs sign-in and a clinical role', async () => {
    const sp = fake();
    expect((await say(await make(sp), { text: 'x', language: 'en' }, 'nobody')).statusCode).toBe(401);
    expect((await say(await make(sp, ['receptionist']), { text: 'x', language: 'en' })).statusCode).toBe(403);
    expect(sp.seen).toHaveLength(0);
  });
  it('says it is not set up when there is no key, so the screen falls back to the browser voice', async () => {
    expect((await say(await make(undefined), { text: 'x', language: 'en' })).statusCode).toBe(503);
    expect((await say(await make(fake({ supported: false })), { text: 'x', language: 'en' })).statusCode).toBe(503);
  });
  it('rejects bad bodies before calling the service', async () => {
    const sp = fake(); const app = await make(sp);
    for (const b of [{ text: '', language: 'en' }, { text: 'x'.repeat(301), language: 'en' }, { text: 'x', language: 'ta' }, { text: 'x', language: 'en', extra: 1 }, {}])
      expect((await say(app, b)).statusCode, JSON.stringify(b).slice(0, 40)).toBe(400);
    expect(sp.seen).toHaveLength(0);
  });
  it('does not send text that looks like personal details to the outside voice', async () => {
    const sp = fake(); const app = await make(sp);
    for (const text of ['Call 9876543210 about the fever?', 'Mail ravi@example.com for the result?', 'Is Mr Das still in pain?'])
      expect((await say(app, { text, language: 'en' })).statusCode, text).toBe(400);
    expect(sp.seen).toHaveLength(0);
  });
  it('reports a service failure as a retryable error', async () => {
    const app = await make(fake({ speak: async () => { throw new AiError('network', 'down', 'secret detail'); } }));
    const r = await say(app, { text: 'x', language: 'en' });
    expect(r.statusCode).toBe(502); expect(r.body).not.toContain('secret detail');
  });
});
