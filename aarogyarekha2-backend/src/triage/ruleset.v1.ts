import { RULESET_PROPOSED } from './ruleset.proposed.js';
import { V1_ROWS } from './ruleset.v1.rules.js';
import type { RuleSet } from './types.js';

export const RULESET_V1: RuleSet = {
  ...RULESET_PROPOSED,
  version: '1.0.0',
  provenance:
    'v1.0.0 is the combined list of 203 questions for outpatient use: 28 that need a doctor straight away, 57 that are very urgent and 118 that are urgent. ' +
    '94 come from the earlier sets, where the source is named on each question. 109 were written locally and are marked as proposed. ' +
    'A top-priority question means the patient needs a doctor first in the outpatient queue, not that the app sends anyone to an emergency room. ' +
    'No clinician has reviewed the list. Not approved for real patients. Synthetic data only.',
  floors: V1_ROWS,
  layers: { news2: false, paediatricVitals: false },
};
