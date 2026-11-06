import { z } from 'zod';
import type { Bundle } from 'fhir/r4';
import type { RouteCtx, RouteHelpers } from './intake.js';
import { convertRows } from '../fhir/mapper/convert.js';
import { mappingSchema } from '../fhir/mapper/mapping.js';
import { previewBundle } from '../fhir/mapper/importBundle.js';
import { parseCsv } from '../fhir/mapper/csv.js';
import { pullRows, sampleRows, SqlSourceError, DB_KINDS, DEFAULT_PORT, type SqlConnection } from '../fhir/mapper/sqlSource.js';
import { refusedHost } from '../fhir/mapper/hostGuard.js';
import { toOpConsultDocuments } from '../fhir/abdm/opConsult.js';
import { validateOpConsult } from '../fhir/abdm/validate.js';
import { possibleDuplicates } from '../intake/duplicates.js';

const FHIR = 'application/fhir+json; charset=utf-8';
const cell = z.union([z.string().max(2000), z.number(), z.null()]);

const convertBody = z.object({
  mapping: mappingSchema,
  rows: z.array(z.record(z.string().max(120), cell)).min(1).max(5000),
}).strict();

const bundleBody = z.object({ bundle: z.object({ resourceType: z.literal('Bundle'), entry: z.array(z.object({ fullUrl: z.string().optional(), resource: z.object({ resourceType: z.string() }).passthrough().optional() }).passthrough()).max(20000).optional() }).passthrough() }).strict();

const csvBody = z.object({ mapping: mappingSchema, csv: z.string().min(1).max(8 * 1024 * 1024) }).strict();
const documentsBody = z.object({
  bundle: z.object({ resourceType: z.literal('Bundle'), entry: z.array(z.object({ fullUrl: z.string().optional(), resource: z.object({ resourceType: z.string() }).passthrough().optional() }).passthrough()).max(20000) }).passthrough(),
  organizationName: z.string().trim().min(2).max(160),
  authorName: z.string().trim().min(2).max(120),
  licenceNumber: z.string().trim().max(40).optional(),
}).strict();
const connectionSchema = z.object({
  kind: z.enum(DB_KINDS), host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9.\-:_[\]]+$/), port: z.number().int().min(1).max(65535).optional(),
  database: z.string().trim().min(1).max(120), user: z.string().trim().min(1).max(120), password: z.string().min(0).max(200), ssl: z.boolean().default(false),
}).strict();
const sqlBody = z.object({ mapping: mappingSchema, connection: connectionSchema, query: z.string().min(1).max(8000) }).strict();
const sqlSampleBody = z.object({ connection: connectionSchema, query: z.string().min(1).max(8000) }).strict();
const csvSampleBody = z.object({ csv: z.string().min(1).max(8 * 1024 * 1024) }).strict();
const importBody = z.object({ bundle: documentsBody.shape.bundle, facilityId: z.string().uuid() }).strict();

