import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { VisitError, type AuditEvent, type Deps, type DoneRow, type UserReader, type UserWriter, type VisitFlow } from '../src/deps.js';
import type { EncounterRow } from '../src/fhir/project.js';

const F1 = '22222222-2222-4222-8222-222222222222';
const E = '33333333-3333-4333-8333-333333333333';
const mem = (role: string) => ({ facilityId: F1, facilityName: 'F', facilityType: 'phc', role });
const enc = { id: E, patient_id: 'p', facility_id: F1, status: 'in_review' } as unknown as EncounterRow;
const doneRow: DoneRow = { encounterId: E, facilityId: F1, patientRef: 'AR-0001', patientName: 'Test Patient', sex: 'female', urgencyCode: 'orange', outcome: 'treated_here', finishedAt: '2026-10-08T05:00:00.000Z', by: 'Nurse Das', waitedMinutes: 25 };

interface World { members: Record<string, ReturnType<typeof mem>[]>; calls: { op: string; a: any }[]; fail: VisitError | null; requireMfa: boolean; auditLog: AuditEvent[]; absent: boolean; hidden: boolean }
let w: World;

const make = async () => {
  const reader = (t: string): UserReader => ({
    getEncounter: async () => (w.hidden ? null : enc), getMe: async () => ({ displayName: null, memberships: w.members[t] ?? [] }),
  } as unknown as UserReader);
  const visitFlow: VisitFlow = {
    callIn: async a => { w.calls.push({ op: 'callIn', a }); if (w.fail) throw w.fail; return { status: 'in_review' }; },
    complete: async a => { w.calls.push({ op: 'complete', a }); if (w.fail) throw w.fail; return { outcome: a.outcome, queueStatus: a.outcome === 'treated_here' ? 'seen' : a.outcome === 'sent_home' ? 'closed' : 'no_show' }; },
    handOff: async a => { w.calls.push({ op: 'handOff', a }); if (w.fail) throw w.fail; return { doctorId: a.doctorId }; },
    doctors: async (actor, facilityId) => { w.calls.push({ op: 'doctors', a: { actor, facilityId } }); if (w.fail) throw w.fail; return [{ userId: 'd1', name: 'Dr Rao', role: 'doctor', onDuty: true, open: { total: 1, red: 1, orange: 0, yellow: 0, green: 0 } }]; },
    getSchedule: async (actor, facilityId) => { w.calls.push({ op: 'getSchedule', a: { actor, facilityId } }); if (w.fail) throw w.fail; return [{ weekday: 1, starts: '09:00', ends: '13:00' }]; },
    setSchedule: async a => { w.calls.push({ op: 'setSchedule', a }); if (w.fail) throw w.fail; return a.days.length; },
    setOnDuty: async a => { w.calls.push({ op: 'setOnDuty', a }); if (w.fail) throw w.fail; return a.onDuty; },
    done: async (f, hours) => { w.calls.push({ op: 'done', a: { f, hours } }); return [doneRow]; },
  };
  const deps = {
    verifyToken: async (t: string) => (t in w.members ? { userId: 'u-' + t, aal: t === 'nurse1' ? 'aal1' : 'aal2' } : null), userReader: reader, userWriter: () => ({}) as UserWriter,
    ...(w.absent ? {} : { visitFlow }), audit: async (e: AuditEvent) => { w.auditLog.push(e); },
  } as unknown as Deps;
  return buildApp({ allowedOrigins: [], requireMfa: w.requireMfa }, deps);
};
type App = Awaited<ReturnType<typeof make>>;
const call = (app: App, method: 'GET' | 'POST' | 'PUT', url: string, token: string | null, body?: object) => app.inject({ method, url, ...(body ? { payload: body } : {}), headers: token ? { authorization: `Bearer ${token}` } : {} });

beforeEach(() => { w = { members: { nurse: [mem('nurse')], nurse1: [mem('nurse')], hw: [mem('health_worker')], admin: [mem('facility_admin')] }, calls: [], fail: null, requireMfa: false, auditLog: [], absent: false, hidden: false }; });

