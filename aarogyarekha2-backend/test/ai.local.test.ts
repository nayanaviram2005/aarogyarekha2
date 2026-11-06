import { describe, expect, it, vi } from 'vitest';
import { AiEnv, AiError, DEFAULT_LOCAL_URL, envForTask, makeProvider } from '../src/ai/provider.js';
import { makeVision, parseVisionReply } from '../src/ai/vision.js';

const chat = (content: string) => ({ choices: [{ message: { content } }] });
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const calls: { url: string; init: RequestInit }[] = [];
const fetchOk = (body: unknown): typeof fetch => (async (url: string, init: RequestInit) => { calls.push({ url, init }); return answer(body); }) as never;
const fetchFail = (kind: 'network' | 'timeout' | 'rejected' | 'busy'): typeof fetch => (async () => {
  if (kind === 'network') throw new TypeError('fetch failed');
  if (kind === 'timeout') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
  return answer({}, kind === 'busy' ? 503 : 400);
}) as never;
const reply = (rows: unknown[]) => JSON.stringify({ rows });
const png = Buffer.from('fake-image');

describe('lab flags are read as printed, whatever the capitals', () => {
  const row = (flag: unknown, over: Record<string, unknown> = {}) => ({ name: 'Haemoglobin', value: '9.1', unit: 'g/dL', referenceRange: '13.0 - 17.0', flag, ...over });
  it('LOW and HIGH keep their rows and become low and high', () => {
    const r = parseVisionReply(reply([row('LOW'), row('HIGH', { name: 'WBC', value: '11200' }), row(null, { name: 'Platelets', value: '250000' })]));
    expect(r.dropped).toBe(0); expect(r.rows.map(x => x.flag)).toEqual(['low', 'high', null]);
  });
  it('understands the usual abbreviations, arrows and spacing', () => {
    const map: [string, string | null][] = [['L', 'low'], ['l.', 'low'], [' Low ', 'low'], ['LL', 'low'], ['↓', 'low'], ['H', 'high'], ['Hi', 'high'], ['HH', 'high'], ['↑', 'high'], ['Abnormal', 'abnormal'], ['ABN', 'abnormal'], ['*', 'abnormal'], ['Critical', 'abnormal'], ['Normal', 'normal'], ['N', 'normal'], ['Within range', 'normal']];
    for (const [given, want] of map) expect(parseVisionReply(reply([row(given)])).rows[0]!.flag, given).toBe(want);
  });
  it('a flag it does not understand is dropped to none, but the row is kept', () => {
    for (const odd of ['maybe low?', 'see note', 42, true, {}, '']) { const r = parseVisionReply(reply([row(odd)])); expect(r.rows, String(odd)).toHaveLength(1); expect(r.rows[0]!.flag).toBeNull(); expect(r.dropped).toBe(0); }
  });
  it('a number given as a number is read as its text', () => {
    const r = parseVisionReply(reply([{ name: 'Glucose', value: 96, unit: 'mg/dL', referenceRange: '70 - 100', flag: null }, { name: 'WBC', value: 11200.5, unit: null, flag: 'H' }]));
    expect(r.rows.map(x => x.value)).toEqual(['96', '11200.5']); expect(r.dropped).toBe(0);
  });
  it('rows that are really unusable are still dropped', () => {
    const r = parseVisionReply(reply([row('LOW', { name: '' }), row('LOW', { value: '' }), row('LOW', { value: null }), null, 'text', row('LOW', { name: 'consistent with diabetes' })]));
    expect(r.rows).toHaveLength(0); expect(r.dropped).toBe(6);
  });
  it('the flag is only ever one of the four known words or none', () => {
    for (const x of ['LOW', 'x', 'H', '↑']) expect([null, 'low', 'high', 'abnormal', 'normal']).toContain(parseVisionReply(reply([row(x)])).rows[0]!.flag);
  });
});

