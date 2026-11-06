import type { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeDb } from './helpers/pg.js';

let db: PGlite;
const F1 = randomUUID(), F2 = randomUUID(), F3 = randomUUID(), P = randomUUID(), RS = randomUUID();
const U = { nurse: randomUUID(), hw: randomUUID(), d1: randomUUID(), d2: randomUUID(), mo: randomUUID(), other: randomUUID(), admin: randomUUID(), outsider: randomUUID(), nurse3: randomUUID(), doc3only: randomUUID() };
const rows = async (sql: string, p: unknown[] = []) => (await db.query(sql, p as any[])).rows as any[];
const handOff = (u: string, e: string, d: string) => rows(`select app.hand_off($1::uuid, $2::uuid, $3::uuid) r`, [u, e, d]).then(r => r[0].r);
const callIn = (u: string, e: string) => rows(`select app.call_in($1::uuid, $2::uuid) r`, [u, e]).then(r => r[0].r);
const complete = (u: string, e: string, o: string) => rows(`select app.complete_visit($1::uuid, $2::uuid, $3) r`, [u, e, o]).then(r => r[0].r);
const record = (u: string, e: string, a: string, action: 'approve' | 'override_urgency', to: string | null = null, reason: string | null = null) =>
  rows(`select app.record_review($1::uuid, $2::uuid, $3::uuid, $4::public.review_action_type, $5, $6, false) r`, [u, e, a, action, to, reason]).then(r => r[0].r);
const fails = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { const x = e as { code?: string; message: string; hint?: string }; return { code: x.code, message: x.message, hint: x.hint }; } };

async function make(facility = F1, urgency = 'orange', signed: string | false = U.nurse, queueStatus = 'waiting') {
  const e = randomUUID(), a = randomUUID();
  await db.query(`insert into public.encounters (id, patient_id, facility_id, status) values ($1, $2, $3, 'submitted')`, [e, P, facility]);
  await db.query(`insert into public.triage_assessments (id, encounter_id, version, rule_set_id, basis, urgency_code, note, input_fingerprint, engine_version) values ($1, $2, 1, $3, 'rules_engine', $4, '{}'::jsonb, 'fp', 'test')`, [a, e, RS, urgency]);
  await db.query(`insert into public.queue_items (encounter_id, facility_id, urgency_code, status, entered_at) values ($1, $2, $3, $4::public.queue_status, now() - interval '20 minutes')`, [e, facility, urgency, queueStatus]);
  if (signed) await db.query(`insert into public.review_actions (encounter_id, assessment_id, reviewer_id, action, from_urgency_code, to_urgency_code) values ($1, $2, $3, 'approve', $4, $4)`, [e, a, signed, urgency]);
  return { e, a };
}
const queueRow = async (e: string) => (await rows(`select status::text s, assigned_to, assigned_doctor, handed_off_by, handed_off_at from public.queue_items where encounter_id = $1`, [e]))[0];