describe('calling in', () => {
  it('calls the patient in as the caller', async () => {
    const r = await call(await make(), 'POST', `/encounters/${E}/call-in`, 'hw');
    expect(r.statusCode).toBe(200); expect(w.calls[0]).toEqual({ op: 'callIn', a: { actor: 'u-hw', encounterId: E } }); expect(r.json()).toMatchObject({ status: 'in_review' });
  });
  it('needs a login, a valid id, and a record the caller can see (404 otherwise)', async () => {
    const app = await make();
    expect((await call(app, 'POST', `/encounters/${E}/call-in`, null)).statusCode).toBe(401); expect((await call(app, 'POST', '/encounters/nope/call-in', 'hw')).statusCode).toBe(400);
    w.hidden = true; expect((await call(await make(), 'POST', `/encounters/${E}/call-in`, 'hw')).statusCode).toBe(404); expect(w.calls).toEqual([]);
  });
  it('turns the database refusals into plain words', async () => {
    const app = await make();
    w.fail = new VisitError('taken', 'x'); const a = await call(app, 'POST', `/encounters/${E}/call-in`, 'hw'); expect(a.statusCode).toBe(409); expect(a.json().issue[0].details.text).toMatch(/already being seen/);
    w.fail = new VisitError('forbidden', 'x'); expect((await call(app, 'POST', `/encounters/${E}/call-in`, 'admin')).statusCode).toBe(403);
    w.fail = new VisitError('state', 'x'); expect((await call(app, 'POST', `/encounters/${E}/call-in`, 'hw')).statusCode).toBe(409);
  });
  it('says plainly when the feature is not set up', async () => { w.absent = true; expect((await call(await make(), 'POST', `/encounters/${E}/call-in`, 'hw')).statusCode).toBe(503); });
});

describe('completing the visit', () => {
  it('completes with each outcome', async () => {
    const app = await make();
    for (const [o, qs] of [['treated_here', 'seen'], ['sent_home', 'closed'], ['did_not_wait', 'no_show']] as const) {
      const r = await call(app, 'POST', `/encounters/${E}/complete`, 'nurse', { outcome: o }); expect(r.statusCode, o).toBe(200); expect(r.json()).toMatchObject({ outcome: o, queueStatus: qs });
    }
    expect(w.calls.map(c => c.a.outcome)).toEqual(['treated_here', 'sent_home', 'did_not_wait']);
  });
  it('refuses a referral outcome, unknown outcomes and extra fields at the door', async () => {
    const app = await make();
    for (const b of [{ outcome: 'referred' }, { outcome: 'cured' }, {}, { outcome: 'sent_home', note: 'x' }]) expect((await call(app, 'POST', `/encounters/${E}/complete`, 'nurse', b)).statusCode, JSON.stringify(b)).toBe(400);
    expect(w.calls).toEqual([]);
  });
  it('treated or sent home need the second factor when required; did not wait does not', async () => {
    w.requireMfa = true; const app = await make();
    expect((await call(app, 'POST', `/encounters/${E}/complete`, 'nurse1', { outcome: 'treated_here' })).statusCode).toBe(403); expect(w.calls).toEqual([]);
    expect((await call(app, 'POST', `/encounters/${E}/complete`, 'nurse1', { outcome: 'did_not_wait' })).statusCode).toBe(200);
    expect((await call(app, 'POST', `/encounters/${E}/complete`, 'nurse', { outcome: 'treated_here' })).statusCode).toBe(200);
  });
  it('says to review first, and not allowed, in plain words', async () => {
    const app = await make();
    w.fail = new VisitError('review_first', 'x'); const a = await call(app, 'POST', `/encounters/${E}/complete`, 'nurse', { outcome: 'treated_here' }); expect(a.statusCode).toBe(409); expect(a.json().issue[0].details.text).toMatch(/review the priority/);
    w.fail = new VisitError('forbidden', 'x'); expect((await call(app, 'POST', `/encounters/${E}/complete`, 'hw', { outcome: 'treated_here' })).statusCode).toBe(403);
  });
});

describe('who was seen', () => {
  it('lists the last day for the facilities the caller works at, and audits the read', async () => {
    const r = await call(await make(), 'GET', '/queue/done', 'nurse');
    expect(r.statusCode).toBe(200); expect(w.calls[0]).toEqual({ op: 'done', a: { f: [F1], hours: 24 } }); expect(r.json().done[0]).toMatchObject({ patientRef: 'AR-0001', outcome: 'treated_here', waitedMinutes: 25 });
    expect(w.auditLog.at(-1)).toMatchObject({ entityType: 'queue_done', action: 'read' }); expect(JSON.stringify(w.auditLog)).not.toMatch(/Test Patient/);
  });
  it('accepts hours between 1 and 72 only, and refuses a facility administrator', async () => {
    const app = await make(); expect((await call(app, 'GET', '/queue/done?hours=72', 'nurse')).statusCode).toBe(200); expect((await call(app, 'GET', '/queue/done?hours=0', 'nurse')).statusCode).toBe(400); expect((await call(app, 'GET', '/queue/done?hours=500', 'nurse')).statusCode).toBe(400);
    expect((await call(app, 'GET', '/queue/done', 'admin')).statusCode).toBe(403); expect((await call(app, 'GET', '/queue/done', null)).statusCode).toBe(401);
  });
});