describe('the local provider', () => {
  const env = (over: Record<string, unknown> = {}) => ({ AI_PROVIDER: 'local' as const, LOCAL_AI_MODEL: 'qwen2.5:7b', ...over });
  it('is reached through the OpenAI-style chat address, with no key and no authorisation header', async () => {
    calls.length = 0; const p = makeProvider(env({ LOCAL_AI_URL: 'http://127.0.0.1:11434/v1' }), fetchOk(chat('hello')));
    const r = await p.generate({ system: 'S', user: 'U' });
    expect(r).toEqual({ text: 'hello', provider: 'local', model: 'qwen2.5:7b' }); expect(p).toMatchObject({ name: 'local', model: 'qwen2.5:7b' });
    expect(calls[0]!.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    const headers = calls[0]!.init.headers as Record<string, string>; expect(Object.keys(headers).map(h => h.toLowerCase())).not.toContain('authorization'); expect(Object.keys(headers).map(h => h.toLowerCase())).not.toContain('x-api-key');
    const body = JSON.parse(String(calls[0]!.init.body)); expect(body).toMatchObject({ model: 'qwen2.5:7b', temperature: 0, stream: false, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }] }); expect(body.response_format).toBeUndefined();
  });
  it('asks for JSON when the caller wants JSON', async () => {
    calls.length = 0; await makeProvider(env(), fetchOk(chat('{}'))).generate({ system: 's', user: 'u', json: true, maxTokens: 700 });
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ response_format: { type: 'json_object' }, max_tokens: 700 });
  });
  it('uses the standard address when none is set, and copes with trailing slashes', async () => {
    calls.length = 0; await makeProvider(env(), fetchOk(chat('x'))).generate({ system: 's', user: 'u' });
    expect(calls[0]!.url).toBe(`${DEFAULT_LOCAL_URL}/chat/completions`);
    calls.length = 0; await makeProvider(env({ LOCAL_AI_URL: 'http://localhost:11434/v1///' }), fetchOk(chat('x'))).generate({ system: 's', user: 'u' });
    expect(calls[0]!.url).toBe('http://localhost:11434/v1/chat/completions');
  });
  it('is not configured without a model name, and then sends nothing', async () => {
    const f = vi.fn(); const p = makeProvider({ AI_PROVIDER: 'local' }, f as never);
    await expect(p.generate({ system: 's', user: 'u' })).rejects.toMatchObject({ kind: 'not_configured' }); expect(f).not.toHaveBeenCalled();
  });
  it('an empty or unreadable answer is a bad response', async () => {
    await expect(makeProvider(env(), fetchOk(chat('  '))).generate({ system: 's', user: 'u' })).rejects.toMatchObject({ kind: 'bad_response' });
    await expect(makeProvider(env(), fetchOk({ nope: true })).generate({ system: 's', user: 'u' })).rejects.toMatchObject({ kind: 'bad_response' });
  });
  it('a server that is not running is a network error, a refusal is a refusal', async () => {
    await expect(makeProvider(env(), fetchFail('network')).generate({ system: 's', user: 'u' })).rejects.toMatchObject({ kind: 'network' });
    await expect(makeProvider(env(), fetchFail('rejected')).generate({ system: 's', user: 'u' })).rejects.toMatchObject({ kind: 'rejected' });
  });
});

describe('when the local model cannot be reached', () => {
  const other = (over: Record<string, unknown> = {}) => ({ AI_PROVIDER: 'local' as const, LOCAL_AI_MODEL: 'qwen2.5:7b', AI_FALLBACK_PROVIDER: 'openrouter' as const, OPENROUTER_API_KEY: 'k', OPENROUTER_MODEL: 'm', ...over });
  const route = (local: typeof fetch) => (async (url: string, init: RequestInit) => (String(url).includes('openrouter') ? answer(chat('from outside')) : local(url, init))) as typeof fetch;
  it('a server that is down or too slow falls back to the other service, when one is chosen', async () => {
    for (const kind of ['network', 'timeout'] as const) expect((await makeProvider(other(), route(fetchFail(kind))).generate({ system: 's', user: 'u' })).provider, kind).toBe('openrouter');
  });
  it('a refusal from the local model is not retried elsewhere', async () => {
    await expect(makeProvider(other(), route(fetchFail('rejected'))).generate({ system: 's', user: 'u' })).rejects.toMatchObject({ kind: 'rejected' });
  });
  it('"none" means no outside fallback, so a downed server is an error and nothing leaves the computer', async () => {
    const seen: string[] = []; const f = (async (url: string) => { seen.push(String(url)); throw new TypeError('down'); }) as never;
    await expect(makeProvider(other({ AI_FALLBACK_PROVIDER: 'none' }), f).generate({ system: 's', user: 'u' })).rejects.toMatchObject({ kind: 'network' });
    expect(seen.every(u => u.includes('127.0.0.1'))).toBe(true);
  });
  it('with no model name set it uses the other service straight away, if one is chosen', async () => {
    const p = makeProvider(other({ LOCAL_AI_MODEL: undefined }), route(fetchFail('network'))); expect((await p.generate({ system: 's', user: 'u' })).provider).toBe('openrouter');
  });
  it('a model meant for the other service is never tried on the local server', async () => {
    const urls: string[] = []; const f = (async (url: string) => { urls.push(String(url)); if (String(url).includes('openrouter')) return answer(chat('ok')); throw new TypeError('down'); }) as never;
    await makeProvider(other({ AI_FALLBACK_MODEL: 'gemini-flash-lite' }), f).generate({ system: 's', user: 'u' });
    expect(urls.filter(u => u.includes('127.0.0.1'))).toHaveLength(1);
  });
});

