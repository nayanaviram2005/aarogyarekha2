import type { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeDb } from './helpers/pg.js';

let db: PGlite;
const F = randomUUID(), P = randomUUID(), RS = randomUUID();
const U = { nurse: randomUUID(), d1: randomUUID(), d2: randomUUID(), admin: randomUUID() };
const rows = async (sql: string, p: unknown[] = []) => (await db.query(sql, p as any[])).rows as any[];
const handOff = (u: string, e: string, d: string) => rows(`select app.hand_off($1::uuid, $2::uuid, $3::uuid) r`, [u, e, d]).then(r => r[0].r);
const callIn = (u: string, e: string) => rows(`select app.call_in($1::uuid, $2::uuid) r`, [u, e]).then(r => r[0].r);
const duty = (u: string, on: boolean) => rows(`select app.set_on_duty($1::uuid, $2::uuid, $3::boolean) r`, [u, F, on]);
const setSchedule = (u: string, days: unknown) => rows(`select app.set_schedule($1::uuid, $2::uuid, $3::jsonb) r`, [u, F, JSON.stringify(days)]).then(r => r[0].r);
const doctors = () => rows(`select * from app.facility_doctors($1::uuid, $2::uuid)`, [U.nurse, F]);
const fails = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { const x = e as { code?: string; message: string; hint?: string }; return { code: x.code, message: x.message, hint: x.hint }; } };

const ist = () => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()); const g = (t: string) => p.find(x => x.type === t)!.value; return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')), minutes: Number(g('hour')) * 60 + Number(g('minute')) }; };
const aroundNow = () => ({ weekday: ist().dow, starts: '00:00', ends: '23:59' });
const otherDay = () => ({ weekday: (ist().dow + 3) % 7, starts: '00:00', ends: '23:59' });

async function patient(urgency = 'orange', queueStatus = 'waiting') {
  const e = randomUUID(), a = randomUUID();
  await db.query(`insert into public.encounters (id, patient_id, facility_id, status) values ($1, $2, $3, 'submitted')`, [e, P, F]);
  await db.query(`insert into public.triage_assessments (id, encounter_id, version, rule_set_id, basis, urgency_code, note, input_fingerprint, engine_version) values ($1, $2, 1, $3, 'rules_engine', $4, '{}'::jsonb, 'fp', 'test')`, [a, e, RS, urgency]);
  await db.query(`insert into public.queue_items (encounter_id, facility_id, urgency_code, status, entered_at) values ($1, $2, $3, $4::public.queue_status, now() - interval '10 minutes')`, [e, F, urgency, queueStatus]);
  await db.query(`insert into public.review_actions (encounter_id, assessment_id, reviewer_id, action, from_urgency_code, to_urgency_code) values ($1, $2, $3, 'approve', $4, $4)`, [e, a, U.nurse, urgency]);
  return e;
}
const q = async (e: string) => (await rows(`select status::text s, assigned_to, assigned_doctor, handed_off_at, released_at from public.queue_items where encounter_id = $1`, [e]))[0];
const reset = async () => { await db.query(`delete from public.doctor_schedules`); await db.query(`update public.memberships set on_duty = true`); await db.query(`update public.queue_items set status = 'closed'`); };

