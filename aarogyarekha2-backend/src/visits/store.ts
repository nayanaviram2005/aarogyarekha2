import { VisitError, type DoctorLoad, type DoneRow, type ScheduleDay, type VisitFlow, type VisitOutcome } from '../deps.js';

interface Queryable { query(sql: string, params?: unknown[]): Promise<{ rows: any[] }> }

const map = (e: unknown): never => {
  const x = e as { code?: string; message?: string; hint?: string };
  if (x.code === '42883' || x.code === '42703') throw new VisitError('not_set_up', 'migration 0018 is not applied');
  if (x.code === '42501') throw new VisitError('forbidden', x.message ?? 'not allowed');
  if (x.code === 'P0002') throw new VisitError('not_found', x.message ?? 'not found');
  if (x.code === '55000') throw new VisitError(x.hint === 'review_first' ? 'review_first' : x.hint === 'taken' ? 'taken' : x.hint === 'handed_elsewhere' ? 'handed_elsewhere' : 'state', x.message ?? 'wrong state');
  if (x.code === '22023') throw new VisitError(x.hint === 'off_duty' ? 'off_duty' : 'invalid', x.message ?? 'invalid');
  throw e;
};

export function makeVisitFlow(db: Queryable): VisitFlow {
  return {
    async handOff(a) {
      try { const r = await db.query(`select app.hand_off($1::uuid, $2::uuid, $3::uuid) r`, [a.actor, a.encounterId, a.doctorId]); return { doctorId: r.rows[0].r.doctorId as string }; }
      catch (e) { return map(e); }
    },
    async doctors(actor, facilityId) {
      try {
        const r = await db.query(`select * from app.facility_doctors($1::uuid, $2::uuid)`, [actor, facilityId]);
        return r.rows.map((x): DoctorLoad => ({ userId: x.user_id, name: x.display_name ?? null, role: x.role, onDuty: x.on_duty === true, switchOn: x.switch_on === true, inHours: x.in_hours === null || x.in_hours === undefined ? null : x.in_hours === true, open: { total: x.open_total, red: x.open_red, orange: x.open_orange, yellow: x.open_yellow, green: x.open_green } }));
      } catch (e) { return map(e); }
    },
    async getSchedule(actor, facilityId) {
      try { const r = await db.query(`select * from app.get_schedule($1::uuid, $2::uuid)`, [actor, facilityId]); return r.rows.map((x): ScheduleDay => ({ weekday: Number(x.weekday), starts: x.starts, ends: x.ends })); }
      catch (e) { return map(e); }
    },
    async setSchedule(a) {
      try { const r = await db.query(`select app.set_schedule($1::uuid, $2::uuid, $3::jsonb) r`, [a.actor, a.facilityId, JSON.stringify(a.days)]); return Number(r.rows[0].r); }
      catch (e) { return map(e); }
    },
    async setOnDuty(a) {
      try { const r = await db.query(`select app.set_on_duty($1::uuid, $2::uuid, $3::boolean) r`, [a.actor, a.facilityId, a.onDuty]); return r.rows[0].r === true; }
      catch (e) { return map(e); }
    },
    async callIn(a) {
      try { const r = await db.query(`select app.call_in($1::uuid, $2::uuid) r`, [a.actor, a.encounterId]); return { status: r.rows[0].r.status as string }; }
      catch (e) { return map(e); }
    },
    async complete(a) {
      try { const r = await db.query(`select app.complete_visit($1::uuid, $2::uuid, $3) r`, [a.actor, a.encounterId, a.outcome]); return { outcome: r.rows[0].r.outcome as VisitOutcome, queueStatus: r.rows[0].r.queueStatus as string }; }
      catch (e) { return map(e); }
    },
    async done(facilityIds, hours): Promise<DoneRow[]> {
      if (facilityIds.length === 0) return [];
      let r;
      try { r = await db.query(
        `select e.id, e.facility_id, e.status::text status, e.outcome, coalesce(e.closed_at, e.updated_at) finished_at, e.closed_by,
                p.public_ref, p.full_name, p.sex::text sex, q.urgency_code, q.entered_at, q.called_at, cp.display_name closed_by_name
           from public.encounters e
           join public.patients p on p.id = e.patient_id
           left join public.queue_items q on q.encounter_id = e.id
           left join public.profiles cp on cp.user_id = e.closed_by
          where e.facility_id = any($1::uuid[]) and e.deleted_at is null and e.status in ('closed', 'referred')
            and coalesce(e.closed_at, e.updated_at) >= now() - ($2::int * interval '1 hour')
          order by coalesce(e.closed_at, e.updated_at) desc limit 200`, [facilityIds, hours]); } catch (e) { return map(e); }
      return r.rows.map(x => ({
        encounterId: x.id, facilityId: x.facility_id, patientRef: x.public_ref, patientName: x.full_name, sex: x.sex,
        urgencyCode: x.urgency_code ?? null, outcome: (x.outcome ?? (x.status === 'referred' ? 'referred' : null)) as VisitOutcome | null,
        finishedAt: new Date(x.finished_at).toISOString(), by: x.closed_by_name ?? null,
        waitedMinutes: x.entered_at && x.called_at ? Math.max(0, Math.round((Date.parse(x.called_at) - Date.parse(x.entered_at)) / 60000)) : null,
      }));
    },
  };
}
