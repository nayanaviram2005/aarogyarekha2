import type { RouteCtx, RouteHelpers } from './intake.js';
import { AiError } from '../ai/provider.js';
import { PiiLeak } from '../ai/redact.js';
import { translateToEnglish, type SourceLanguage, type TranslateItem } from '../ai/translate.js';
import { translateItemsWithSarvam } from '../ai/sarvamTranslate.js';
import { GOOGLE_TRANSLATE_MAX_CHARS, GOOGLE_TRANSLATE_MAX_TEXTS, googleCode, translateItemsWithGoogle, translateTextsWithGoogle } from '../ai/googleTranslate.js';
import { z } from 'zod';
import { STT_LANGUAGES } from '../ai/stt.js';
import { isConsentActive } from '../intake/consent.js';

const isLegacy = (l: string | null | undefined): l is SourceLanguage => l === 'hi' || l === 'or';

const QuestionBody = z.object({ texts: z.array(z.string().min(1).max(GOOGLE_TRANSLATE_MAX_CHARS)).min(1).max(GOOGLE_TRANSLATE_MAX_TEXTS), language: z.enum(['hi', 'or']) }).strict();

export function registerTranslateRoutes(c: RouteCtx, h: RouteHelpers): void {
  const { app, deps, authenticate, fail } = c;

  if (deps.features?.anchoredQuestion === true) app.post('/encounters/:id/translate-questions', { preHandler: authenticate, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const gt = deps.googleTranslator;
    if (!gt || !gt.supported) return fail(reply, 503, 'not-supported', 'Question translation is not set up. The question is shown in English.');
    const body = QuestionBody.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'invalid', 'Send between 1 and 8 question texts, each at most 300 characters, and a language of hi or or.');
    const ctx = await h.openEncounter(req, reply, true); if (!ctx) return;
    const { enc } = ctx;
    const consents = await req.reader!.getConsents(enc.patient_id).catch(() => undefined);
    if (consents === undefined) return fail(reply, 502, 'transient', 'Consent could not be checked. Try again.');
    const ai = consents.filter(x => x.purpose === 'care_triage' && isConsentActive([x]))[0];
    if (!ai?.id && deps.consentPolicy?.required('care_triage') !== false) return fail(reply, 403, 'forbidden', 'No active consent for triage is recorded for this patient. Record it first, or read the question in English.');
    const patient = await req.reader!.getPatient(enc.patient_id).catch(() => undefined);
    if (!patient) return fail(reply, 502, 'transient', 'The record could not be loaded. Try again.');

    let out: { translated: (string | null)[]; sentChars: number };
    try { out = await translateTextsWithGoogle(gt, body.data.texts, 'en', body.data.language, { names: [patient.full_name], identifiers: [patient.public_ref, patient.phone] }); }
    catch (err) {
      const status = err instanceof AiError ? (err.kind === 'timeout' ? 'timeout' : err.kind === 'rejected' ? 'rejected' : 'error') : 'error';
      if (err instanceof PiiLeak) { req.log.error({ reqId: req.id }, 'question translation blocked: personal details would have been sent'); return fail(reply, 500, 'exception', 'The question was blocked from leaving because it may contain personal details. It is shown in English.'); }
      if (err instanceof AiError && err.kind === 'not_configured') return fail(reply, 503, 'not-supported', 'Question translation is not set up. The question is shown in English.');
      if (err instanceof AiError) await deps.logExternalRun({ encounterId: enc.id, consentId: ai?.id, provider: gt.name, model: gt.model, items: body.data.texts.length, chars: body.data.texts.join('').length, status, purpose: 'translation' }).catch(() => {});
      req.log.error({ reqId: req.id, kind: err instanceof AiError ? err.kind : 'unknown' }, 'question translation failed');
      return fail(reply, 502, 'transient', 'The question could not be translated. It is shown in English.');
    }
    try { await deps.logExternalRun({ encounterId: enc.id, consentId: ai?.id, provider: gt.name, model: gt.model, items: body.data.texts.length, chars: out.sentChars, status: 'ok', purpose: 'translation' }); }
    catch (err) { req.log.error({ reqId: req.id, err: (err as Error).message }, 'external run could not be logged'); return fail(reply, 503, 'transient', 'The outside service call could not be recorded, so the translation was dropped. Try again.'); }
    await h.note(req, { action: 'create', entityType: 'translation', entityId: enc.id, patientId: enc.patient_id, facilityId: enc.facility_id, outcome: 'success', details: { questions: body.data.texts.length, language: body.data.language, provider: gt.name, rejected: out.translated.filter(x => x === null).length } });
    return reply.send({ translations: out.translated, provider: gt.name, model: gt.model, machineTranslation: true });
  });

  app.post('/encounters/:id/translate', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const ctx = await h.openEncounter(req, reply, true); if (!ctx) return;
    const { enc, w } = ctx;

    const consents = await req.reader!.getConsents(enc.patient_id).catch(() => undefined);
    if (consents === undefined) return fail(reply, 502, 'transient', 'Consent could not be checked. Try again.');
    const ai = consents.filter(x => x.purpose === 'care_triage' && isConsentActive([x]))[0];
    if (!ai?.id && deps.consentPolicy?.required('care_triage') !== false) return fail(reply, 403, 'forbidden', 'No active consent for triage is recorded for this patient. Record it first, or read the original text.');

    const [patient, summary] = await Promise.all([req.reader!.getPatient(enc.patient_id), req.reader!.getEncounterSummary(enc.id)]).catch(() => [undefined, undefined] as const);
    if (!patient || !summary) return fail(reply, 502, 'transient', 'The record could not be loaded. Try again.');

    const google = deps.googleTranslator?.supported ? deps.googleTranslator : null;
    const sarvam = !google && deps.textTranslator?.supported ? deps.textTranslator : null;
    const isSource = (l: string | null | undefined): l is string => (google ? !!l && l !== 'en' && l !== 'auto' && googleCode(l) !== null : sarvam ? !!l && l !== 'en' && l !== 'auto' && STT_LANGUAGES.has(l) : isLegacy(l));
    const byLang = new Map<string, TranslateItem[]>();
    const queue = (lang: string, item: TranslateItem) => { const list = byLang.get(lang) ?? []; list.push(item); byLang.set(lang, list); };
    if (isSource(enc.language) && enc.chief_complaint_original && !enc.chief_complaint_translated) queue(enc.language, { id: 'complaint', text: enc.chief_complaint_original });
    for (const s of summary.symptoms) if (isSource(s.lang) && !s.text_translated) queue(s.lang, { id: s.id, text: s.text_original });
    const todo = [...byLang.values()].reduce((n, l) => n + l.length, 0);
    if (todo === 0) return reply.send({ translated: 0, rejected: 0, nothingToDo: true, provider: deps.translator.name, model: deps.translator.model, machineTranslation: true });

    let served: { provider: string; model: string } = google ? { provider: google.name, model: google.model } : sarvam ? { provider: sarvam.name, model: sarvam.model } : { provider: deps.translator.name, model: deps.translator.model };
    const generate: typeof deps.translator.generate = async q => { const x = await deps.translator.generate(q); served = { provider: x.provider, model: x.model }; return x; };
    const known = { names: [patient.full_name], identifiers: [patient.public_ref, patient.phone] };
    let translated = 0; let rejected = 0; let status: 'ok' | 'error' | 'timeout' | 'rejected' = 'ok'; let sentItems = 0; let sentChars = 0;
    const symptomOut: { id: string; text: string }[] = []; let complaintOut: string | null = null;
    try {
      for (const [lang, items] of byLang) {
        const o = google ? await translateItemsWithGoogle(google, items, lang, known) : sarvam ? await translateItemsWithSarvam(sarvam, items, lang, known) : await translateToEnglish(generate, items, lang as SourceLanguage, known);
        sentItems += o.sentItems; sentChars += o.sentChars; rejected += o.rejected.length;
        for (const [id, text] of o.translated) { translated++; if (id === 'complaint') complaintOut = text; else symptomOut.push({ id, text }); }
      }
    } catch (err) {
      status = err instanceof AiError ? (err.kind === 'timeout' ? 'timeout' : err.kind === 'rejected' ? 'rejected' : 'error') : 'error';
      if (sentItems > 0 || err instanceof AiError) await deps.logExternalRun({ encounterId: enc.id, consentId: ai?.id, provider: served.provider, model: served.model, items: sentItems, chars: sentChars, status }).catch(() => {});
      if (err instanceof PiiLeak) { req.log.error({ reqId: req.id }, 'translation blocked: personal details would have been sent'); return fail(reply, 500, 'exception', 'The text was blocked from leaving because it may contain personal details. Nothing was sent.'); }
      if (err instanceof AiError && err.kind === 'not_configured') return fail(reply, 503, 'not-supported', 'The translation service is not set up. The original text is shown.');
      req.log.error({ reqId: req.id, kind: err instanceof AiError ? err.kind : 'unknown' }, 'translation failed');
      return fail(reply, 502, 'transient', 'The translation service could not be used. The original text is shown. Try again later.');
    }

    try { await deps.logExternalRun({ encounterId: enc.id, consentId: ai?.id, provider: served.provider, model: served.model, items: sentItems, chars: sentChars, status: 'ok' }); }
    catch (err) { req.log.error({ reqId: req.id, err: (err as Error).message }, 'external run could not be logged'); return fail(reply, 503, 'transient', 'The outside service call could not be recorded, so the translation was not saved. Try again.'); }

    try {
      if (complaintOut) await w.setComplaintTranslation(enc.id, complaintOut);
      if (symptomOut.length) await deps.saveSymptomTranslations(symptomOut);
    } catch (err) { return h.dbFail(req, reply, err); }

    await h.note(req, { action: 'create', entityType: 'translation', entityId: enc.id, patientId: enc.patient_id, facilityId: enc.facility_id, outcome: 'success', details: { translated, rejected, provider: served.provider, model: served.model } });
    return reply.send({ translated, rejected, provider: served.provider, model: served.model, machineTranslation: true });
  });
}