beforeAll(async () => {
  db = await makeDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@t.test`]);
  await db.query(`insert into public.facilities (id, name, type) values ($1, 'PHC', 'phc')`, [F]);
  await db.query(`insert into public.patients (id, registered_facility_id, full_name) values ($1, $2, 'Test Patient')`, [P, F]);
  await db.query(`insert into public.memberships (user_id, facility_id, role) values ($1,$5,'nurse'), ($2,$5,'doctor'), ($3,$5,'doctor'), ($4,$5,'facility_admin')`, [U.nurse, U.d1, U.d2, U.admin, F]);
  await db.query(`insert into public.triage_rule_sets (id, name, version, status, source_citation, definition, approved_at) values ($1, 't', '1', 'approved', 'TEST FIXTURE', '{}'::jsonb, now())`, [RS]);
});

describe('working hours', () => {
  it('a doctor with no hours set is available whenever the switch is on', async () => {
    await reset(); expect((await rows(`select app.is_effectively_on_duty($1::uuid, $2::uuid) r`, [U.d1, F]))[0].r).toBe(true);
    await duty(U.d1, false); expect((await rows(`select app.is_effectively_on_duty($1::uuid, $2::uuid) r`, [U.d1, F]))[0].r).toBe(false);
  });
  it('is available inside the hours and not outside them, and the list says which', async () => {
    await reset(); await setSchedule(U.d1, [aroundNow()]);
    let d1 = (await doctors()).find(x => x.user_id === U.d1); expect(d1).toMatchObject({ on_duty: true, switch_on: true, in_hours: true });
    await setSchedule(U.d1, [otherDay()]);
    d1 = (await doctors()).find(x => x.user_id === U.d1); expect(d1).toMatchObject({ on_duty: false, switch_on: true, in_hours: false });
    expect((await doctors()).find(x => x.user_id === U.d2)).toMatchObject({ on_duty: true, in_hours: null });
  });
  it('a nurse cannot hand a patient to a doctor who is outside their hours', async () => {
    await reset(); await setSchedule(U.d1, [otherDay()]); const e = await patient();
    expect(await fails(handOff(U.nurse, e, U.d1))).toMatchObject({ code: '22023', hint: 'off_duty' });
    await setSchedule(U.d1, [aroundNow()]); await handOff(U.nurse, e, U.d1); expect((await q(e)).assigned_doctor).toBe(U.d1);
  });
  it('the switch wins over the hours: switched off inside hours is still off', async () => {
    await reset(); await setSchedule(U.d1, [aroundNow()]); await duty(U.d1, false);
    expect((await doctors()).find(x => x.user_id === U.d1)).toMatchObject({ on_duty: false, switch_on: false });
  });
});

describe('patients waiting for a doctor who goes off duty', () => {
  it('return to the shared pool, with the time recorded and an audit entry, when the doctor switches off', async () => {
    await reset(); const waiting = await patient('red'); const seeing = await patient('green');
    await handOff(U.nurse, waiting, U.d1); await handOff(U.nurse, seeing, U.d1); await callIn(U.d1, seeing);
    await duty(U.d1, false);
    expect(await q(waiting)).toMatchObject({ assigned_doctor: null, handed_off_at: null, s: 'waiting' }); expect((await q(waiting)).released_at).not.toBeNull();
    expect(await q(seeing)).toMatchObject({ assigned_doctor: U.d1, s: 'in_review' });
    const a = (await rows(`select details, actor_user_id from public.audit_events where entity_type = 'queue_item' and details ->> 'op' = 'release_off_duty' order by id desc limit 1`))[0];
    expect(a.details).toMatchObject({ op: 'release_off_duty', urgency: 'red', fromDoctor: U.d1 }); expect(a.actor_user_id).toBeNull(); expect(JSON.stringify(a)).not.toContain('Test Patient');
  });
  it('can then be handed to another doctor, or called in by any doctor', async () => {
    await reset(); const e = await patient(); await handOff(U.nurse, e, U.d1); await duty(U.d1, false);
    await handOff(U.nurse, e, U.d2); expect((await q(e)).assigned_doctor).toBe(U.d2);
    const f = await patient(); await duty(U.d1, true); await handOff(U.nurse, f, U.d1); await duty(U.d1, false); expect(await callIn(U.d2, f)).toMatchObject({ status: 'in_review' });
  });
  it('return to the pool when the doctor sets hours that exclude now', async () => {
    await reset(); const e = await patient(); await handOff(U.nurse, e, U.d1); await setSchedule(U.d1, [otherDay()]);
    expect(await q(e)).toMatchObject({ assigned_doctor: null }); expect((await q(e)).released_at).not.toBeNull();
  });
  it('return to the pool when a shift has already ended, the next time anyone looks at the doctor list', async () => {
    await reset(); const e = await patient(); await setSchedule(U.d1, [aroundNow()]); await handOff(U.nurse, e, U.d1);
    await db.query(`delete from public.doctor_schedules where user_id = $1`, [U.d1]); await db.query(`insert into public.doctor_schedules (user_id, facility_id, weekday, starts, ends) values ($1, $2, $3, '00:00', '23:59')`, [U.d1, F, otherDay().weekday]);
    expect((await q(e)).assigned_doctor).toBe(U.d1); await doctors(); expect((await q(e)).assigned_doctor).toBeNull();
  });
  it('stay put while the doctor remains available', async () => {
    await reset(); const e = await patient(); await handOff(U.nurse, e, U.d1); await duty(U.d2, false); await doctors();
    expect((await q(e)).assigned_doctor).toBe(U.d1); expect((await q(e)).released_at).toBeNull();
  });
});

describe('setting and reading the hours', () => {
  it('replaces the whole week each time and reads it back in order as hours and minutes', async () => {
    await reset(); expect(await setSchedule(U.d1, [{ weekday: 3, starts: '14:00', ends: '18:00' }, { weekday: 1, starts: '09:00', ends: '13:30' }])).toBe(2);
    expect(await rows(`select * from app.get_schedule($1::uuid, $2::uuid)`, [U.d1, F])).toEqual([{ weekday: 1, starts: '09:00', ends: '13:30' }, { weekday: 3, starts: '14:00', ends: '18:00' }]);
    await setSchedule(U.d1, [{ weekday: 5, starts: '08:00', ends: '12:00' }]); expect((await rows(`select * from app.get_schedule($1::uuid, $2::uuid)`, [U.d1, F])).length).toBe(1);
    await setSchedule(U.d1, []); expect((await rows(`select * from app.get_schedule($1::uuid, $2::uuid)`, [U.d1, F])).length).toBe(0);
  });
  it('refuses an end before the start, a day that is not 0 to 6, unreadable times and too many entries, and keeps what was there', async () => {
    await reset(); await setSchedule(U.d1, [{ weekday: 2, starts: '09:00', ends: '17:00' }]);
    for (const bad of [[{ weekday: 2, starts: '17:00', ends: '09:00' }], [{ weekday: 2, starts: '09:00', ends: '09:00' }], [{ weekday: 7, starts: '09:00', ends: '10:00' }], [{ weekday: 2, starts: 'soon', ends: '10:00' }], Array.from({ length: 15 }, () => ({ weekday: 1, starts: '09:00', ends: '10:00' })), { weekday: 1 }])
      expect((await fails(setSchedule(U.d1, bad)))?.code, JSON.stringify(bad).slice(0, 40)).toBe('22023');
    expect((await rows(`select * from app.get_schedule($1::uuid, $2::uuid)`, [U.d1, F])).length).toBe(1);
  });
  it('is for doctors, about themselves, and nobody else can change or read another doctor’s hours', async () => {
    for (const u of [U.nurse, U.admin, randomUUID()]) { expect((await fails(setSchedule(u, [])))?.code, u).toBe('42501'); expect((await fails(rows(`select * from app.get_schedule($1::uuid, $2::uuid)`, [u, F])))?.code, u).toBe('42501'); }
  });
  it('the table cannot be touched by signed-in users directly', async () => {
    expect((await rows(`select has_table_privilege('authenticated', 'public.doctor_schedules', 'select') s, has_table_privilege('authenticated', 'public.doctor_schedules', 'insert') i`))[0]).toEqual({ s: false, i: false });
  });
});
