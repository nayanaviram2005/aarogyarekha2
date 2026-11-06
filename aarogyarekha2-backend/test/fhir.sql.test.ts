import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import type { AuditEvent, Deps } from '../src/deps.js';
import { pullRows, SqlSourceError, type MakeClient, type SqlConnection } from '../src/fhir/mapper/sqlSource.js';
import { checkSelectOnly } from '../src/fhir/mapper/sqlGuard.js';
import { isOwnAddress, refusedHost } from '../src/fhir/mapper/hostGuard.js';

const conn: SqlConnection = { kind: 'postgres', host: 'db.local', port: 5432, database: 'hmis', user: 'reader', password: 'S3cret-pw', ssl: false };
const fake = (rows: Record<string, unknown>[], fail?: { code?: string; message?: string }) => {
  const log: string[] = [];
  const isControl = (sql: string) => /^(BEGIN|START TRANSACTION|ROLLBACK|SET )/.test(sql);
  const make: MakeClient = () => ({
    connect: async () => { if (fail && fail.code !== 'query') throw Object.assign(new Error(fail.message ?? 'x'), { code: fail.code }); },
    query: async (sql: string) => { log.push(sql); if (fail?.code === 'query' && !isControl(sql)) throw new Error(fail.message); return { rows: isControl(sql) ? [] : rows }; },
    end: async () => { log.push('END'); },
  });
  return { make, log };
};

describe('pulling rows from a PostgreSQL database', () => {
  it('reads inside a read-only transaction, rolls back, closes, and turns values into plain cells', async () => {
    const f = fake([{ id: 1, name: 'Meera', dob: new Date('1990-05-04T00:00:00Z'), n: 5n, flag: true, blob: Buffer.from('x'), gone: null }]);
    const r = await pullRows(conn, 'select * from patients;', { makeClient: f.make });
    expect(r.rows).toEqual([{ id: 1, name: 'Meera', dob: '1990-05-04T00:00:00.000Z', n: 5, flag: 'true', blob: null, gone: null }]);
    expect(f.log).toEqual(['BEGIN READ ONLY', 'SELECT * FROM (select * from patients) AS source_rows LIMIT 5000', 'ROLLBACK', 'END']);
  });
  it('refuses a query that writes before it opens any connection', async () => {
    const connect = vi.fn(); const make: MakeClient = () => ({ connect, query: async () => ({ rows: [] }), end: async () => undefined });
    await expect(pullRows(conn, 'delete from patients', { makeClient: make })).rejects.toMatchObject({ code: 'refused_query' }); expect(connect).not.toHaveBeenCalled();
  });
  it('explains failures in plain words and never repeats the password', async () => {
    const cases: [object, string][] = [[{ code: '28P01', message: 'password authentication failed for S3cret-pw' }, 'login_failed'], [{ code: '3D000' }, 'database_missing'], [{ code: 'ECONNREFUSED' }, 'unreachable'], [{ code: 'ENOTFOUND' }, 'unreachable'], [{ code: '57014' }, 'timeout'], [{ code: 'query', message: 'relation "x" does not exist near S3cret-pw' }, 'query_failed']];
    for (const [fail, code] of cases) {
      const err = await pullRows(conn, 'select 1', { makeClient: fake([], fail).make }).catch(e => e as SqlSourceError);
      expect(err).toBeInstanceOf(SqlSourceError); expect((err as SqlSourceError).code).toBe(code); expect((err as SqlSourceError).message).not.toContain('S3cret-pw');
    }
  });
  it('closes the connection even when the query fails', async () => {
    const f = fake([], { code: 'query', message: 'boom' }); await pullRows(conn, 'select 1', { makeClient: f.make }).catch(() => undefined); expect(f.log).toContain('END');
  });
});

describe('MySQL and SQL Server', () => {
  it('MySQL opens a read-only transaction and caps the rows with LIMIT', async () => {
    const f = fake([{ id: 1 }]); await pullRows({ ...conn, kind: 'mysql', port: 3306 }, 'select id from patient', { makeClient: f.make });
    expect(f.log).toEqual(['START TRANSACTION READ ONLY', 'SELECT * FROM (select id from patient) AS source_rows LIMIT 5000', 'ROLLBACK', 'END']);
  });
  it('SQL Server leaves the query as written (the row cap is set on the connection) and keeps CTEs working', async () => {
    const f = fake([{ id: 1 }]); const q = 'with a as (select 1 as id) select * from a';
    await pullRows({ ...conn, kind: 'sqlserver', port: 1433 }, q, { makeClient: f.make });
    expect(f.log).toEqual(['SET TRANSACTION ISOLATION LEVEL READ COMMITTED', q, 'END']);
  });
  it('never returns more rows than the cap, whatever the server sent', async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: i }));
    expect((await pullRows({ ...conn, kind: 'sqlserver' }, 'select id from t', { limit: 8, makeClient: fake(many).make })).rows).toHaveLength(8);
  });
  it('translates each driver\'s own error codes', async () => {
    const my = { ...conn, kind: 'mysql' as const }; const ms = { ...conn, kind: 'sqlserver' as const };
    const cases: [SqlConnection, object, string][] = [[my, { code: 'ER_ACCESS_DENIED_ERROR' }, 'login_failed'], [my, { code: 'ER_BAD_DB_ERROR' }, 'database_missing'], [my, { code: 'ETIMEDOUT' }, 'unreachable'], [my, { code: 'PROTOCOL_SEQUENCE_TIMEOUT' }, 'timeout'], [ms, { code: 'ELOGIN', message: 'Login failed for user' }, 'login_failed'], [ms, { code: 'ELOGIN', message: 'Cannot open database "x" requested by the login' }, 'database_missing'], [ms, { code: 'ETIMEOUT' }, 'timeout'], [ms, { code: 'ESOCKET' }, 'unreachable']];
    for (const [c, fail, code] of cases) expect(((await pullRows(c, 'select 1', { makeClient: fake([], fail).make }).catch(e => e)) as SqlSourceError).code, JSON.stringify(fail)).toBe(code);
  });
});

