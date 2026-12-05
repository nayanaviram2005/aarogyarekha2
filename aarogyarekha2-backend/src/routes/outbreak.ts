import { z } from 'zod';
import type { RouteCtx, RouteHelpers } from './intake.js';
import { detectClusters } from '../outbreak/detect.js';
import { EXPECTED, testCases } from '../outbreak/testCases.js';

const query = z.object({ days: z.coerce.number().int().min(3).max(30).default(7) }).strict();
const LIMIT = 5000;
const DAY = 86_400_000;

export function registerOutbreakRoutes(c: RouteCtx, _h: RouteHelpers): void {
  const { app, deps, authenticate, fail } = c;

  app.get('/outbreak/signals', { preHandler: authenticate }, async (req, reply) => {
    if (!deps.outbreakSource) return fail(reply, 503, 'not-supported', 'Outbreak watch is not set up.');
    const q = query.safeParse(req.query); if (!q.success) return fail(reply, 400, 'invalid', 'Days must be a whole number from 3 to 30.');
    const me = await req.reader!.getMe().catch(() => undefined);
    if (me === undefined) return fail(reply, 502, 'transient', 'Your profile could not be loaded. Try again.');
    const ids = [...new Set(me.memberships.map(m => m.facilityId))];
    if (ids.length === 0) return fail(reply, 403, 'forbidden', 'Join a facility to see outbreak signals.');
    const now = Date.now();
    const rows = await deps.outbreakSource(req.headers.authorization!.slice(7).trim()).cases(ids, new Date(now - 2 * q.data.days * DAY).toISOString(), LIMIT).catch(() => undefined);
    if (rows === undefined) return fail(reply, 502, 'transient', 'Cases could not be loaded. Try again.');
    if (!(await c.auditOrFail(req, reply, { action: 'read', entityType: 'outbreak_signals', outcome: 'success', details: { cases: rows.length, days: q.data.days } }))) return;
    return reply.send({ ...detectClusters(rows, now, q.data.days), truncated: rows.length >= LIMIT });
  });

  app.post('/outbreak/test', { preHandler: authenticate, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (_req, reply) => {
    const now = Date.now();
    const cases = testCases(now);
    const result = detectClusters(cases, now, 7);
    const checks = EXPECTED.map(e => {
      const a = result.alerts.find(x => x.syndrome === e.syndrome && x.area === e.area);
      return { syndrome: e.syndrome, area: e.area, expected: e.level, got: a?.level ?? null, why: e.why, ok: (a?.level ?? null) === e.level };
    });
    const extra = result.alerts.filter(a => !EXPECTED.some(e => e.syndrome === a.syndrome && e.area === a.area)).map(a => ({ syndrome: a.syndrome, area: a.area, got: a.level }));
    return reply.send({
      note: 'Fifty made-up cases. Nothing is read from or saved to your patient records.',
      cases: cases.map(x => ({ id: x.id, text: x.text, language: x.language, village: x.village, ageYears: x.ageYears, sex: x.sex, hoursAgo: x.hoursAgo })),
      result, checks, extra, passed: checks.every(k => k.ok) && extra.length === 0,
    });
  });
}
