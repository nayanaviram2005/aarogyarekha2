import { AiError, postJson, type AiEnvValues } from './provider.js';

export const TTS_LANGUAGES = new Set(['en', 'hi', 'or']);
export const TTS_MAX_CHARS = 300;
export const SARVAM_TTS_DEFAULT_MODEL = 'bulbul:v3';
export const SARVAM_TTS_DEFAULT_SPEAKER = 'shubh';
const CODES: Record<string, string> = { en: 'en-IN', hi: 'hi-IN', or: 'od-IN' };

export interface Speech { audio: Buffer; mime: 'audio/wav'; provider: 'sarvam'; model: string }
export interface Speaker { name: 'sarvam'; model: string; supported: boolean; speak(a: { text: string; language: string }): Promise<Speech> }

export function makeSpeaker(env: Partial<AiEnvValues>, fetchImpl: typeof fetch = fetch): Speaker {
  const key = env.SARVAM_API_KEY?.trim();
  const model = env.SARVAM_TTS_MODEL?.trim() || SARVAM_TTS_DEFAULT_MODEL;
  const speaker = env.SARVAM_TTS_SPEAKER?.trim() || SARVAM_TTS_DEFAULT_SPEAKER;
  const base = (env.SARVAM_BASE_URL?.trim() || 'https://api.sarvam.ai').replace(/\/+$/, '');
  return {
    name: 'sarvam', model, supported: !!key,
    speak: async ({ text, language }) => {
      if (!key) throw new AiError('not_configured', 'The outside AI service is not set up.');
      const code = CODES[language];
      if (!code) throw new AiError('rejected', 'That spoken language is not available.');
      const clean = text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!clean || clean.length > TTS_MAX_CHARS) throw new AiError('rejected', 'The text is empty or too long to read aloud.');
      const j = await postJson(fetchImpl, `${base}/text-to-speech`, { 'api-subscription-key': key },
        { text: clean, target_language_code: code, model, speaker, pace: 0.95, speech_sample_rate: 22050 }, Math.max(env.AI_TIMEOUT_MS ?? 30000, 30000), env.AI_RETRY_AFTER_MS);
      const first = (j as { audios?: unknown }).audios;
      const b64 = Array.isArray(first) && typeof first[0] === 'string' ? first[0] : '';
      const audio = Buffer.from(b64, 'base64');
      const wav = audio.length > 44 && audio.subarray(0, 4).toString('latin1') === 'RIFF' && audio.subarray(8, 12).toString('latin1') === 'WAVE';
      if (!wav) throw new AiError('bad_response', 'The outside AI service sent a reply that could not be used.');
      return { audio, mime: 'audio/wav', provider: 'sarvam', model };
    },
  };
}
