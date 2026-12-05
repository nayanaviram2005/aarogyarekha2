import { registerTopics } from './questionBank.js';
import { RULESET_DRAFT } from './ruleset.draft.js';
import { RULESET_EXPANDED } from './ruleset.expanded.js';
import { RULESET_PROPOSED } from './ruleset.proposed.js';
import { RULESET_V1 } from './ruleset.v1.js';
import { RULESET_V11 } from './ruleset.v11.js';
import type { RuleSet } from './types.js';

export interface BuiltInRuleSet { key: string; ruleSet: RuleSet }

export const BUILT_IN_RULE_SETS: readonly BuiltInRuleSet[] = [
  { key: 'draft', ruleSet: RULESET_DRAFT },
  { key: 'proposed', ruleSet: RULESET_PROPOSED },
  { key: 'expanded', ruleSet: RULESET_EXPANDED },
  { key: 'v1', ruleSet: RULESET_V1 },
  { key: 'v11', ruleSet: RULESET_V11 },
];

for (const { ruleSet } of BUILT_IN_RULE_SETS) registerTopics(ruleSet.floors);

export const DEFAULT_RULE_SET_KEY = 'draft';

export function findBuiltInRuleSet(key: string): RuleSet | undefined {
  return BUILT_IN_RULE_SETS.find(b => b.key === key)?.ruleSet;
}

export function ruleSetKeyFromArgs(args: readonly string[]): string {
  const named = args.find(a => a.startsWith('--ruleset='))?.slice('--ruleset='.length);
  if (named) return named;
  const legacy = BUILT_IN_RULE_SETS.find(b => b.key !== DEFAULT_RULE_SET_KEY && args.includes(`--${b.key}`));
  return legacy?.key ?? DEFAULT_RULE_SET_KEY;
}

export const KNOWN_SIGNS: ReadonlySet<string> = new Set(BUILT_IN_RULE_SETS.flatMap(b => b.ruleSet.floors.map(f => f.sign)));