export function registerFhirToolRoutes(c: RouteCtx, h: RouteHelpers): void {
  const { app, authenticate, fail } = c;

  const admin = async (req: Parameters<typeof authenticate>[0], reply: Parameters<typeof authenticate>[1]): Promise<boolean> => {
    const me = await req.reader!.getMe().catch(() => undefined);
    if (me === undefined) { fail(reply, 502, 'transient', 'Your profile could not be loaded. Try again.'); return false; }
    if (!me.memberships.some(m => m.role === 'facility_admin')) { fail(reply, 403, 'forbidden', 'Administrator access is needed for this screen.'); return false; }
    return true;
  };

  app.post('/fhir/convert', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await admin(req, reply))) return;
    const body = convertBody.safeParse(req.body); if (!body.success) return h.invalid(reply, body.error);
    const out = convertRows(body.data.mapping, body.data.rows);
    await h.note(req, { action: 'create', entityType: 'fhir_convert', outcome: 'success', details: { mapping: body.data.mapping.name, rows: out.report.rowsRead, converted: out.report.rowsConverted, skipped: out.report.rowsSkipped } });
    return reply.type(FHIR).send({ bundle: out.bundle, report: out.report });
  });

  app.post('/fhir/import-preview', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await admin(req, reply))) return;
    const body = bundleBody.safeParse(req.body); if (!body.success) return h.invalid(reply, body.error);
    const preview = previewBundle(body.data.bundle as unknown as Bundle);
    await h.note(req, { action: 'read', entityType: 'fhir_import_preview', outcome: 'success', details: preview.counts });
    return reply.send({ ...preview, written: false, note: 'Nothing was saved. This only shows what could be carried over.' });
  });

  app.post('/fhir/convert-csv', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await admin(req, reply))) return;
    const body = csvBody.safeParse(req.body); if (!body.success) return h.invalid(reply, body.error);
    const parsed = parseCsv(body.data.csv);
    if (parsed.rows.length === 0) return fail(reply, 400, 'invalid', parsed.problems[0] ?? 'The file has no rows.');
    const out = convertRows(body.data.mapping, parsed.rows.slice(0, 5000));
    await h.note(req, { action: 'create', entityType: 'fhir_convert', outcome: 'success', details: { mapping: body.data.mapping.name, source: 'csv', rows: out.report.rowsRead, converted: out.report.rowsConverted, skipped: out.report.rowsSkipped } });
    return reply.type(FHIR).send({ bundle: out.bundle, report: out.report, file: { headers: parsed.headers, delimiter: parsed.delimiter, problems: parsed.problems } });
  });

  app.post('/fhir/csv-sample', { preHandler: authenticate, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await admin(req, reply))) return;
    const body = csvSampleBody.safeParse(req.body); if (!body.success) return h.invalid(reply, body.error);
    const parsed = parseCsv(body.data.csv);
    if (parsed.rows.length === 0) return fail(reply, 400, 'invalid', parsed.problems[0] ?? 'The file has no rows.');
    return reply.send({ columns: parsed.headers, rows: parsed.rows.slice(0, 8), totalRows: parsed.rows.length, delimiter: parsed.delimiter, problems: parsed.problems });
  });

  const pull = async (req: Parameters<typeof authenticate>[0], reply: Parameters<typeof authenticate>[1], raw: z.infer<typeof connectionSchema>, query: string, sample: boolean) => {
    const connection: SqlConnection = { ...raw, port: raw.port ?? DEFAULT_PORT[raw.kind] };
    const refused = await refusedHost(connection.host);
    if (refused) { fail(reply, 400, 'invalid', refused); return null; }
    try { return await (sample ? sampleRows(connection, query) : pullRows(connection, query)); }
    catch (e) {
      const known = e instanceof SqlSourceError;
      await h.note(req, { action: 'read', entityType: 'fhir_sql_source', outcome: 'error', details: { kind: connection.kind, reason: known ? e.code : 'query_failed' } });
      fail(reply, known && e.code === 'refused_query' ? 400 : 502, known && e.code === 'refused_query' ? 'invalid' : 'transient', known ? e.message : 'The database query failed.');
      return null;
    }
  };

  app.post('/fhir/sql-sample', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await admin(req, reply))) return;
    const body = sqlSampleBody.safeParse(req.body); if (!body.success) return h.invalid(reply, body.error);
    const pulled = await pull(req, reply, body.data.connection, body.data.query, true); if (!pulled) return;
    if (pulled.rows.length === 0) return fail(reply, 400, 'invalid', 'The query returned no rows.');
    await h.note(req, { action: 'read', entityType: 'fhir_sql_source', outcome: 'success', details: { kind: body.data.connection.kind, sample: true, rows: pulled.rows.length } });
    return reply.send({ columns: pulled.columns, rows: pulled.rows, kind: body.data.connection.kind });
  });

  app.post('/fhir/sql-convert', { preHandler: authenticate, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await admin(req, reply))) return;
    const body = sqlBody.safeParse(req.body); if (!body.success) return h.invalid(reply, body.error);
    const pulled = await pull(req, reply, body.data.connection, body.data.query, false); if (!pulled) return;
    if (pulled.rows.length === 0) return fail(reply, 400, 'invalid', 'The query returned no rows.');
    const out = convertRows(body.data.mapping, pulled.rows);
    await h.note(req, { action: 'create', entityType: 'fhir_convert', outcome: 'success', details: { mapping: body.data.mapping.name, source: 'sql', kind: body.data.connection.kind, rows: out.report.rowsRead, converted: out.report.rowsConverted, skipped: out.report.rowsSkipped } });
    return reply.type(FHIR).send({ bundle: out.bundle, report: out.report, source: { kind: body.data.connection.kind, columns: pulled.columns, rows: pulled.rows.length } });
  });

  app.post('/fhir/abdm-documents', { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await admin(req, reply))) return;
    const body = documentsBody.safeParse(req.body); if (!body.success) return h.invalid(reply, body.error);
    const set = toOpConsultDocuments(body.data.bundle as unknown as Bundle, { organization: { name: body.data.organizationName }, author: { name: body.data.authorName, ...(body.data.licenceNumber ? { licenceNumber: body.data.licenceNumber } : {}) } });
    const checked = set.documents.map(d => ({ id: d.id, ...validateOpConsult(d) }));
    await h.note(req, { action: 'create', entityType: 'fhir_abdm_documents', outcome: 'success', details: { documents: set.documents.length, skipped: set.skipped.length, invalid: checked.filter(c => !c.valid).length } });
    return reply.type(FHIR).send({ documents: set.documents, skipped: set.skipped, validation: checked, validatedAgainstAbdm: false });
  });

  app.post('/fhir/import', { preHandler: authenticate, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = importBody.safeParse(req.body); if (!body.success) return h.invalid(reply, body.error);
    const me = await req.reader!.getMe().catch(() => undefined);
    if (me === undefined) return fail(reply, 502, 'transient', 'Your profile could not be loaded. Try again.');
    const allowed = me.memberships.some(m => m.facilityId === body.data.facilityId && ['health_worker', 'nurse', 'doctor', 'medical_officer'].includes(m.role));
    if (!allowed) return fail(reply, 403, 'forbidden', 'Only clinical staff at that facility can add patients to it.');
    const preview = previewBundle(body.data.bundle as unknown as Bundle);
    const existing = await req.reader!.listPatients(undefined, 500).catch(() => undefined);
    if (existing === undefined) return fail(reply, 502, 'transient', 'Existing patients could not be checked. Try again.');
    const created: { sourceId: string; id: string; publicRef: string }[] = []; const skipped: { sourceId: string; name: string; reason: string }[] = [];
    const seen: typeof existing = [...existing];
    for (const p of preview.patients) {
      const nameOk = /^[\p{L}\p{M}\p{N} .\-']+$/u.test(p.fullName) && p.fullName.length <= 120;
      if (!nameOk) { skipped.push({ sourceId: p.sourceId, name: p.fullName, reason: 'The name has characters this app does not accept.' }); continue; }
      if (p.birthDate === null && p.ageYears === null) { skipped.push({ sourceId: p.sourceId, name: p.fullName, reason: 'No birth date or age.' }); continue; }
      const key = { fullName: p.fullName, sex: p.sex, birthDate: p.birthDate ?? undefined, ageYears: p.ageYears ?? undefined };
      if (possibleDuplicates(seen, key).length > 0) { skipped.push({ sourceId: p.sourceId, name: p.fullName, reason: 'Someone with the same name and age is already registered.' }); continue; }
      try {
        const r = await h.writerFor(req).registerPatient({ facilityId: body.data.facilityId, fullName: p.fullName, sex: p.sex, ...(p.birthDate ? { birthDate: p.birthDate } : { ageYears: p.ageYears! }), preferredLanguage: /^[a-z]{2,3}$/.test(p.language ?? '') ? p.language! : 'en', ...(p.phone && /^\+?[0-9]{8,15}$/.test(p.phone) ? { phone: p.phone } : {}), ...(p.district ? { district: p.district.slice(0, 80) } : {}), ...(p.state ? { state: p.state.slice(0, 80) } : {}), ...(p.pincode && /^\d{6}$/.test(p.pincode) ? { pincode: p.pincode } : {}) });
        created.push({ sourceId: p.sourceId, id: r.id, publicRef: r.publicRef });
        seen.push({ id: r.id, public_ref: r.publicRef, full_name: p.fullName, sex: p.sex, birth_date: p.birthDate, age_years_reported: p.ageYears } as (typeof seen)[number]);
      } catch (err) { return h.dbFail(req, reply, err); }
    }
    await h.note(req, { action: 'create', entityType: 'fhir_import', facilityId: body.data.facilityId, outcome: 'success', details: { created: created.length, skipped: skipped.length } });
    return reply.code(201).send({ created, skipped, visitsNotImported: preview.counts.visits, note: 'Patients were added. Past visits and measurements were not, because they would appear as open work. Keep the source file for the history.' });
  });
}
