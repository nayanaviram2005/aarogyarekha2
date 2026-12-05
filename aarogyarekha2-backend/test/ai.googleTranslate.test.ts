import { describe, expect, it } from 'vitest';
import { AiError } from '../src/ai/provider.js';
import { makeGoogleTranslator, translateTextsWithGoogle, type GoogleTranslator } from '../src/ai/googleTranslate.js';

type Call = { url: string; init: RequestInit };
const ok = (calls: Call[], translations: string[]): typeof fetch =>
  (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ data: { translations: translations.map(translatedText => ({ translatedText })) } }), { status: 200, headers: { 'content-type': 'application/json' } }); }) as unknown as typeof fetch;

describe('Google translation client', () => {
  it('is not supported without a key', async () => {
    const t = makeGoogleTranslator({});
    expect(t.supported).toBe(false);
    await expect(t.translate({ texts: ['Is there chest pain?'], from: 'en', to: 'hi' })).rejects.toMatchObject({ kind: 'not_configured' });
  });
  it('sends the key as a header, not in the address, and the texts with source and target', async () => {
    const calls: Call[] = [];
    const t = makeGoogleTranslator({ GOOGLE_TRANSLATE_API_KEY: 'g-key' }, ok(calls, ['क्या सीने में दर्द है?', 'ଛାତିରେ ଯନ୍ତ୍ରଣା ଅଛି କି?']));
    const r = await t.translate({ texts: ['Is there chest pain?', 'Is there chest pain too?'], from: 'en', to: 'hi' });
    expect(r).toHaveLength(2);
    expect(calls[0]!.url).toBe('https://translation.googleapis.com/language/translate/v2');
    expect(calls[0]!.url).not.toContain('g-key');
    expect((calls[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('g-key');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ q: ['Is there chest pain?', 'Is there chest pain too?'], target: 'hi', source: 'en', format: 'text' });
  });
  it('detects the source when none is given, and uses the Odia code', async () => {
    const calls: Call[] = [];
    await makeGoogleTranslator({ GOOGLE_TRANSLATE_API_KEY: 'k' }, ok(calls, ['x'])).translate({ texts: ['a'], from: 'auto', to: 'or' });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ q: ['a'], target: 'or', format: 'text' });
  });
  it('turns the HTML entities Google sometimes returns back into plain characters', async () => {
    const calls: Call[] = [];
    const r = await makeGoogleTranslator({ GOOGLE_TRANSLATE_API_KEY: 'k' }, ok(calls, ['क्या मरीज़ का &quot;बुखार&quot; है &amp; खाँसी &#39;भी&#39;?'])).translate({ texts: ['a'], from: 'en', to: 'hi' });
    expect(r[0]).toBe('क्या मरीज़ का "बुखार" है & खाँसी \'भी\'?');
  });
  it('rejects unknown languages, empty, too many and over-long texts without calling out', async () => {
    const calls: Call[] = [];
    const t = makeGoogleTranslator({ GOOGLE_TRANSLATE_API_KEY: 'k' }, ok(calls, ['x']));
    for (const a of [{ texts: ['a'], from: 'en', to: 'xx' }, { texts: ['a'], from: 'zz', to: 'hi' }, { texts: [], from: 'en', to: 'hi' }, { texts: ['  '], from: 'en', to: 'hi' }, { texts: Array(33).fill('a'), from: 'en', to: 'hi' }, { texts: ['x'.repeat(2001)], from: 'en', to: 'hi' }])
      await expect(t.translate(a)).rejects.toMatchObject({ kind: 'rejected' });
    expect(calls).toHaveLength(0);
  });
  it('treats a reply with the wrong shape or count as unusable', async () => {
    const calls: Call[] = [];
    await expect(makeGoogleTranslator({ GOOGLE_TRANSLATE_API_KEY: 'k' }, ok(calls, [])).translate({ texts: ['a'], from: 'en', to: 'hi' })).rejects.toMatchObject({ kind: 'bad_response' });
    await expect(makeGoogleTranslator({ GOOGLE_TRANSLATE_API_KEY: 'k' }, ok(calls, ['x', 'y'])).translate({ texts: ['a'], from: 'en', to: 'hi' })).rejects.toBeInstanceOf(AiError);
  });
});

describe('translating generated questions safely', () => {
  const fake = (reply: (texts: string[]) => string[]): GoogleTranslator & { sent: string[][] } => {
    const sent: string[][] = [];
    return { name: 'google', model: 'translation-v2', supported: true, sent, translate: async ({ texts }) => { sent.push(texts); return reply(texts); } };
  };
  const known = { names: ['Anita Rao'], identifiers: ['AR-0001', '+919876543210'] };

  it('hides the patient name from the service and puts it back afterwards', async () => {
    const t = fake(texts => texts.map(x => `क्या ${x.match(/\[\[NAME_\d+\]\]/)![0]} को बुखार है?`));
    const o = await translateTextsWithGoogle(t, ['Does Anita Rao have a fever?'], 'en', 'hi', known);
    expect(JSON.stringify(t.sent)).not.toContain('Anita'); expect(o.translated[0]).toBe('क्या Anita Rao को बुखार है?');
  });
  it('drops a translation that lost the hidden name, or reads like a diagnosis, instead of showing it', async () => {
    const lost = await translateTextsWithGoogle(fake(() => ['क्या बुखार है?']), ['Does Anita Rao have a fever?'], 'en', 'hi', known);
    expect(lost.translated).toEqual([null]);
    const diag = await translateTextsWithGoogle(fake(() => ['The patient has pneumonia and should take antibiotics']), ['Is there a cough?'], 'en', 'hi', known);
    expect(diag.translated).toEqual([null]);
  });
  it('drops an absurdly long answer', async () => {
    const o = await translateTextsWithGoogle(fake(() => ['क'.repeat(400)]), ['Fever?'], 'en', 'hi', known);
    expect(o.translated).toEqual([null]);
  });
  it('translates several questions in one call and keeps their order', async () => {
    const t = fake(texts => texts.map((_, i) => `अनुवाद ${i + 1}`));
    const o = await translateTextsWithGoogle(t, ['One?', 'Two?', 'Three?'], 'en', 'or', known);
    expect(t.sent).toHaveLength(1); expect(o.translated).toEqual(['अनुवाद 1', 'अनुवाद 2', 'अनुवाद 3']);
  });
});
