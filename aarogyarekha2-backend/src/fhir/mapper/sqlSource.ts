import pg from 'pg';
import mysql from 'mysql2/promise';
import mssql from 'mssql';
import { checkSelectOnly, type Dialect } from './sqlGuard.js';
import type { SourceRow } from './convert.js';

export const DB_KINDS = ['postgres', 'mysql', 'sqlserver'] as const;
export const DEFAULT_PORT: Record<Dialect, number> = { postgres: 5432, mysql: 3306, sqlserver: 1433 };

export interface SqlConnection { kind: Dialect; host: string; port: number; database: string; user: string; password: string; ssl: boolean }
export class SqlSourceError extends Error {
  constructor(public readonly code: 'refused_query' | 'unreachable' | 'login_failed' | 'database_missing' | 'query_failed' | 'timeout', message: string) { super(message); this.name = 'SqlSourceError'; }
}
export interface SqlClient { connect(): Promise<void>; query(sql: string): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> }
export type MakeClient = (c: SqlConnection, timeoutMs: number, limit: number) => SqlClient;

const makePg = (c: SqlConnection, timeoutMs: number): SqlClient => new pg.Client({
  host: c.host, port: c.port, database: c.database, user: c.user, password: c.password,
  ssl: c.ssl ? { rejectUnauthorized: false } : false, connectionTimeoutMillis: timeoutMs, statement_timeout: timeoutMs, query_timeout: timeoutMs, application_name: 'AarogyaRekha import',
}) as unknown as SqlClient;

const makeMysql = (c: SqlConnection, timeoutMs: number): SqlClient => {
  let conn: mysql.Connection | undefined;
  return {
    connect: async () => { conn = await mysql.createConnection({ host: c.host, port: c.port, database: c.database, user: c.user, password: c.password, ssl: c.ssl ? { rejectUnauthorized: false } : undefined, connectTimeout: timeoutMs, dateStrings: false, multipleStatements: false, supportBigNumbers: true, bigNumberStrings: true }); },
    query: async (sql: string) => { const [rows] = await conn!.query({ sql, timeout: timeoutMs }); return { rows: Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [] }; },
    end: async () => { await conn?.end(); },
  };
};

const makeMssql = (c: SqlConnection, timeoutMs: number, limit: number): SqlClient => {
  let pool: mssql.ConnectionPool | undefined;
  return {
    connect: async () => { pool = await new mssql.ConnectionPool({ server: c.host, port: c.port, database: c.database, user: c.user, password: c.password, connectionTimeout: timeoutMs, requestTimeout: timeoutMs, options: { encrypt: c.ssl, trustServerCertificate: true, readOnlyIntent: true, appName: 'AarogyaRekha import' }, pool: { max: 1, min: 0 } }).connect(); },
    query: async (sql: string) => {
      const req = pool!.request();
      if (/^SET /i.test(sql)) { await req.batch(sql); return { rows: [] }; }
      await pool!.request().batch(`SET ROWCOUNT ${limit}`);
      const res = await req.query(sql);
      await pool!.request().batch('SET ROWCOUNT 0');
      return { rows: (res.recordset ?? []) as unknown as Record<string, unknown>[] };
    },
    end: async () => { await pool?.close(); },
  };
};

export const makeClient: MakeClient = (c, timeoutMs, limit) => (c.kind === 'mysql' ? makeMysql(c, timeoutMs) : c.kind === 'sqlserver' ? makeMssql(c, timeoutMs, limit) : makePg(c, timeoutMs));

const BEGIN: Record<Dialect, string> = { postgres: 'BEGIN READ ONLY', mysql: 'START TRANSACTION READ ONLY', sqlserver: 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED' };
const END: Record<Dialect, string | null> = { postgres: 'ROLLBACK', mysql: 'ROLLBACK', sqlserver: null };

const cellOf = (v: unknown): string | number | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Buffer.isBuffer(v)) return null;
  return String(v).slice(0, 2000);
};

const NETWORK = new Set(['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'ETIMEDOUT', 'ECONNRESET', 'ESOCKET', 'ENETUNREACH', 'EAI_AGAIN', 'PROTOCOL_CONNECTION_LOST']);

function explain(e: unknown, c: SqlConnection): SqlSourceError {
  const err = e as { code?: string; message?: string; errno?: number };
  const clean = (err.message ?? 'The database returned an error.').split(c.password || '\u0000').join('').slice(0, 300);
  const code = String(err.code ?? '');
  if (code === '28P01' || code === '28000' || code === 'ER_ACCESS_DENIED_ERROR' || code === 'ER_DBACCESS_DENIED_ERROR' || code === 'ELOGIN') {
    if (c.kind === 'sqlserver' && /database/i.test(clean) && /cannot open|not exist/i.test(clean)) return new SqlSourceError('database_missing', 'That database name does not exist on the server, or this user cannot open it.');
    return new SqlSourceError('login_failed', 'The database refused that user name or password.');
  }
  if (code === '3D000' || code === 'ER_BAD_DB_ERROR') return new SqlSourceError('database_missing', 'That database name does not exist on the server.');
  if (code === '57014' || code === 'ETIMEOUT' || code === 'PROTOCOL_SEQUENCE_TIMEOUT' || code === 'ER_QUERY_TIMEOUT' || /timeout|timed out/i.test(clean)) return new SqlSourceError('timeout', 'The database took too long to answer.');
  if (NETWORK.has(code)) return new SqlSourceError('unreachable', 'The database could not be reached. Check the address, the port, and that this computer is on the hospital network.');
  return new SqlSourceError('query_failed', clean);
}

export async function pullRows(conn: SqlConnection, query: string, opts: { limit?: number; timeoutMs?: number; makeClient?: MakeClient } = {}): Promise<{ rows: SourceRow[]; columns: string[] }> {
  const limit = opts.limit ?? 5000;
  const checked = checkSelectOnly(query, limit, conn.kind);
  if (!checked.ok) throw new SqlSourceError('refused_query', checked.reason);
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const client = (opts.makeClient ?? makeClient)(conn, timeoutMs, limit);
  try {
    await client.connect();
    await client.query(BEGIN[conn.kind]);
    const res = await client.query(checked.sql);
    const end = END[conn.kind]; if (end) await client.query(end).catch(() => undefined);
    const rows = res.rows.slice(0, limit).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, cellOf(v)])) as SourceRow);
    return { rows, columns: rows[0] ? Object.keys(rows[0]) : [] };
  } catch (e) {
    if (e instanceof SqlSourceError) throw e;
    throw explain(e, conn);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function sampleRows(conn: SqlConnection, query: string, opts: { makeClient?: MakeClient } = {}): Promise<{ rows: SourceRow[]; columns: string[] }> {
  return pullRows(conn, query, { ...opts, limit: 8 });
}