describe('settings for the local model', () => {
  it('the environment accepts local, with a default address, and refuses a bad address', () => {
    const e = AiEnv.parse({ AI_PROVIDER: 'local', LOCAL_AI_MODEL: 'qwen2.5:7b' });
    expect(e.LOCAL_AI_URL).toBe(DEFAULT_LOCAL_URL); expect(AiEnv.parse({ AI_PROVIDER: 'local', LOCAL_AI_URL: '' }).LOCAL_AI_URL).toBe(DEFAULT_LOCAL_URL);
    expect(AiEnv.safeParse({ AI_PROVIDER: 'local', LOCAL_AI_URL: 'not a url' }).success).toBe(false);
  });
  it('"none" is allowed for a fallback but not as the main service', () => {
    expect(AiEnv.parse({ AI_TRIAGE_FALLBACK_PROVIDER: 'none', AI_VISION_FALLBACK_PROVIDER: 'none', AI_FALLBACK_PROVIDER: 'none' }).AI_TRIAGE_FALLBACK_PROVIDER).toBe('none');
    expect(AiEnv.safeParse({ AI_PROVIDER: 'none' }).success).toBe(false); expect(AiEnv.safeParse({ AI_TRIAGE_PROVIDER: 'none' }).success).toBe(false);
  });
  it('each task can use its own local model', () => {
    const e = AiEnv.parse({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'g', GEMINI_MODEL: 'gm', AI_TRIAGE_PROVIDER: 'local', AI_TRIAGE_MODEL: 'qwen2.5:7b', AI_VISION_PROVIDER: 'local', AI_VISION_MODEL: 'qwen2.5vl:7b' });
    expect(envForTask(e, 'TRIAGE')).toMatchObject({ AI_PROVIDER: 'local', LOCAL_AI_MODEL: 'qwen2.5:7b' }); expect(envForTask(e, 'VISION')).toMatchObject({ AI_PROVIDER: 'local', LOCAL_AI_MODEL: 'qwen2.5vl:7b' });
    expect(envForTask(e, 'TRANSLATE')).toMatchObject({ AI_PROVIDER: 'gemini', GEMINI_MODEL: 'gm' });
  });
  it('a key given for a local task is ignored, never copied anywhere', () => {
    const e = envForTask(AiEnv.parse({ AI_TRIAGE_PROVIDER: 'local', AI_TRIAGE_MODEL: 'm', AI_TRIAGE_API_KEY: 'should-not-be-used' }), 'TRIAGE');
    expect(JSON.stringify(e)).toContain('should-not-be-used'); expect(Object.entries(e).filter(([k, v]) => v === 'should-not-be-used' && k !== 'AI_TRIAGE_API_KEY')).toEqual([]);
  });
  it('the main fallback reaches triage and translation but not photos, and "none" switches it off for a task', () => {
    const e = AiEnv.parse({ AI_PROVIDER: 'gemini', AI_FALLBACK_PROVIDER: 'openrouter' });
    expect(envForTask(e, 'TRIAGE').AI_FALLBACK_PROVIDER).toBe('openrouter'); expect(envForTask(e, 'TRANSLATE').AI_FALLBACK_PROVIDER).toBe('openrouter'); expect(envForTask(e, 'VISION').AI_FALLBACK_PROVIDER).toBeUndefined();
    const off = AiEnv.parse({ AI_PROVIDER: 'gemini', AI_FALLBACK_PROVIDER: 'openrouter', AI_TRIAGE_FALLBACK_PROVIDER: 'none', AI_TRANSLATE_FALLBACK_PROVIDER: 'none' });
    expect(envForTask(off, 'TRIAGE').AI_FALLBACK_PROVIDER).toBeUndefined(); expect(envForTask(off, 'TRANSLATE').AI_FALLBACK_PROVIDER).toBeUndefined();
    const own = AiEnv.parse({ AI_FALLBACK_PROVIDER: 'openrouter', AI_VISION_FALLBACK_PROVIDER: 'claude' }); expect(envForTask(own, 'VISION').AI_FALLBACK_PROVIDER).toBe('claude');
  });
  it('a blank line in the file still means "not set"', () => {
    const e = AiEnv.parse({ AI_TRIAGE_FALLBACK_PROVIDER: '', LOCAL_AI_MODEL: '', AI_FALLBACK_PROVIDER: 'openrouter' });
    expect(envForTask(e, 'TRIAGE').AI_FALLBACK_PROVIDER).toBe('openrouter');
  });
});