describe('before the migration is applied', () => {
  it('every visit route answers a clear 503 and not a crash', async () => {
    const app = await make(); w.fail = new VisitError('not_set_up', 'x');
    expect((await call(app, 'POST', `/encounters/${E}/call-in`, 'hw')).statusCode).toBe(503); expect((await call(app, 'POST', `/encounters/${E}/complete`, 'nurse', { outcome: 'sent_home' })).statusCode).toBe(503);
  });
});

const D1 = '44444444-4444-4444-8444-444444444444';

describe('handing a patient to a doctor', () => {
  it('passes the chosen doctor and the caller to the database and records it', async () => {
    const r = await call(await make(), 'POST', `/encounters/${E}/hand-off`, 'nurse', { doctorId: D1 });
    expect(r.statusCode).toBe(200); expect(r.json()).toEqual({ encounterId: E, doctorId: D1 }); expect(w.calls[0]).toEqual({ op: 'handOff', a: { actor: 'u-nurse', encounterId: E, doctorId: D1 } });
    expect(w.auditLog.find(a => a.entityType === 'hand_off')).toMatchObject({ action: 'update', outcome: 'success', details: { doctor: D1 } });
  });
  it('needs a login, a doctor id, a record the caller can see, and no extra fields', async () => {
    const app = await make();
    expect((await call(app, 'POST', `/encounters/${E}/hand-off`, null, { doctorId: D1 })).statusCode).toBe(401);
    expect((await call(app, 'POST', `/encounters/${E}/hand-off`, 'nurse', {})).statusCode).toBe(400); expect((await call(app, 'POST', `/encounters/${E}/hand-off`, 'nurse', { doctorId: 'x' })).statusCode).toBe(400);
    expect((await call(app, 'POST', `/encounters/${E}/hand-off`, 'nurse', { doctorId: D1, extra: 1 })).statusCode).toBe(400); expect(w.calls).toEqual([]);
    w.hidden = true; expect((await call(await make(), 'POST', `/encounters/${E}/hand-off`, 'nurse', { doctorId: D1 })).statusCode).toBe(404);
  });
  it('turns each refusal into plain words', async () => {
    const app = await make(); const go = () => call(app, 'POST', `/encounters/${E}/hand-off`, 'nurse', { doctorId: D1 });
    w.fail = new VisitError('off_duty', 'x'); const a = await go(); expect(a.statusCode).toBe(409); expect(a.json().issue[0].details.text).toMatch(/off duty/);
    w.fail = new VisitError('review_first', 'x'); expect((await go()).statusCode).toBe(409);
    w.fail = new VisitError('taken', 'x'); expect((await go()).statusCode).toBe(409);
    w.fail = new VisitError('forbidden', 'x'); expect((await go()).statusCode).toBe(403);
    w.fail = new VisitError('invalid', 'x'); expect((await go()).statusCode).toBe(400);
  });
  it('another doctor’s patient says so when called in', async () => {
    w.fail = new VisitError('handed_elsewhere', 'x'); const r = await call(await make(), 'POST', `/encounters/${E}/call-in`, 'nurse'); expect(r.statusCode).toBe(409); expect(r.json().issue[0].details.text).toMatch(/another doctor/);
  });
});

