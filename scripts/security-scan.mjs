import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
const skipFile = /(^|\/)(package-lock\.json|.*\.(png|jpg|jpeg|gif|pdf|exe|woff2?|ico|mp4|zip|dump|traineddata))$/i;
const textFiles = tracked.filter(f => !skipFile.test(f));

const secretPatterns = [
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['Anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI or OpenRouter key', /sk-(?:or-v1-|proj-)?[A-Za-z0-9]{32,}/],
  ['AWS access key', /AKIA[0-9A-Z]{16}/],
  ['Slack token', /xox[baprs]-[A-Za-z0-9-]{10,}/],
  ['GitHub token', /gh[pousr]_[A-Za-z0-9]{36,}/],
  ['Twilio auth token assignment', /TWILIO_AUTH_TOKEN\s*=\s*[0-9a-f]{32}\b/i],
  ['Supabase service key', /eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/],
  ['database URL with password', /postgres(?:ql)?:\/\/[^:\s/@]+:(?!password|pass|x+@|\$|<|\{|\*+@|secret@|app-)[^@\s]{6,}@(?!localhost|127\.0\.0\.1|host)/i],
];

const sqlSources = tracked.filter(f => /(^|\/)(aarogyarekha2-backend|aarogyarekha-desktop\/desktop-backend)\/src\/.*\.ts$/.test(f));
const sqlCall = /\.(?:query|unsafe)\(\s*`[^`]*\$\{/;
const sqlAllowedFiles = new Set(['aarogyarekha2-backend/src/admin/store.ts']);

const problems = [];
for (const f of textFiles) {
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  if (text.includes('\0')) continue;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const [name, re] of secretPatterns) if (re.test(line)) problems.push(`${f}:${i + 1}: possible ${name}`);
  });
}
for (const f of sqlSources) {
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (sqlCall.test(line) && !sqlAllowedFiles.has(f)) problems.push(`${f}:${i + 1}: SQL built from a template string. Use $1 parameters.`);
  });
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s) found.`);
  process.exit(1);
}
console.log(`Scanned ${textFiles.length} files and ${sqlSources.length} backend sources. Nothing found.`);
