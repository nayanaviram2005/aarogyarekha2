import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'a'.repeat(30), DATABASE_URL_POOLER: 'postgres://x' };
const TEXTBEE_PORTS = [3000, 3001, 3002, 27018, 8081, 6379];

describe('ports and origins when AarogyaRekha runs beside TextBee on one computer', () => {
  it('the API listens on 8787, a port TextBee does not use', () => {
    const c = loadConfig({ ...env } as NodeJS.ProcessEnv);
    expect(c.API_PORT).toBe(8787);
    expect(TEXTBEE_PORTS).not.toContain(c.API_PORT);
  });
  it('the web screens are expected on 5173, and only that origin may call the API by default', () => {
    const c = loadConfig({ ...env } as NodeJS.ProcessEnv);
    expect(c.allowedOrigins).toEqual(['http://localhost:5173']);
    expect(c.allowedOrigins.some(o => /:(3000|3001|3002)$/.test(o))).toBe(false);
  });
  it('the port and the allowed origins can be changed', () => {
    const c = loadConfig({ ...env, API_PORT: '8800', API_ALLOWED_ORIGINS: 'http://localhost:5173, http://127.0.0.1:5173' } as NodeJS.ProcessEnv);
    expect(c.API_PORT).toBe(8800);
    expect(c.allowedOrigins).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173']);
  });
  it('TextBee defaults to off, so nothing is sent until its address and key are set', () => {
    const c = loadConfig({ ...env } as NodeJS.ProcessEnv);
    expect(c.sms).toMatchObject({ provider: 'mock', baseUrl: undefined, apiKey: undefined, deviceId: undefined, webhookSecret: undefined });
    const on = loadConfig({ ...env, SMS_PROVIDER: 'textbee', TEXTBEE_API_URL: ' http://localhost:3001/api/v1 ', TEXTBEE_API_KEY: ' k ', TEXTBEE_DEVICE_ID: '', SMS_WEBHOOK_SECRET: 'a-long-shared-secret-123456' } as NodeJS.ProcessEnv);
    expect(on.sms).toMatchObject({ provider: 'textbee', baseUrl: 'http://localhost:3001/api/v1', apiKey: 'k', deviceId: undefined, webhookSecret: 'a-long-shared-secret-123456', defaultCountry: '+91' });
  });
  it('an old Twilio setting is refused with a clear error instead of being ignored', () => {
    expect(() => loadConfig({ ...env, SMS_PROVIDER: 'twilio' } as NodeJS.ProcessEnv)).toThrow();
  });
  it('chooses questions by word lists and adds no AI-worded question until both are switched on', () => {
    const c = loadConfig({ ...env } as NodeJS.ProcessEnv);
    expect(c.TRIAGE_CLASSIFIER).toBe('regex');
    expect(c.TRIAGE_ANCHORED_QUESTION).toBe('off');
    const on = loadConfig({ ...env, TRIAGE_CLASSIFIER: 'embedding', TRIAGE_ANCHORED_QUESTION: 'on' } as NodeJS.ProcessEnv);
    expect([on.TRIAGE_CLASSIFIER, on.TRIAGE_ANCHORED_QUESTION]).toEqual(['embedding', 'on']);
  });
});
