import { describe, expect, it } from 'vitest';
import { translateTranscript } from '../src/ai/transcriptTranslate.js';
import type { GoogleTranslator } from '../src/ai/googleTranslate.js';

const known = { names: ['Anita Rao'], identifiers: ['AR-0001'] };
const google = (seen: { texts: string[]; from: string; to: string }[], supported = true): GoogleTranslator => ({ name: 'google', model: 'translation-v2', supported, translate: async a => { seen.push(a); return a.texts.map(() => 'Fever for three days'); } });
const sarvam = (seen: string[]) => ({ name: 'sarvam' as const, model: 'sarvam-translate:v1', supported: true, translate: async (a: { text: string }) => { seen.push(a.text); return 'From Sarvam'; } });
const gemini = { name: 'gemini' as const, model: 'm', generate: async () => ({ text: '{}', provider: 'gemini' as const, model: 'm' }) };

describe('translating a spoken complaint to English', () => {
  it('uses Google when it is set up, before Sarvam', async () => {
    const g: { texts: string[]; from: string; to: string }[] = []; const s: string[] = [];
    const r = await translateTranscript({ googleTranslator: google(g), textTranslator: sarvam(s), translator: gemini }, 'teen din se bukhar', 'hi', known);
    expect(r).toEqual({ text: 'Fever for three days', provider: 'google', model: 'translation-v2' }); expect(g[0]).toMatchObject({ from: 'hi', to: 'en' }); expect(s).toHaveLength(0);
  });
  it('falls back to Sarvam when Google is not set up', async () => {
    const s: string[] = [];
    const r = await translateTranscript({ googleTranslator: google([], false), textTranslator: sarvam(s), translator: gemini }, 'bukhar', 'hi', known);
    expect(r?.provider).toBe('sarvam');
  });
  it('sends nothing when the speech was already English or the language is unknown', async () => {
    const g: { texts: string[]; from: string; to: string }[] = [];
    for (const from of ['en', 'auto', 'other', '']) expect(await translateTranscript({ googleTranslator: google(g), translator: gemini }, 'fever', from, known)).toBeNull();
    expect(g).toHaveLength(0);
  });
  it('hides the patient name from Google', async () => {
    const g: { texts: string[]; from: string; to: string }[] = [];
    await translateTranscript({ googleTranslator: google(g), translator: gemini }, 'Anita Rao ko bukhar hai', 'hi', known);
    expect(JSON.stringify(g)).not.toContain('Anita');
  });
  it('returns nothing, not an error, when Google fails', async () => {
    const bad: GoogleTranslator = { name: 'google', model: 'translation-v2', supported: true, translate: async () => { throw new Error('down'); } };
    expect(await translateTranscript({ googleTranslator: bad, translator: gemini }, 'bukhar', 'hi', known)).toBeNull();
  });
});
