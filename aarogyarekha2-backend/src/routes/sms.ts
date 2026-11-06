import type { RouteCtx } from './intake.js';
import { isStopWord } from '../sms/sender.js';
import { toE164 } from '../sms/phone.js';
import { textbeeSignatureValid } from '../sms/textbee.js';

export function registerSmsRoutes(c: RouteCtx): void {
  const { app, deps, fail } = c;
  void app.register(async scope => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 16 * 1024 }, (_req, body, done) => {
      try { done(null, { raw: String(body), json: JSON.parse(String(body)) as unknown }); } catch { done(Object.assign(new Error('The body is not valid JSON.'), { statusCode: 400 })); }
    });
    scope.post('/sms/inbound', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
      const inbound = deps.smsInbound;
      if (!inbound) return fail(reply, 503, 'not-supported', 'Text-message replies are not set up.');
      const body = req.body as { raw?: string; json?: { webhookEvent?: unknown; sender?: unknown; message?: unknown } } | undefined;
      const sig = req.headers['x-signature'];
      if (!body?.raw || !textbeeSignatureValid(inbound.secret, body.raw, Array.isArray(sig) ? sig[0] : sig)) return reply.code(403).send();
      const m = body.json ?? {};
      if (m.webhookEvent === 'MESSAGE_RECEIVED' && typeof m.sender === 'string' && typeof m.message === 'string' && isStopWord(m.message)) {
        const phone = toE164(m.sender, inbound.defaultCountry);
        if (phone) {
          try { await inbound.store.revokeByPhone(phone); } catch (err) { req.log.error({ reqId: req.id, err: (err as Error).message }, 'could not record an opt-out'); return reply.code(500).send(); }
        }
      }
      return reply.code(200).send({ ok: true });
    });
  });
}
