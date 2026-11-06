import { asLang, firstName, planKind, renderStatusMessage, segmentCount, TIER_OF_URGENCY, type Kind, type Lang, type Tier } from './messages.js';
import { toE164 } from './phone.js';
import { SmsError, type SmsSender } from './sender.js';

export interface NotifyContext { patientId: string; facilityId: string; facilityName: string; fullName: string | null; language: string | null; phone: string | null; consentActive: boolean; optedOut: boolean; lastTier: Tier | null }
export type SkipReason = 'no_consent' | 'no_phone' | 'bad_phone' | 'opted_out' | 'not_configured' | 'provider_error' | 'duplicate';
export interface SmsLogRow { encounterId: string; patientId: string; facilityId: string; kind: Kind; tier: Tier; language: Lang; result: 'sent' | 'failed' | 'skipped'; reason: SkipReason | null; provider: string; providerId: string | null; segments: number | null }
export interface SmsStore {
  context(encounterId: string): Promise<NotifyContext | null>;
  log(row: SmsLogRow): Promise<void>;
  revokeByPhone(phone: string): Promise<number>;
}
export interface StatusSmsResult { status: 'sent' | 'skipped' | 'failed'; reason?: SkipReason; language?: Lang; segments?: number; kind?: Kind }
export interface StatusSms { afterSignOff(a: { encounterId: string; effectiveUrgency: string }): Promise<StatusSmsResult> }

export function makeStatusSms(store: SmsStore, sender: SmsSender, defaultCountry = '+91', consentRequired = true): StatusSms {
  return {
    async afterSignOff({ encounterId, effectiveUrgency }) {
      const tier = TIER_OF_URGENCY[effectiveUrgency];
      if (!tier) return { status: 'skipped', reason: 'not_configured' };
      let ctx: NotifyContext | null;
      try { ctx = await store.context(encounterId); } catch { return { status: 'skipped', reason: 'not_configured' }; }
      if (!ctx) return { status: 'skipped', reason: 'not_configured' };

      const language = asLang(ctx.language);
      const record = (kind: Kind, result: SmsLogRow['result'], reason: SkipReason | null, providerId: string | null = null, segments: number | null = null) =>
        store.log({ encounterId, patientId: ctx!.patientId, facilityId: ctx!.facilityId, kind, tier, language, result, reason, provider: sender.name, providerId, segments }).catch(() => {});
      const skip = async (reason: SkipReason): Promise<StatusSmsResult> => { await record('status', 'skipped', reason); return { status: 'skipped', reason, language }; };

      if (ctx.optedOut) return skip('opted_out');
      if (!ctx.consentActive && consentRequired) return skip('no_consent');
      if (!ctx.phone) return skip('no_phone');
      const to = toE164(ctx.phone, defaultCountry); if (!to) return skip('bad_phone');
      const kind = planKind(ctx.lastTier, tier);
      if (kind === 'none') return { status: 'skipped', reason: 'duplicate', language };

      const body = renderStatusMessage({ lang: language, tier, kind, name: firstName(ctx.fullName), facility: ctx.facilityName });
      const segments = segmentCount(body);
      try {
        const r = await sender.send(to, body);
        await record(kind, 'sent', null, r.id, segments);
        return { status: 'sent', language, segments, kind };
      } catch (err) {
        const e = err instanceof SmsError ? err : null;
        if (e?.kind === 'opted_out') { await store.revokeByPhone(to).catch(() => 0); await record(kind, 'skipped', 'opted_out'); return { status: 'skipped', reason: 'opted_out', language }; }
        if (e?.kind === 'invalid_number') { await record(kind, 'skipped', 'bad_phone'); return { status: 'skipped', reason: 'bad_phone', language }; }
        if (e?.kind === 'not_configured') { await record(kind, 'skipped', 'not_configured'); return { status: 'skipped', reason: 'not_configured', language }; }
        await record(kind, 'failed', 'provider_error');
        return { status: 'failed', reason: 'provider_error', language };
      }
    },
  };
}
