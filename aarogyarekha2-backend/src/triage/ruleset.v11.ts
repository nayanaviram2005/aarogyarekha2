import { RULESET_V1 } from './ruleset.v1.js';
import { V11_ROWS } from './ruleset.v11.rules.js';
import type { RuleSet } from './types.js';

export const RULESET_V11: RuleSet = {
  ...RULESET_V1,
  version: '1.1.0',
  provenance:
    'v1.1.0 is v1.0.0 plus 41 questions for everyday outpatient complaints such as sore throat, ear pain, indigestion, back pain and eye problems. ' +
    'The 41 were drafted with an AI assistant, filtered by hand, and are marked as proposed. The 203 questions from v1.0.0 are unchanged. ' +
    'A top-priority question means the patient needs a doctor first in the outpatient queue, not that the app sends anyone to an emergency room. ' +
    'No clinician has reviewed the list. Not approved for real patients. Synthetic data only.',
  floors: [...RULESET_V1.floors, ...V11_ROWS],
};
