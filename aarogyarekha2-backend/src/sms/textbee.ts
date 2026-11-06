import { createHmac, timingSafeEqual } from 'node:crypto';
import { SmsError, type SmsSender } from './sender.js';

export interface TextbeeConfig { baseUrl?: string; apiKey?: string; deviceId?: string; timeoutMs?: number }

export function makeTextbeeSender(cfg: TextbeeConfig, fetchImpl: typeof fetch = fetch): SmsSender {
  const base = cfg.baseUrl?.trim().replace(/\/+$/, ''), key = cfg.apiKey?.trim(), device = cfg.deviceId?.trim();
  const configured = !!base && !!key;
  return {
    name: 'textbee', configured,
    async send(to, body) {
      if (!configured) throw new SmsError('not_configured', 'Text messages are not set up.');
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), cfg.timeoutMs ?? 15000);
      let res: Response;
      try {
        res = await fetchImpl(`${base}/gateway/send-sms`, {
          method: 'POST', signal: ctl.signal,
          headers: { 'x-api-key': key!, 'content-type': 'application/json' },
          body: JSON.stringify({ recipients: [to], message: body, ...(device ? { deviceId: device } : {}) }),
        });
      } catch { throw new SmsError('network', 'The text-message service could not be reached.'); }
      finally { clearTimeout(t); }
      let json: { data?: { smsBatchId?: string; successCount?: number; failureCount?: number } } = {};
      try { json = (await res.json()) as typeof json; } catch { }
      if (res.ok) {
        const d = json.data ?? {};
        if (typeof d.successCount === 'number' && d.successCount < 1) throw new SmsError('rejected', 'The text-message service could not reach the phone.');
        return { id: typeof d.smsBatchId === 'string' && d.smsBatchId ? d.smsBatchId : `textbee-${Date.now()}` };
      }
      if (res.status === 401 || res.status === 403) throw new SmsError('auth', 'The text-message service refused the API key.');
      if (res.status === 429 || res.status >= 500) throw new SmsError('busy', 'The text-message service is busy or the plan limit is used up.');
      throw new SmsError('rejected', 'The text-message service refused the message.');
    },
  };
}

export function textbeeSignatureValid(secret: string, rawBody: string, signature: string | undefined): boolean {
  if (!secret || !signature) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(signature.trim().toLowerCase());
  return expected.length === given.length && timingSafeEqual(expected, given);
}