describe('the query guard for each database', () => {
  it('allows ordinary reads, including REPLACE() and strings with odd characters', () => {
    for (const d of ['postgres', 'mysql', 'sqlserver'] as const) {
      expect(checkSelectOnly("select replace(name, 'a', 'b') as n, 'x;y' as s from t", 5000, d).ok, d).toBe(true);
      expect(checkSelectOnly('select "set" from t', 5000, d).ok, d).toBe(true);
    }
    expect(checkSelectOnly('select [use], [set] from t', 5000, 'sqlserver').ok).toBe(true);
    expect(checkSelectOnly('select `load` from t', 5000, 'mysql').ok).toBe(true);
    expect(checkSelectOnly('select top 10 * from t', 5000, 'sqlserver')).toEqual({ ok: true, sql: 'select top 10 * from t' });
  });
  it('refuses writes, stacked statements, waits, file access, locks and account tables in every dialect', () => {
    const bad = ['delete from t', 'select 1; drop table t', 'select * into x from t', 'select * from t for update', 'select * from t lock in share mode', "select load_file('/etc/passwd')", 'select * from t into outfile \'/tmp/x\'', 'select sleep(5)', 'select get_lock(\'a\', 5)', 'waitfor delay \'0:0:5\'', "select * from openquery(srv, 'select 1')", 'select @@version', 'select * from sys.sql_logins', 'select * from mysql.user', 'select * from pg_shadow', 'exec xp_cmdshell \'dir\'', 'select 1 /* x */; select 2', 'handler t open', 'use other_db', 'explain select 1'];
    for (const d of ['postgres', 'mysql', 'sqlserver'] as const) for (const q of bad) expect(checkSelectOnly(q, 5000, d).ok, `${d}: ${q}`).toBe(false);
  });
  it('a backslash only hides text in MySQL, so a crafted string cannot smuggle a second statement elsewhere', () => {
    const crafted = "select 'a\\' ; drop table x --'";
    expect(checkSelectOnly(crafted, 5000, 'postgres').ok).toBe(false);
    expect(checkSelectOnly(crafted, 5000, 'sqlserver').ok).toBe(false);
  });
  it('treats a MySQL # comment as a comment', () => {
    expect(checkSelectOnly('select 1 # drop table t', 5000, 'mysql').ok).toBe(true);
    expect(checkSelectOnly('select 1 # drop table t', 5000, 'postgres').ok).toBe(false);
  });
});

describe('the server address guard', () => {
  it('knows the server\'s own and internal addresses', () => {
    for (const a of ['127.0.0.1', '127.9.9.9', '0.0.0.0', '169.254.169.254', '::1', '::', '[::1]', 'fe80::1', 'fd00::5', '::ffff:127.0.0.1', '100.64.0.1']) expect(isOwnAddress(a), a).toBe(true);
    for (const a of ['10.0.0.5', '192.168.1.20', '8.8.8.8', '2001:db8::1']) expect(isOwnAddress(a), a).toBe(false);
  });
  it('refuses names for itself, odd number forms, and accepts ordinary hospital addresses', async () => {
    for (const h of ['localhost', 'db.localhost', 'metadata.google.internal', 'x.internal', '127.0.0.1', '2130706433', '0x7f000001', '017700000001', '[::1]']) expect(await refusedHost(h), h).toEqual(expect.any(String));
    for (const h of ['10.0.0.5', '192.168.1.20', 'hospital-db.example.invalid']) expect(await refusedHost(h), h).toBeNull();
  });
});

