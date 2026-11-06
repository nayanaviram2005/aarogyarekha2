export const CONSENT_PURPOSES = ['care_triage', 'referral_sharing', 'external_ai_processing', 'reminders', 'status_messages', 'research_deidentified'] as const;
export type ConsentPurpose = typeof CONSENT_PURPOSES[number];

export const ALWAYS_REQUIRED: readonly ConsentPurpose[] = ['referral_sharing'];

export interface ConsentPolicy {
  required(purpose: string): boolean;
  list(): ConsentPurpose[];
}

export function parseConsentRequired(raw: string | undefined): ConsentPurpose[] {
  const text = (raw ?? '').trim().toLowerCase();
  if (text === 'all') return [...CONSENT_PURPOSES];
  const wanted = text === '' ? [] : text.split(',').map(s => s.trim()).filter(Boolean);
  const unknown = wanted.filter(w => !(CONSENT_PURPOSES as readonly string[]).includes(w));
  if (unknown.length) throw new Error(`Invalid configuration: CONSENT_REQUIRED has unknown purposes: ${unknown.join(', ')}`);
  return [...new Set<ConsentPurpose>([...ALWAYS_REQUIRED, ...(wanted as ConsentPurpose[])])];
}

export function makeConsentPolicy(purposes: readonly string[] = CONSENT_PURPOSES): ConsentPolicy {
  const set = new Set<string>([...ALWAYS_REQUIRED, ...purposes]);
  return { required: p => set.has(p), list: () => CONSENT_PURPOSES.filter(p => set.has(p)) };
}
