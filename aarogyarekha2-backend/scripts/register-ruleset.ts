import pg from 'pg';
import { hashRuleSet } from '../src/triage/engine.js';
import { BUILT_IN_RULE_SETS, findBuiltInRuleSet, ruleSetKeyFromArgs } from '../src/triage/rulesets.js';

const key = ruleSetKeyFromArgs(process.argv);
const RS = findBuiltInRuleSet(key);
if (!RS) { console.error(`Unknown rule set "${key}". Choose one of: ${BUILT_IN_RULE_SETS.map(b => b.key).join(', ')}.`); process.exit(1); }
const url = process.env.DATABASE_URL_POOLER?.replace(':6543/', ':5432/') || process.env.DATABASE_URL_DIRECT;
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
await c.connect();
try {
  const hash = hashRuleSet(RS);
  const definition = { ...RS, integrityHash: hash };
  const existing = await c.query('select id, status, definition from public.triage_rule_sets where name = $1 and version = $2', [RS.name, RS.version]);
  if (existing.rowCount) {
    const row = existing.rows[0];
    console.log(`already registered: ${RS.name}@${RS.version} (status: ${row.status})`);
    if (row.definition?.integrityHash !== hash) {
      console.log('WARNING: the stored rules differ from the code. Bump `version` in ruleset.draft.ts to register the new rules; the stored row is left untouched.');
      process.exitCode = 1;
    }
  } else {
    await c.query(`insert into public.triage_rule_sets (name, version, status, definition) values ($1, $2, 'draft', $3::jsonb)`, [RS.name, RS.version, JSON.stringify(definition)]);
    console.log(`registered ${RS.name}@${RS.version} as DRAFT`);
  }
  console.log(`integrity hash: ${hash}`);
} finally { await c.end(); }
