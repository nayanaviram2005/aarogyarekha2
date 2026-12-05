import pg from 'pg';
import { citationFor } from '../src/triage/citation.js';
import { hashRuleSet } from '../src/triage/engine.js';
import { BUILT_IN_RULE_SETS, findBuiltInRuleSet, ruleSetKeyFromArgs } from '../src/triage/rulesets.js';

const key = ruleSetKeyFromArgs(process.argv);
const RS = findBuiltInRuleSet(key);
if (!RS) { console.error(`Unknown rule set "${key}". Choose one of: ${BUILT_IN_RULE_SETS.map(b => b.key).join(', ')}.`); process.exit(1); }
const CITATION = citationFor(RS);
const confirm = process.argv.includes('--confirm');
const retire = process.argv.includes('--retire');

const url = process.env.DATABASE_URL_POOLER?.replace(':6543/', ':5432/') || process.env.DATABASE_URL_DIRECT;
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
await c.connect();
try {
  const hash = hashRuleSet(RS);
  const found = await c.query('select id, status, definition, source_citation from public.triage_rule_sets where name = $1 and version = $2', [RS.name, RS.version]);
  if (!found.rowCount) { console.error(`Rule set ${RS.name}@${RS.version} is not registered. Run: npm --prefix aarogyarekha2-backend run ruleset:register`); process.exitCode = 1; }
  else {
    const row = found.rows[0];
    console.log(`Rule set: ${RS.name}@${RS.version}   current status: ${row.status}`);
    if (row.definition?.integrityHash !== hash) {
      console.error('The stored rules do not match the rules in the code (integrity hash differs). Register the current version first. Nothing changed.');
      process.exitCode = 1;
    } else if (retire) {
      console.log(confirm ? 'Retiring the rule set.' : 'Would set status to retired. Add --confirm to do it.');
      if (confirm) { await c.query(`update public.triage_rule_sets set status = 'retired' where id = $1`, [row.id]); console.log('Done. Assessments will no longer be stored.'); }
    } else {
      console.log('\nThis will record:\n  status:   approved\n  approved: now (no approving user is recorded)\n  citation: ' + CITATION + '\n');
      if (!confirm) console.log('Nothing changed. To record it, run again with --confirm.');
      else {
        await c.query(`update public.triage_rule_sets set status = 'approved', approved_at = now(), source_citation = $2 where id = $1`, [row.id, CITATION]);
        console.log('Done. Assessments on synthetic patients will now be stored. The screens will keep saying the rules are not clinically validated.');
      }
    }
  }
} finally { await c.end(); }