beforeAll(async () => {
  db = await makeDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@t.test`]);
  await db.query(`insert into public.facilities (id, name, type) values ($1, 'PHC', 'phc'), ($2, 'DH', 'district_hospital'), ($3, 'Sub centre', 'phc')`, [F1, F2, F3]);
  await db.query(`insert into public.patients (id, registered_facility_id, full_name) values ($1, $2, 'Test Patient')`, [P, F1]);
  await db.query(`insert into public.memberships (user_id, facility_id, role) values ($1,$10,'nurse'), ($2,$10,'health_worker'), ($3,$10,'doctor'), ($4,$10,'doctor'), ($5,$10,'medical_officer'), ($6,$11,'doctor'), ($7,$10,'facility_admin'), ($8,$12,'nurse'), ($9,$12,'health_worker')`,
    [U.nurse, U.hw, U.d1, U.d2, U.mo, U.other, U.admin, U.nurse3, U.doc3only, F1, F2, F3]);
  await db.query(`insert into public.profiles (user_id, display_name) values ($1, 'Dr Rao'), ($2, 'Dr Sen'), ($3, 'Dr Mishra')`, [U.d1, U.d2, U.mo]);
  await db.query(`insert into public.triage_rule_sets (id, name, version, status, source_citation, definition, approved_at) values ($1, 't', '1', 'approved', 'TEST FIXTURE', '{}'::jsonb, now())`, [RS]);
});

describe('handing a patient to a doctor', () => {
  it('a nurse hands a signed-off patient to a doctor on duty: assigned, who and when recorded, audited without names', async () => {
    const { e } = await make(); const r = await handOff(U.nurse, e, U.d1);
    expect(r).toMatchObject({ doctorId: U.d1, facilityId: F1 }); expect(await queueRow(e)).toMatchObject({ s: 'waiting', assigned_doctor: U.d1, handed_off_by: U.nurse }); expect((await queueRow(e)).handed_off_at).not.toBeNull();
    const a = (await rows(`select details from public.audit_events where entity_type = 'queue_item' order by id desc limit 1`))[0]; expect(a.details).toMatchObject({ op: 'hand_off', toDoctor: U.d1, reassigned: false }); expect(JSON.stringify(a)).not.toContain('Test Patient');
  });
  it('a medical officer counts as a doctor, as a target and as someone who can reassign', async () => {
    const { e } = await make(); await handOff(U.nurse, e, U.mo); expect((await queueRow(e)).assigned_doctor).toBe(U.mo);
    await handOff(U.d1, e, U.d2); expect((await queueRow(e)).assigned_doctor).toBe(U.d2);
  });
  it('the priority must be signed off first', async () => {
    const { e } = await make(F1, 'orange', false);
    expect(await fails(handOff(U.nurse, e, U.d1))).toMatchObject({ code: '55000', hint: 'review_first' }); expect((await queueRow(e)).assigned_doctor).toBeNull();
  });
  it('only a doctor at the same facility can be chosen, never a nurse, a health worker or a doctor elsewhere', async () => {
    const { e } = await make();
    for (const d of [U.nurse, U.hw, U.other, U.admin, randomUUID()]) expect((await fails(handOff(U.nurse, e, d)))?.code, d).toBe('22023');
    expect((await queueRow(e)).assigned_doctor).toBeNull();
  });
  it('only a nurse or doctor of the facility can hand over: not a health worker, an administrator, or a stranger', async () => {
    const { e } = await make();
    for (const u of [U.hw, U.admin, U.other, U.outsider]) expect((await fails(handOff(u, e, U.d1)))?.code, u).toBe('42501');
  });
  it('an off-duty doctor cannot be chosen, and can be again once back', async () => {
    const { e } = await make(); await rows(`select app.set_on_duty($1::uuid, $2::uuid, false)`, [U.d2, F1]);
    expect(await fails(handOff(U.nurse, e, U.d2))).toMatchObject({ code: '22023', hint: 'off_duty' });
    await rows(`select app.set_on_duty($1::uuid, $2::uuid, true)`, [U.d2, F1]); await handOff(U.nurse, e, U.d2); expect((await queueRow(e)).assigned_doctor).toBe(U.d2);
  });
  it('a patient already with a doctor cannot be handed to a different one, but can be moved while still waiting', async () => {
    const { e } = await make(); await handOff(U.nurse, e, U.d1); await handOff(U.nurse, e, U.d2); expect((await queueRow(e)).assigned_doctor).toBe(U.d2);
    await callIn(U.d2, e);
    expect(await fails(handOff(U.nurse, e, U.d1))).toMatchObject({ code: '55000', hint: 'taken' }); expect((await queueRow(e)).assigned_doctor).toBe(U.d2);
    await handOff(U.nurse, e, U.d2);
  });
  it('is refused once the visit is over or the patient has left the queue', async () => {
    const { e } = await make(F1, 'green', U.nurse, 'no_show'); expect((await fails(handOff(U.nurse, e, U.d1)))?.code).toBe('55000');
  });
});

describe('who can call a patient in and finish the visit', () => {
  it('only the doctor the patient was handed to; another doctor is told it is not theirs; unassigned patients can be taken by any doctor', async () => {
    const { e } = await make(); await handOff(U.nurse, e, U.d1);
    expect(await fails(callIn(U.d2, e))).toMatchObject({ code: '55000', hint: 'handed_elsewhere' }); expect((await queueRow(e)).s).toBe('waiting');
    expect(await callIn(U.d1, e)).toMatchObject({ status: 'in_review' }); expect(await queueRow(e)).toMatchObject({ s: 'in_review', assigned_to: U.d1 });
    const free = await make(); expect(await callIn(U.d2, free.e)).toMatchObject({ status: 'in_review' });
  });
  it('a nurse or health worker cannot call a patient in where the facility has a doctor', async () => {
    const { e } = await make();
    for (const u of [U.nurse, U.hw, U.admin]) expect((await fails(callIn(u, e)))?.code, u).toBe('42501');
  });
  it('a doctor completes the visit; another doctor and a nurse cannot; the nurse can still record that the patient left', async () => {
    const { e } = await make(); await handOff(U.nurse, e, U.d1); await callIn(U.d1, e);
    expect((await fails(complete(U.nurse, e, 'treated_here')))?.code).toBe('42501'); expect((await fails(complete(U.hw, e, 'sent_home')))?.code).toBe('42501');
    expect(await fails(complete(U.d2, e, 'treated_here'))).toMatchObject({ code: '55000', hint: 'handed_elsewhere' });
    expect(await complete(U.d1, e, 'treated_here')).toMatchObject({ outcome: 'treated_here', queueStatus: 'seen' });
    const left = await make(); expect(await complete(U.nurse, left.e, 'did_not_wait')).toMatchObject({ outcome: 'did_not_wait' });
    const left2 = await make(); await handOff(U.nurse, left2.e, U.d1); expect(await complete(U.hw, left2.e, 'did_not_wait')).toMatchObject({ outcome: 'did_not_wait' });
  });
  it('where there is no doctor, nurses and health workers keep calling patients in and finishing visits', async () => {
    const { e } = await make(F3, 'yellow', U.nurse3); expect(await callIn(U.nurse3, e)).toMatchObject({ status: 'in_review' });
    expect(await complete(U.nurse3, e, 'sent_home')).toMatchObject({ outcome: 'sent_home' });
    const w = await make(F3, 'green', U.nurse3); expect(await callIn(U.doc3only, w.e)).toMatchObject({ status: 'in_review' });
  });
});

describe('who can sign off', () => {
  it('a nurse approves; a doctor cannot make the first sign-off where the facility has a nurse', async () => {
    const { e, a } = await make(F1, 'orange', false);
    expect((await fails(record(U.d1, e, a, 'approve')))?.code).toBe('42501'); expect((await fails(record(U.mo, e, a, 'approve')))?.code).toBe('42501');
    expect(await record(U.nurse, e, a, 'approve')).toMatchObject({ effectiveUrgency: 'orange' });
  });
  it('a doctor can change the priority with a reason, whether or not a nurse has signed off', async () => {
    const { e, a } = await make(F1, 'orange', U.nurse);
    expect(await record(U.d1, e, a, 'override_urgency', 'red', '[clinical_judgement] Looks worse on examination')).toMatchObject({ effectiveUrgency: 'red' });
  });
  it('where there is no nurse a doctor can still sign off', async () => {
    const { e, a } = await make(F2, 'green', false); expect(await record(U.other, e, a, 'approve')).toMatchObject({ effectiveUrgency: 'green' });
  });
  it('health workers, administrators and strangers still cannot review', async () => {
    const { e, a } = await make(F1, 'orange', false);
    for (const u of [U.hw, U.admin, U.outsider]) expect((await fails(record(u, e, a, 'approve')))?.code, u).toBe('42501');
  });
});

describe('the doctor list for a facility', () => {
  it('shows each doctor with their open patients by priority, least busy first, and who is on duty', async () => {
    await rows(`update public.queue_items set status = 'closed' where assigned_doctor is not null`);
    const [a, b, c] = [await make(F1, 'red'), await make(F1, 'green'), await make(F1, 'green')];
    await handOff(U.nurse, a.e, U.d1); await handOff(U.nurse, b.e, U.d2); await handOff(U.nurse, c.e, U.d2);
    const list = await rows(`select * from app.facility_doctors($1::uuid, $2::uuid)`, [U.nurse, F1]);
    const by = Object.fromEntries(list.map(r => [r.display_name ?? r.user_id, r]));
    expect(by['Dr Rao']).toMatchObject({ open_total: 1, open_red: 1, open_green: 0, on_duty: true, role: 'doctor' }); expect(by['Dr Sen']).toMatchObject({ open_total: 2, open_green: 2, open_red: 0 });
    expect(list.map(r => r.open_total)).toEqual([...list.map(r => r.open_total)].sort((x, y) => x - y));
    expect(list.map(r => r.user_id)).not.toContain(U.nurse); expect(list.map(r => r.user_id)).not.toContain(U.other);
  });
  it('counts only patients still waiting or being seen, and puts off-duty doctors last', async () => {
    await rows(`update public.queue_items set status = 'closed' where assigned_doctor is not null`);
    await rows(`select app.set_on_duty($1::uuid, $2::uuid, false)`, [U.d1, F1]);
    const list = await rows(`select * from app.facility_doctors($1::uuid, $2::uuid)`, [U.hw, F1]);
    expect(list.every(r => r.open_total === 0)).toBe(true); expect(list[list.length - 1]).toMatchObject({ user_id: U.d1, on_duty: false });
    await rows(`select app.set_on_duty($1::uuid, $2::uuid, true)`, [U.d1, F1]);
  });
  it('is for members of that facility only', async () => {
    for (const u of [U.outsider, U.other]) expect((await fails(rows(`select * from app.facility_doctors($1::uuid, $2::uuid)`, [u, F1])))?.code, u).toBe('42501');
    expect((await rows(`select * from app.facility_doctors($1::uuid, $2::uuid)`, [U.admin, F1])).length).toBeGreaterThan(0);
  });
  it('only a doctor can change their own duty status', async () => {
    for (const u of [U.nurse, U.hw, U.admin]) expect((await fails(rows(`select app.set_on_duty($1::uuid, $2::uuid, false)`, [u, F1])))?.code, u).toBe('42501');
    expect((await rows(`select on_duty from public.memberships where user_id = $1 and facility_id = $2`, [U.d1, F1]))[0].on_duty).toBe(true);
  });
});
