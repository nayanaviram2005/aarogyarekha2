export type Dialect = 'postgres' | 'mysql' | 'sqlserver';

const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|merge|call|exec|execute|copy|vacuum|attach|pragma|set|lock|into|replace|handler|load|outfile|dumpfile|bulk|waitfor|dbcc|backup|restore|shutdown|kill|use)\b/i;
const FUNCTIONS = /\b(pg_sleep|pg_read_file|pg_ls_dir|lo_import|lo_export|dblink|load_file|sleep|benchmark|get_lock|release_lock|xp_cmdshell|xp_dirtree|openrowset|opendatasource|openquery|sp_executesql|sp_oacreate|fn_xe_file_target_read_file)\b/i;

export type SqlCheck = { ok: true; sql: string } | { ok: false; reason: string };

export function checkSelectOnly(raw: string, limit = 5000, dialect: Dialect = 'postgres'): SqlCheck {
  const sql = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ').replace(dialect === 'mysql' ? /(^|\s)#[^\n]*/g : /$^/g, ' ').trim().replace(/;+\s*$/, '');
  if (sql === '') return { ok: false, reason: 'The query is empty.' };
  if (sql.length > 8000) return { ok: false, reason: 'The query is too long.' };
  if (!/^(select|with)\b/i.test(sql)) return { ok: false, reason: 'Only a SELECT query is allowed.' };
  const quoted = dialect === 'mysql' ? /'(?:[^'\\]|\\.|'')*'/g : /'(?:[^']|'')*'/g;
  let bare = sql.replace(quoted, "''").replace(/"[^"]*"/g, '""').replace(/`[^`]*`/g, '``');
  if (dialect === 'sqlserver') bare = bare.replace(/\[[^\]]*\]/g, '[]');
  bare = bare.replace(/\b(replace|insert)\s*\(/gi, 'fn(');
  if (bare.includes(';')) return { ok: false, reason: 'Only one statement is allowed.' };
  if (FORBIDDEN.test(bare)) return { ok: false, reason: 'The query changes data or settings. Only reading is allowed.' };
  if (FUNCTIONS.test(bare)) return { ok: false, reason: 'The query uses a function that is not allowed.' };
  if (/\bfor\s+(update|share|no\s+key\s+update)\b/i.test(bare) || /\block\s+in\s+share\s+mode\b/i.test(bare)) return { ok: false, reason: 'The query locks rows. Only reading is allowed.' };
  if (/@@|\bsys\.|\binformation_schema\.password|\bmysql\.user\b|\bpg_authid\b|\bpg_shadow\b/i.test(bare)) return { ok: false, reason: 'The query reads system settings or accounts. Only the hospital records are allowed.' };
  if (dialect === 'sqlserver') return { ok: true, sql };
  const capped = /\blimit\s+\d+\s*$/i.test(bare) ? sql : `SELECT * FROM (${sql}) AS source_rows LIMIT ${limit}`;
  return { ok: true, sql: capped };
}
