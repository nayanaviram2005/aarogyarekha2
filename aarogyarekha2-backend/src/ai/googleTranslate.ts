import { AiError, postJson, type AiEnvValues } from './provider.js';
import { assertClean, redact, restore } from './redact.js';
import { checkNonDiagnostic } from '../guard/nonDiagnostic.js';
import type { TranslateItem, TranslateOutcome } from './translate.js';

export const GOOGLE_TRANSLATE_MAX_TEXTS = 8;
export const GOOGLE_TRANSLATE_MAX_CHARS = 300;
const CLIENT_MAX_TEXTS = 32;
const CLIENT_MAX_CHARS = 2000;
const GOOGLE_CODES: Record<string, string> = { en: 'en', hi: 'hi', or: 'or', bn: 'bn', kn: 'kn', ml: 'ml', mr: 'mr', pa: 'pa', ta: 'ta', te: 'te', gu: 'gu', as: 'as', ur: 'ur', ne: 'ne', sa: 'sa', sd: 'sd' };

export interface GoogleTranslator {
  name: 'google'; model: 'translation-v2'; supported: boolean;
  translate(a: { texts: string[]; from: string; to: string }): Promise<string[]>;
}
type Known = { names?: (string | null | undefined)[]; identifiers?: (string | null | undefined)[] };

export const googleCode = (lang: string): string | null => GOOGLE_CODES[lang] ?? null;

export function makeGoogleTranslator(env: Partial<AiEnvValues>, fetchImpl: typeof fetch = fetch): GoogleTranslator {
  const key = env.GOOGLE_TRANSLATE_API_KEY?.trim();
  return {
    name: 'google', model: 'translation-v2', supported: !!key,
    translate: async ({ texts, from, to }) => {
      if (!key) throw new AiError('not_configured', 'The outside AI service is not set up.');
      const target = googleCode(to);
      const source = from && from !== 'auto' ? googleCode(from) : undefined;
      if (!target || (from && from !== 'auto' && !source)) throw new AiError('rejected', 'That language is not available.');
      if (texts.length === 0 || texts.length > CLIENT_MAX_TEXTS || texts.some(t => !t.trim() || t.length > CLIENT_MAX_CHARS)) throw new AiError('rejected', 'The text is empty or too long to translate.');
      const j = await postJson(fetchImpl, 'https://translation.googleapis.com/language/translate/v2', { 'x-goog-api-key': key },
        { q: texts, target, ...(source ? { source } : {}), format: 'text' }, Math.max(env.AI_TIMEOUT_MS ?? 30000, 15000), env.AI_RETRY_AFTER_MS);
      const list = (j as { data?: { translations?: { translatedText?: unknown }[] } }).data?.translations;
      if (!Array.isArray(list) || list.length !== texts.length || list.some(x => typeof x?.translatedText !== 'string' || !x.translatedText.trim()))
        throw new AiError('bad_response', 'The outside AI service sent a reply that could not be used.');
      return list.map(x => decode(String(x.translatedText)).trim());
    },
  };
}

const decode = (s: string): string => s.replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export interface GoogleOutcome { translated: (string | null)[]; sentChars: number }

export async function translateTextsWithGoogle(t: GoogleTranslator, texts: string[], from: string, to: string, known: Known): Promise<GoogleOutcome> {
  const red = texts.map(x => { const r = redact(x, known); assertClean(r.text, known); return r; });
  const out = await t.translate({ texts: red.map(r => r.text), from, to });
  const translated = out.map((text, i) => {
    const r = red[i]!;
    const ok = text.length >= 1 && text.length <= Math.max(60, texts[i]!.length * 6) && [...r.names.keys()].every(k => text.includes(k)) && checkNonDiagnostic(text.replace(/\[\[NAME_\d+\]\]/g, 'X')).allowed;
    return ok ? restore(text, r.names) : null;
  });
  return { translated, sentChars: red.reduce((n, r) => n + r.text.length, 0) };
}

export async function translateItemsWithGoogle(t: GoogleTranslator, items: TranslateItem[], from: string, known: Known): Promise<TranslateOutcome> {
  const out: TranslateOutcome = { translated: new Map(), rejected: [], sentChars: 0, sentItems: 0 };
  for (let i = 0; i < items.length; i += CLIENT_MAX_TEXTS) {
    const part = items.slice(i, i + CLIENT_MAX_TEXTS);
    const r = await translateTextsWithGoogle(t, part.map(x => x.text), from, 'en', known);
    out.sentChars += r.sentChars; out.sentItems += part.length;
    part.forEach((it, k) => { const text = r.translated[k]; if (text) out.translated.set(it.id, text); else out.rejected.push(it.id); });
  }
  return out;
}
