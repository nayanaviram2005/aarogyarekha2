import type { RuleSet } from './types.js';

export const DEMO_CITATION =
  'HACKATHON DEMO ONLY. Rules transcribed from memory of WHO ETAT, WHO/UNICEF IMNCI (India adaptation), India NHM maternal ' +
  'danger signs and RCP NEWS2 (2017). NOT verified against the primary documents. NOT clinically validated. ' +
  'Synthetic data only. Not for use with real patients.';

const AI_DRAFTED_NOTE = 'Version 1.1.0 adds 41 questions drafted with an AI assistant, which are not verified against any source.';

export const citationFor = (rs: Pick<RuleSet, 'version'>): string => (rs.version === '1.1.0' ? `${DEMO_CITATION} ${AI_DRAFTED_NOTE}` : DEMO_CITATION);