describe('reading report photos with a local vision model', () => {
  const v = (over: Record<string, unknown> = {}, f: typeof fetch = fetchOk(chat(reply([])))) => makeVision({ AI_PROVIDER: 'local', LOCAL_AI_MODEL: 'qwen2.5vl:7b', ...over } as never, f);
  it('is available once a model is named, takes pictures only, and needs no key', () => {
    const r = v(); expect(r).toMatchObject({ name: 'local', model: 'qwen2.5vl:7b', supported: true });
    expect(r.accepts('image/png')).toBe(true); expect(r.accepts('image/jpeg')).toBe(true); expect(r.accepts('application/pdf')).toBe(false);
    expect(makeVision({ AI_PROVIDER: 'local' } as never, fetchOk({})).supported).toBe(false);
  });
  it('sends the picture to the local server as an inline image, without a key', async () => {
    calls.length = 0; await v({ LOCAL_AI_URL: 'http://127.0.0.1:11434/v1' }).read({ bytes: png, mime: 'image/png' });
    expect(calls[0]!.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(Object.keys(calls[0]!.init.headers as Record<string, string>).map(h => h.toLowerCase())).not.toContain('authorization');
    const body = JSON.parse(String(calls[0]!.init.body)); expect(body.model).toBe('qwen2.5vl:7b');
    const parts = body.messages[0].content as { type: string; image_url?: { url: string } }[]; expect(parts.find(p => p.type === 'image_url')!.image_url!.url).toBe(`data:image/png;base64,${png.toString('base64')}`);
  });
  it('keeps flagged rows when the model writes the flag in capitals, as it did in the real test', async () => {
    const r = await v({}, fetchOk(chat(reply([{ name: 'Haemoglobin', value: '9.1', unit: 'g/dL', referenceRange: '13.0 - 17.0', flag: 'LOW' }, { name: 'WBC count', value: '11200', unit: '/uL', referenceRange: '4000 - 11000', flag: 'HIGH' }, { name: 'Platelets', value: '250000', unit: '/uL', referenceRange: '150000 - 450000', flag: null }])))).read({ bytes: png, mime: 'image/png' });
    expect(r.rows.map(x => [x.name, x.value, x.flag])).toEqual([['Haemoglobin', '9.1', 'low'], ['WBC count', '11200', 'high'], ['Platelets', '250000', null]]); expect(r.dropped).toBe(0); expect(r.provider).toBe('local');
  });
  it('falls back to the other service only when the local one cannot be reached', async () => {
    const f = ((async (url: string) => { if (String(url).includes('openrouter')) return answer(chat(reply([{ name: 'Hb', value: '9', flag: null }]))); throw new TypeError('down'); }) as never) as typeof fetch;
    const withOther = { AI_FALLBACK_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'k', OPENROUTER_MODEL: 'm' };
    expect((await v(withOther, f).read({ bytes: png, mime: 'image/png' })).provider).toBe('openrouter');
    await expect(v({ ...withOther, AI_FALLBACK_PROVIDER: 'none' }, f).read({ bytes: png, mime: 'image/png' })).rejects.toBeInstanceOf(AiError);
    await expect(v(withOther, fetchFail('rejected')).read({ bytes: png, mime: 'image/png' })).rejects.toMatchObject({ kind: 'rejected' });
  });
});