describe('the doctor list and the duty switch', () => {
  it('lists the facility’s doctors with their open patients', async () => {
    const r = await call(await make(), 'GET', `/facilities/${F1}/doctors`, 'nurse');
    expect(r.statusCode).toBe(200); expect(r.json().doctors[0]).toMatchObject({ name: 'Dr Rao', onDuty: true, open: { total: 1, red: 1 } }); expect(w.calls[0]).toEqual({ op: 'doctors', a: { actor: 'u-nurse', facilityId: F1 } });
  });
  it('needs a login and a real facility id, and refuses a stranger', async () => {
    const app = await make();
    expect((await call(app, 'GET', `/facilities/${F1}/doctors`, null)).statusCode).toBe(401); expect((await call(app, 'GET', '/facilities/nope/doctors', 'nurse')).statusCode).toBe(400);
    w.fail = new VisitError('forbidden', 'x'); expect((await call(app, 'GET', `/facilities/${F1}/doctors`, 'nurse')).statusCode).toBe(403);
  });
  it('a doctor switches their own duty on and off, and it is recorded', async () => {
    const r = await call(await make(), 'PUT', '/me/duty', 'nurse', { facilityId: F1, onDuty: false });
    expect(r.statusCode).toBe(200); expect(r.json()).toEqual({ facilityId: F1, onDuty: false }); expect(w.calls[0]).toEqual({ op: 'setOnDuty', a: { actor: 'u-nurse', facilityId: F1, onDuty: false } });
    expect(w.auditLog.find(a => a.entityType === 'doctor_duty')).toMatchObject({ details: { onDuty: false } });
  });
  it('refuses a bad body and a caller who is not a doctor', async () => {
    const app = await make();
    expect((await call(app, 'PUT', '/me/duty', 'nurse', { facilityId: F1 })).statusCode).toBe(400); expect((await call(app, 'PUT', '/me/duty', null, { facilityId: F1, onDuty: true })).statusCode).toBe(401);
    w.fail = new VisitError('forbidden', 'x'); expect((await call(app, 'PUT', '/me/duty', 'nurse', { facilityId: F1, onDuty: true })).statusCode).toBe(403);
  });
});

describe('working hours', () => {
  const days = [{ weekday: 1, starts: '09:00', ends: '13:00' }, { weekday: 4, starts: '14:30', ends: '18:00' }];
  it('reads the caller\u2019s own hours', async () => {
    const r = await call(await make(), 'GET', `/me/schedule?facilityId=${F1}`, 'nurse');
    expect(r.statusCode).toBe(200); expect(r.json()).toEqual({ facilityId: F1, days: [{ weekday: 1, starts: '09:00', ends: '13:00' }] }); expect(w.calls[0]).toEqual({ op: 'getSchedule', a: { actor: 'u-nurse', facilityId: F1 } });
  });
  it('saves the hours and records how many days, not which', async () => {
    const r = await call(await make(), 'PUT', '/me/schedule', 'nurse', { facilityId: F1, days });
    expect(r.statusCode).toBe(200); expect(w.calls[0]).toEqual({ op: 'setSchedule', a: { actor: 'u-nurse', facilityId: F1, days } });
    expect(w.auditLog.find(a => a.entityType === 'doctor_schedule')).toMatchObject({ action: 'update', outcome: 'success', details: { days: 2 } });
  });
  it('refuses a missing facility, a bad day, a time that is not HH:MM, an end before the start, an extra field and too many days', async () => {
    const app = await make(); const put = (body: object) => call(app, 'PUT', '/me/schedule', 'nurse', body);
    expect((await call(app, 'GET', '/me/schedule', 'nurse')).statusCode).toBe(400); expect((await call(app, 'GET', '/me/schedule?facilityId=nope', 'nurse')).statusCode).toBe(400);
    for (const bad of [{ days }, { facilityId: F1, days: [{ weekday: 7, starts: '09:00', ends: '10:00' }] }, { facilityId: F1, days: [{ weekday: 1, starts: '9:00', ends: '10:00' }] }, { facilityId: F1, days: [{ weekday: 1, starts: '24:00', ends: '25:00' }] },
      { facilityId: F1, days: [{ weekday: 1, starts: '10:00', ends: '09:00' }] }, { facilityId: F1, days: [{ weekday: 1, starts: '09:00', ends: '10:00', x: 1 }] }, { facilityId: F1, days: Array.from({ length: 15 }, () => ({ weekday: 1, starts: '09:00', ends: '10:00' })) }, { facilityId: F1, days, extra: 1 }])
      expect((await put(bad)).statusCode, JSON.stringify(bad).slice(0, 60)).toBe(400);
    expect(w.calls).toEqual([]);
  });
  it('needs a login, and a caller who is not a doctor is refused', async () => {
    const app = await make(); expect((await call(app, 'PUT', '/me/schedule', null, { facilityId: F1, days })).statusCode).toBe(401); expect((await call(app, 'GET', `/me/schedule?facilityId=${F1}`, null)).statusCode).toBe(401);
    w.fail = new VisitError('forbidden', 'x'); expect((await call(app, 'PUT', '/me/schedule', 'nurse', { facilityId: F1, days })).statusCode).toBe(403); expect((await call(app, 'GET', `/me/schedule?facilityId=${F1}`, 'nurse')).statusCode).toBe(403);
  });
});