const audits: AuditEvent[] = [];
vi.mock('../src/fhir/mapper/sqlSource.js', async orig => {
  const real = await orig<typeof import('../src/fhir/mapper/sqlSource.js')>();
  const rows = [{ ID: 'A1', NAME: 'Meera Das', SEX: 'F', DOB: '1990-05-04' }, { ID: 'A2', NAME: 'Ravi Kumar', SEX: 'M', DOB: '1985-01-01' }];
  const wrap = (limit?: number) => async (c: SqlConnection, q: string, o?: { makeClient?: MakeClient }) => real.pullRows(c, q, o?.makeClient ? { ...o, ...(limit ? { limit } : {}) } : { makeClient: fake(rows).make, ...(limit ? { limit } : {}) });
  return { ...real, pullRows: vi.fn(wrap()), sampleRows: vi.fn(wrap(8)) };
});
const mapping = { name: 'Local HMIS', patient: { id: { column: 'ID' }, fullName: { column: 'NAME' }, sex: { column: 'SEX' }, birthDate: { column: 'DOB', format: 'yyyy-MM-dd' } } };
const app = async () => buildApp({ allowedOrigins: [], requireMfa: false }, {
  verifyToken: async (t: string) => (t === 'admin' || t === 'nurse' ? { userId: 'u-' + t, aal: 'aal2' } : null),
  userReader: (t: string) => ({ getMe: async () => ({ displayName: null, memberships: [{ facilityId: '22222222-2222-4222-8222-222222222222', facilityName: 'F', facilityType: 'phc', role: t === 'admin' ? 'facility_admin' : 'nurse' }] }) }),
  audit: async (e: AuditEvent) => { audits.push(e); },
} as unknown as Deps);
type A = Awaited<ReturnType<typeof app>>;
const post = (a: A, url: string, t: string, payload: object) => a.inject({ method: 'POST', url, payload, headers: { authorization: `Bearer ${t}` } });
const { port: _port, ...noPort } = conn; void _port;

describe('the database routes', () => {
  it('sql-convert pulls, converts, and records the pull without the login or the query', async () => {
    const a = await app(); const r = await post(a, '/fhir/sql-convert', 'admin', { mapping, connection: noPort, query: 'select * from patients' });
    expect(r.statusCode).toBe(200); expect(r.json().report).toMatchObject({ patients: 2 }); expect(r.json().source).toMatchObject({ kind: 'postgres', rows: 2 });
    const logged = JSON.stringify(audits); expect(logged).not.toContain('S3cret-pw'); expect(logged).not.toContain('reader'); expect(logged).not.toContain('select * from patients');
    expect(JSON.stringify(r.json())).not.toContain('S3cret-pw');
  });
  it('works for all three kinds, with the right default port', async () => {
    for (const kind of ['postgres', 'mysql', 'sqlserver']) expect((await post(await app(), '/fhir/sql-convert', 'admin', { mapping, connection: { ...noPort, kind }, query: 'select 1' })).statusCode, kind).toBe(200);
    const m = await import('../src/fhir/mapper/sqlSource.js'); const calls = (m.pullRows as unknown as { mock: { calls: [SqlConnection][] } }).mock.calls;
    expect(calls.slice(-3).map(c => [c[0].kind, c[0].port])).toEqual([['postgres', 5432], ['mysql', 3306], ['sqlserver', 1433]]);
  });
  it('sql-sample returns the column names and at most eight rows, and saves nothing', async () => {
    const r = await post(await app(), '/fhir/sql-sample', 'admin', { connection: noPort, query: 'select * from patients' });
    expect(r.statusCode).toBe(200); expect(r.json()).toMatchObject({ columns: ['ID', 'NAME', 'SEX', 'DOB'], kind: 'postgres' }); expect(r.json().rows.length).toBeLessThanOrEqual(8);
  });
  it('csv-sample returns headings, a few rows and the total', async () => {
    const r = await post(await app(), '/fhir/csv-sample', 'admin', { csv: 'ID;NAME\n1;A\n2;B' });
    expect(r.json()).toMatchObject({ columns: ['ID', 'NAME'], totalRows: 2, delimiter: ';' });
    expect((await post(await app(), '/fhir/csv-sample', 'admin', { csv: '   ' })).statusCode).toBe(400);
  });
  it('is for administrators, refuses writing queries, odd host names and unknown fields, and the server\'s own addresses', async () => {
    expect((await post(await app(), '/fhir/sql-convert', 'nurse', { mapping, connection: noPort, query: 'select 1' })).statusCode).toBe(403);
    expect((await post(await app(), '/fhir/sql-sample', 'nurse', { connection: noPort, query: 'select 1' })).statusCode).toBe(403);
    expect((await post(await app(), '/fhir/sql-convert', 'admin', { mapping, connection: noPort, query: 'drop table patients' })).statusCode).toBe(400);
    expect((await post(await app(), '/fhir/sql-convert', 'admin', { mapping, connection: { ...noPort, host: 'a b;c' }, query: 'select 1' })).statusCode).toBe(400);
    expect((await post(await app(), '/fhir/sql-convert', 'admin', { mapping, connection: { ...noPort, extra: 1 }, query: 'select 1' })).statusCode).toBe(400);
    expect((await post(await app(), '/fhir/sql-convert', 'admin', { mapping, connection: { ...noPort, kind: 'oracle' }, query: 'select 1' })).statusCode).toBe(400);
    for (const host of ['localhost', '127.0.0.1', '169.254.169.254', '::1', 'db.internal', '[::1]', '2130706433']) expect((await post(await app(), '/fhir/sql-convert', 'admin', { mapping, connection: { ...noPort, host }, query: 'select 1' })).statusCode, host).toBe(400);
  });
});
