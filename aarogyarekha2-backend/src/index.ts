import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { makeLiveDeps, makePool } from './liveDeps.js';
import { warmUp } from './triage/embedSelector.js';
import { BUILT_IN_RULE_SETS } from './triage/rulesets.js';
import { makeReceivedPoller } from './sms/receivedPoll.js';
import { makeSmsStore } from './sms/store.js';

const config = loadConfig();
const pool = makePool(config);
const deps = makeLiveDeps(config, pool);
const wanted = config.triageRuleSet;
const warming = wanted ? BUILT_IN_RULE_SETS.find(b => b.ruleSet.name === wanted.name && b.ruleSet.version === wanted.version)?.ruleSet : undefined;
if (deps.embedder && warming) {
  warmUp(deps.embedder, warming)
    .then(() => console.log(JSON.stringify({ msg: 'question matching model ready' })))
    .catch(e => console.error(JSON.stringify({ msg: 'question matching model not ready, the word-based selector will be used', reason: (e as Error).message.slice(0, 200) })));
}
const app = await buildApp(config, deps);

const poller = config.SMS_POLL_RECEIVED === 'on' && config.sms.provider === 'textbee' && config.sms.baseUrl && config.sms.apiKey
  ? makeReceivedPoller({ baseUrl: config.sms.baseUrl, apiKey: config.sms.apiKey, defaultCountry: config.sms.defaultCountry, store: makeSmsStore({ query: (sql, p) => pool.query(sql, p as unknown[]) }), log: m => app.log.info(m) })
  : null;

const close = async () => { poller?.stop(); await app.close(); await pool.end(); process.exit(0); };
process.on('SIGINT', close);
process.on('SIGTERM', close);

const host = process.env.API_HOST?.trim() || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
await app.listen({ port: Number(process.env.PORT) || config.API_PORT, host });
poller?.start();
