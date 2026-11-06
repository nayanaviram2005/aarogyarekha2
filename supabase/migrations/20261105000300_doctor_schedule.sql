alter table public.queue_items
  add column if not exists released_at timestamptz;

create table if not exists public.doctor_schedules (
  user_id     uuid not null references auth.users(id) on delete cascade,
  facility_id uuid not null references public.facilities(id) on delete cascade,
  weekday     smallint not null check (weekday between 0 and 6),
  starts      time not null,
  ends        time not null,
  primary key (user_id, facility_id, weekday, starts),
  check (ends > starts)
);
alter table public.doctor_schedules enable row level security;
revoke all on public.doctor_schedules from public, anon, authenticated;
grant all on public.doctor_schedules to service_role;

create or replace function app.is_effectively_on_duty(p_user uuid, p_facility uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_switch boolean; v_local timestamp := now() at time zone 'Asia/Kolkata';
begin
  select m.on_duty into v_switch from public.memberships m
   where m.user_id = p_user and m.facility_id = p_facility and m.is_active and m.role in ('doctor', 'medical_officer') limit 1;
  if v_switch is not true then return false; end if;
  if not exists (select 1 from public.doctor_schedules s where s.user_id = p_user and s.facility_id = p_facility) then return true; end if;
  return exists (select 1 from public.doctor_schedules s
                  where s.user_id = p_user and s.facility_id = p_facility
                    and s.weekday = extract(dow from v_local)::int and v_local::time >= s.starts and v_local::time < s.ends);
end $$;

create or replace function app.release_off_duty(p_facility uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in
    select q.id, q.encounter_id, q.assigned_doctor, q.urgency_code, e.patient_id
      from public.queue_items q join public.encounters e on e.id = q.encounter_id
     where e.facility_id = p_facility and e.deleted_at is null and e.status in ('submitted', 'in_review')
       and q.status = 'waiting' and q.assigned_doctor is not null
       and not app.is_effectively_on_duty(q.assigned_doctor, p_facility)
     for update of q
  loop
    update public.queue_items set assigned_doctor = null, handed_off_at = null, handed_off_by = null, released_at = now() where id = r.id;
    perform app.write_audit('update', 'queue_item', r.id, r.patient_id, p_facility, null, 'success', null, null, 'visit-flow', null,
                            jsonb_build_object('op', 'release_off_duty', 'urgency', r.urgency_code, 'fromDoctor', r.assigned_doctor));
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function app.hand_off(p_actor uuid, p_encounter uuid, p_doctor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare enc record; q record; latest record;
begin
  select * into enc from public.encounters where id = p_encounter and deleted_at is null for update;
  if not found then raise exception 'encounter not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.memberships m where m.user_id = p_actor and m.facility_id = enc.facility_id and m.is_active
                   and m.role in ('nurse', 'doctor', 'medical_officer')) then
    raise exception 'only a nurse or doctor at this facility can hand a patient to a doctor' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships m where m.user_id = p_doctor and m.facility_id = enc.facility_id and m.is_active
                   and m.role in ('doctor', 'medical_officer')) then
    raise exception 'choose a doctor at this facility' using errcode = '22023';
  end if;
  if not app.is_effectively_on_duty(p_doctor, enc.facility_id) then
    raise exception 'that doctor is off duty' using errcode = '22023', hint = 'off_duty';
  end if;
  if enc.status not in ('submitted', 'in_review') then
    raise exception 'encounter is % and is no longer in the queue', enc.status using errcode = '55000';
  end if;
  select * into q from public.queue_items where encounter_id = p_encounter for update;
  if not found then raise exception 'the encounter is not in the queue yet: assess it first' using errcode = '55000'; end if;
  if q.status not in ('waiting', 'in_review') then raise exception 'the patient is no longer in the queue' using errcode = '55000'; end if;
  select * into latest from public.triage_assessments where encounter_id = p_encounter order by version desc limit 1;
  if not found or not exists (select 1 from public.review_actions r where r.assessment_id = latest.id and r.action in ('approve', 'override_urgency')) then
    raise exception 'the priority must be signed off before the patient is handed to a doctor' using errcode = '55000', hint = 'review_first';
  end if;
  if q.status = 'in_review' and q.assigned_to is not null and q.assigned_to <> p_doctor then
    raise exception 'this patient is already being seen by another doctor' using errcode = '55000', hint = 'taken';
  end if;

  update public.queue_items set assigned_doctor = p_doctor, handed_off_at = now(), handed_off_by = p_actor where id = q.id;
  perform app.write_audit('update', 'queue_item', q.id, enc.patient_id, enc.facility_id, p_actor, 'success', null, null, 'visit-flow', null,
                          jsonb_build_object('op', 'hand_off', 'urgency', q.urgency_code, 'toDoctor', p_doctor, 'reassigned', q.assigned_doctor is not null));
  return jsonb_build_object('encounterId', p_encounter, 'doctorId', p_doctor, 'facilityId', enc.facility_id, 'patientId', enc.patient_id);
end $$;


drop function if exists app.facility_doctors(uuid, uuid);
create function app.facility_doctors(p_actor uuid, p_facility uuid)
returns table (user_id uuid, display_name text, role text, on_duty boolean, switch_on boolean, in_hours boolean, open_total int, open_red int, open_orange int, open_yellow int, open_green int)
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.memberships m where m.user_id = p_actor and m.facility_id = p_facility and m.is_active
                   and m.role in ('health_worker', 'nurse', 'doctor', 'medical_officer', 'facility_admin')) then
    raise exception 'not a member of this facility' using errcode = '42501';
  end if;
  perform app.release_off_duty(p_facility);
  return query
    select m.user_id, p.display_name, m.role::text, app.is_effectively_on_duty(m.user_id, p_facility), m.on_duty,
           case when exists (select 1 from public.doctor_schedules s where s.user_id = m.user_id and s.facility_id = p_facility)
                then (m.on_duty is not true or app.is_effectively_on_duty(m.user_id, p_facility)) else null end,
           count(q.id)::int,
           (count(q.id) filter (where q.urgency_code = 'red'))::int,
           (count(q.id) filter (where q.urgency_code = 'orange'))::int,
           (count(q.id) filter (where q.urgency_code = 'yellow'))::int,
           (count(q.id) filter (where q.urgency_code = 'green'))::int
      from public.memberships m
      left join public.profiles p on p.user_id = m.user_id
      left join public.queue_items q on q.assigned_doctor = m.user_id and q.status in ('waiting', 'in_review')
           and exists (select 1 from public.encounters e where e.id = q.encounter_id and e.facility_id = p_facility and e.deleted_at is null and e.status in ('submitted', 'in_review'))
     where m.facility_id = p_facility and m.is_active and m.role in ('doctor', 'medical_officer')
     group by m.user_id, p.display_name, m.role, m.on_duty
     order by app.is_effectively_on_duty(m.user_id, p_facility) desc, count(q.id), p.display_name;
