import type { FastifyRequest } from 'fastify';
import type { Deps } from '../deps.js';
import type { EncounterRow } from '../fhir/project.js';
import { AiError } from '../ai/provider.js';
import { PiiLeak } from '../ai/redact.js';
import { getAnchoredQuestion, type AnchorCandidate, type AnchoredDrop, type AnchoredQuestion } from '../ai/anchoredQuestion.js';
import type { CaseWords } from '../ai/triageOpinion.js';
import { isConsentActive } from '../intake/consent.js';
import type { TriageInput } from '../triage/types.js';

export type AnchoredStatus = 'ok' | 'not_set_up' | 'no_consent' | 'no_candidates' | 'unavailable' | 'dropped';
export interface AnchoredOutcome { status: AnchoredStatus; result: AnchoredQuestion | null; dropped: AnchoredDrop }
const NONE = (status: AnchoredStatus, dropped: AnchoredDrop = null): AnchoredOutcome => ({ status, result: null, dropped });

export async function anchoredQuestion(deps: Deps, req: FastifyRequest, enc: EncounterRow, input: TriageInput, sex: string | null | undefined, words: CaseWords, pool: AnchorCandidate[]): Promise<AnchoredOutcome> {
  const t = deps.triageAi ?? deps.translator;
  if (!t || t.name === 'mock') return NONE('not_set_up');
  if (pool.length === 0) return NONE('no_candidates');
  try {
    const consents = await req.reader!.getConsents(enc.patient_id);
    const ai = consents.filter(x => x.purpose === 'care_triage' && isConsentActive([x]))[0];
    if (!ai?.id && deps.consentPolicy?.required('care_triage') !== false) return NONE('no_consent');
    const patient = await req.reader!.getPatient(enc.patient_id);
    if (!patient) return NONE('unavailable');
    const known = { names: [patient.full_name], identifiers: [patient.public_ref, patient.phone] };
    let run;
    try { run = await getAnchoredQuestion(t.generate, input, words, sex, known, pool); }
    catch (err) {
      const status = err instanceof AiError ? (err.kind === 'timeout' ? 'timeout' : err.kind === 'rejected' ? 'rejected' : 'error') : 'error';
      if (err instanceof AiError && err.kind !== 'not_configured') await deps.logExternalRun({ encounterId: enc.id, consentId: ai?.id, provider: t.name, model: t.model, items: 1, chars: 0, status, purpose: 'triage_opinion' }).catch(() => {});
      if (err instanceof PiiLeak) req.log.error({ reqId: req.id }, 'anchored question blocked: personal details would have been sent');
      else req.log.warn({ reqId: req.id, kind: err instanceof AiError ? err.kind : 'unknown' }, 'anchored question unavailable');
      return NONE(err instanceof AiError && err.kind === 'not_configured' ? 'not_set_up' : 'unavailable');
    }
    try { await deps.logExternalRun({ encounterId: enc.id, consentId: ai?.id, provider: run.served.provider, model: run.served.model, items: 1, chars: run.sentChars, status: 'ok', purpose: 'triage_opinion' }); }
    catch { req.log.error({ reqId: req.id }, 'external run could not be logged; anchored question not used'); return NONE('unavailable'); }
    if (!run.result) return NONE('dropped', run.dropped);
    return { status: 'ok', result: run.result, dropped: null };
  } catch (err) {
    req.log.warn({ reqId: req.id, err: (err as Error).message }, 'anchored question could not run');
    return NONE('unavailable');
  }
}

export async function anchoredQuestionWithin(waitMs: number | undefined, deps: Deps, req: FastifyRequest, enc: EncounterRow, input: TriageInput, sex: string | null | undefined, words: CaseWords, pool: AnchorCandidate[]): Promise<AnchoredOutcome> {
  const run = anchoredQuestion(deps, req, enc, input, sex, words, pool);
  run.catch(() => {});
  if (!waitMs || waitMs <= 0) return run;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<AnchoredOutcome>(resolve => { timer = setTimeout(() => { req.log.warn({ reqId: req.id, waitMs }, 'anchored question too slow; continuing without it'); resolve(NONE('unavailable')); }, waitMs); });
  try { return await Promise.race([run, tooSlow]); } finally { if (timer) clearTimeout(timer); }
}
