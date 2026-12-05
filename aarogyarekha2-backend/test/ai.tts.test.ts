import { describe, expect, it } from 'vitest';
import { AiError } from '../src/ai/provider.js';
import { makeSpeaker, TTS_MAX_CHARS } from '../src/ai/tts.js';

const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WAVE'), Buffer.alloc(60, 1)]);
const ok = (calls: { url: string; init: RequestInit }[], audios: unknown = [wav.toString('base64')]): typeof fetch =>
  (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ audios }), { status: 200, headers: { 'content-type': 'application/json' } }); }) as unknown as typeof fetch;

describe('Sarvam text to speech', () => {
  it('is not supported without a key, and refuses to speak', async () => {
    const s = makeSpeaker({});
    expect(s.supported).toBe(false);
    await expect(s.speak({ text: 'Is there chest pain?', language: 'en' })).rejects.toMatchObject({ kind: 'not_configured' });
  });

  it('sends the key as a header and the question with the right language code', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const s = makeSpeaker({ SARVAM_API_KEY: 'k-test' }, ok(calls));
    const r = await s.speak({ text: '  Is there   chest pain? ', language: 'or' });
    expect(r.mime).toBe('audio/wav'); expect(r.audio.subarray(0, 4).toString()).toBe('RIFF');
    expect(calls[0]!.url).toBe('https://api.sarvam.ai/text-to-speech');
    expect((calls[0]!.init.headers as Record<string, string>)['api-subscription-key']).toBe('k-test');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({ text: 'Is there chest pain?', target_language_code: 'od-IN', model: 'bulbul:v3', speaker: 'shubh' });
  });

  it('maps Hindi and English, and honours a chosen model and voice', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const s = makeSpeaker({ SARVAM_API_KEY: 'k', SARVAM_TTS_MODEL: 'bulbul:v4-flash', SARVAM_TTS_SPEAKER: 'priya' }, ok(calls));
    await s.speak({ text: 'a', language: 'hi' }); await s.speak({ text: 'b', language: 'en' });
    expect(calls.map(c => JSON.parse(String(c.init.body)).target_language_code)).toEqual(['hi-IN', 'en-IN']);
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ model: 'bulbul:v4-flash', speaker: 'priya' });
  });

  it('rejects an unknown language, empty text and over-long text without calling out', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const s = makeSpeaker({ SARVAM_API_KEY: 'k' }, ok(calls));
    for (const a of [{ text: 'x', language: 'ta' }, { text: '   ', language: 'en' }, { text: 'x'.repeat(TTS_MAX_CHARS + 1), language: 'en' }])
      await expect(s.speak(a)).rejects.toMatchObject({ kind: 'rejected' });
    expect(calls).toHaveLength(0);
  });

  it('treats a reply that is not a wav file as unusable', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    await expect(makeSpeaker({ SARVAM_API_KEY: 'k' }, ok(calls, [Buffer.from('not audio at all, just words').toString('base64')])).speak({ text: 'a', language: 'en' })).rejects.toBeInstanceOf(AiError);
    await expect(makeSpeaker({ SARVAM_API_KEY: 'k' }, ok(calls, [])).speak({ text: 'a', language: 'en' })).rejects.toMatchObject({ kind: 'bad_response' });
  });
});