end $$;

create or replace function app.set_on_duty(p_actor uuid, p_facility uuid, p_on boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.memberships set on_duty = p_on
   where user_id = p_actor and facility_id = p_facility and is_active and role in ('doctor', 'medical_officer');
  get diagnostics n = row_count;
  if n = 0 then raise exception 'only a doctor can change their own duty status' using errcode = '42501'; end if;
  perform app.release_off_duty(p_facility);
  return p_on;
end $$;

create or replace function app.get_schedule(p_actor uuid, p_facility uuid)
returns table (weekday int, starts text, ends text) language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.memberships m where m.user_id = p_actor and m.facility_id = p_facility and m.is_active and m.role in ('doctor', 'medical_officer')) then
    raise exception 'only a doctor has working hours' using errcode = '42501';
  end if;
  return query select s.weekday::int, to_char(s.starts, 'HH24:MI'), to_char(s.ends, 'HH24:MI') from public.doctor_schedules s
                where s.user_id = p_actor and s.facility_id = p_facility order by s.weekday, s.starts;
end $$;

create or replace function app.set_schedule(p_actor uuid, p_facility uuid, p_days jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare d jsonb; n int := 0; w int; s time; e time;
begin
  if not exists (select 1 from public.memberships m where m.user_id = p_actor and m.facility_id = p_facility and m.is_active and m.role in ('doctor', 'medical_officer')) then
    raise exception 'only a doctor has working hours' using errcode = '42501';
  end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) > 14 then
    raise exception 'working hours must be a short list of days' using errcode = '22023';
  end if;
  delete from public.doctor_schedules where user_id = p_actor and facility_id = p_facility;
  for d in select * from jsonb_array_elements(p_days) loop
    begin
      w := (d ->> 'weekday')::int; s := (d ->> 'starts')::time; e := (d ->> 'ends')::time;
    exception when others then raise exception 'a day has a time that cannot be read' using errcode = '22023';
    end;
    if w not between 0 and 6 or e <= s then raise exception 'each day needs a start before its end, within one day' using errcode = '22023'; end if;
    insert into public.doctor_schedules (user_id, facility_id, weekday, starts, ends) values (p_actor, p_facility, w, s, e) on conflict do nothing;
    n := n + 1;
  end loop;
  perform app.release_off_duty(p_facility);
  return n;
end $$;

revoke all on function app.is_effectively_on_duty(uuid, uuid) from public, anon, authenticated;
grant execute on function app.is_effectively_on_duty(uuid, uuid) to service_role;
revoke all on function app.release_off_duty(uuid) from public, anon, authenticated;
grant execute on function app.release_off_duty(uuid) to service_role;
revoke all on function app.hand_off(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function app.hand_off(uuid, uuid, uuid) to service_role;
revoke all on function app.facility_doctors(uuid, uuid) from public, anon, authenticated;
grant execute on function app.facility_doctors(uuid, uuid) to service_role;
revoke all on function app.set_on_duty(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function app.set_on_duty(uuid, uuid, boolean) to service_role;
revoke all on function app.get_schedule(uuid, uuid) from public, anon, authenticated;
grant execute on function app.get_schedule(uuid, uuid) to service_role;
revoke all on function app.set_schedule(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function app.set_schedule(uuid, uuid, jsonb) to service_role;
