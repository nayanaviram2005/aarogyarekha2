alter table public.queue_items
  add column if not exists assigned_doctor uuid references auth.users(id) on delete set null,
  add column if not exists handed_off_at timestamptz,
  add column if not exists handed_off_by uuid references auth.users(id) on delete set null;
create index if not exists queue_items_doctor_idx on public.queue_items (assigned_doctor) where assigned_doctor is not null;

alter table public.memberships add column if not exists on_duty boolean not null default true;

create or replace function app.record_review(
  p_reviewer          uuid,
  p_encounter         uuid,
  p_assessment        uuid,
  p_action            public.review_action_type,
  p_to_urgency        text    default null,
  p_reason            text    default null,
  p_confirm_downgrade boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  enc          record;
  latest       record;
  q            record;
  v_from       text;
  v_rank_to    smallint;
  v_rank_from  smallint;
  v_rank_rules smallint;
  v_downgrade  boolean := false;
  v_below      boolean := false;
  v_id         uuid;
begin
  if p_action not in ('approve', 'override_urgency') then
    raise exception 'unsupported review action' using errcode = '22023';
  end if;

  select * into enc from public.encounters where id = p_encounter and deleted_at is null for update;
  if not found then raise exception 'encounter not found' using errcode = 'P0002'; end if;

  if not exists (select 1 from public.memberships m
                 where m.user_id = p_reviewer and m.facility_id = enc.facility_id and m.is_active
                   and m.role in ('nurse', 'doctor', 'medical_officer')) then
    raise exception 'only a nurse, doctor or medical officer at this facility can review' using errcode = '42501';
  end if;
  if p_action = 'approve'
     and not exists (select 1 from public.memberships m where m.user_id = p_reviewer and m.facility_id = enc.facility_id and m.is_active and m.role = 'nurse')
     and exists (select 1 from public.memberships n where n.facility_id = enc.facility_id and n.is_active and n.role = 'nurse') then
    raise exception 'the first sign-off is done by a nurse; a doctor can change the priority' using errcode = '42501';
  end if;

  if enc.status not in ('submitted', 'in_review') then
    raise exception 'encounter is % and can no longer be reviewed', enc.status using errcode = '55000';
  end if;

  select * into latest from public.triage_assessments where encounter_id = p_encounter order by version desc limit 1;
  if not found then raise exception 'there is no assessment to review yet' using errcode = '55000'; end if;
  if latest.id <> p_assessment then
    raise exception 'the assessment changed while you were reviewing' using errcode = '40001';
  end if;

  select * into q from public.queue_items where encounter_id = p_encounter for update;
  if not found then raise exception 'the encounter is not in the queue' using errcode = '55000'; end if;
  v_from := q.urgency_code;

  if p_action = 'approve' then
    if exists (select 1 from public.review_actions r
               where r.assessment_id = latest.id and r.action in ('approve', 'override_urgency')) then
      raise exception 'this assessment has already been reviewed' using errcode = '23505';
    end if;
    insert into public.review_actions (encounter_id, assessment_id, reviewer_id, action, from_urgency_code, to_urgency_code, reason)
    values (p_encounter, latest.id, p_reviewer, 'approve', v_from, v_from, nullif(btrim(p_reason), ''))
    returning id into v_id;
  else
    select rank into v_rank_to from public.urgency_levels where code = p_to_urgency;
    if v_rank_to is null then raise exception 'unknown urgency level' using errcode = '22023'; end if;
    if p_to_urgency = v_from then raise exception 'the case is already at that priority' using errcode = '22023'; end if;
    if p_reason is null or length(btrim(p_reason)) < 10 then
      raise exception 'an override needs a reason of at least 10 characters' using errcode = '22023';
    end if;
    select rank into v_rank_from  from public.urgency_levels where code = v_from;
    select rank into v_rank_rules from public.urgency_levels where code = latest.urgency_code;
    v_downgrade := v_rank_to > v_rank_rules;
    if v_downgrade and not coalesce(p_confirm_downgrade, false) then
      raise exception 'making the case less urgent than the rules set needs confirmation' using errcode = '22023', hint = 'confirm_downgrade';
    end if;
    v_below := v_downgrade and (latest.note -> 'winning' ->> 'layer') in ('floor', 'pregnancy_bp');
    insert into public.review_actions (encounter_id, assessment_id, reviewer_id, action, from_urgency_code, to_urgency_code, reason)
    values (p_encounter, latest.id, p_reviewer, 'override_urgency', v_from, p_to_urgency, btrim(p_reason))
    returning id into v_id;
    update public.queue_items set urgency_code = p_to_urgency where encounter_id = p_encounter;
  end if;

  update public.encounters set status = 'in_review' where id = p_encounter and status = 'submitted';
  update public.queue_items set status = 'in_review' where encounter_id = p_encounter and status = 'waiting';

  return jsonb_build_object(
    'reviewId', v_id, 'action', p_action, 'fromUrgency', v_from,
    'effectiveUrgency', case when p_action = 'approve' then v_from else p_to_urgency end,
    'rulesUrgency', latest.urgency_code, 'downgrade', v_downgrade, 'belowRuleFloor', v_below,
    'facilityId', enc.facility_id, 'patientId', enc.patient_id);
end $$;

revoke all on function app.record_review(uuid, uuid, uuid, public.review_action_type, text, text, boolean) from public, anon, authenticated;
grant execute on function app.record_review(uuid, uuid, uuid, public.review_action_type, text, text, boolean) to service_role;

create or replace function app.send_referral(
  p_user uuid, p_referral uuid, p_assessment uuid, p_bundle jsonb, p_sha256 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r      record;
  enc    record;
  latest record;
  v_sent timestamptz;
begin
  select * into r from public.referrals where id = p_referral for update;
  if not found then raise exception 'referral not found' using errcode = 'P0002'; end if;

  if not exists (select 1 from public.memberships m
                 where m.user_id = p_user and m.facility_id = r.from_facility_id and m.is_active
                   and (m.role in ('doctor', 'medical_officer')
                        or (m.role = 'nurse' and not exists (select 1 from public.memberships d where d.facility_id = r.from_facility_id and d.is_active and d.role in ('doctor', 'medical_officer'))))) then
    raise exception 'only a doctor at the referring facility can send a referral' using errcode = '42501';
  end if;

  if r.status <> 'draft' then raise exception 'referral is % and can no longer be sent', r.status using errcode = '55000'; end if;
  if r.to_facility_id is null then raise exception 'choose the receiving facility first' using errcode = '22023'; end if;
  if r.reason_text is null or length(btrim(r.reason_text)) < 10 then raise exception 'the referral needs a written reason' using errcode = '22023'; end if;
  if p_bundle is null or jsonb_typeof(p_bundle) <> 'object' or p_bundle ->> 'resourceType' <> 'Bundle' then
    raise exception 'the referral document is missing' using errcode = '22023';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'bad checksum' using errcode = '22023'; end if;

  select * into enc from public.encounters where id = r.encounter_id and deleted_at is null for update;
  if not found then raise exception 'encounter not found' using errcode = 'P0002'; end if;
  if enc.status not in ('submitted', 'in_review') then
    raise exception 'encounter is % and can no longer be referred', enc.status using errcode = '55000';
  end if;

  select * into latest from public.triage_assessments where encounter_id = r.encounter_id order by version desc limit 1;
  if not found then raise exception 'there is no assessment to refer' using errcode = '55000', hint = 'needs_review'; end if;
  if latest.id <> p_assessment then raise exception 'the assessment changed while the referral was being prepared' using errcode = '40001'; end if;
  if not exists (select 1 from public.review_actions a where a.assessment_id = latest.id and a.action in ('approve', 'override_urgency')) then
    raise exception 'a reviewer must sign off the triage priority before it is referred' using errcode = '55000', hint = 'needs_review';
  end if;

  if not exists (select 1 from public.consents c
                 where c.patient_id = r.patient_id and c.purpose = 'referral_sharing' and c.revoked_at is null
                   and c.granted_at <= now() and (c.expires_at is null or c.expires_at > now())) then
    raise exception 'the patient has not consented to sharing this referral' using errcode = '42501', hint = 'referral_consent';
  end if;

  perform set_config('request.jwt.claim.sub', p_user::text, true);

  update public.referrals
     set status = 'requested', bundle = p_bundle, bundle_sha256 = decode(p_sha256, 'hex')
   where id = p_referral
  returning sent_at into v_sent;

  update public.encounters set status = 'referred' where id = r.encounter_id;
  update public.queue_items set status = 'referred' where encounter_id = r.encounter_id;

  return jsonb_build_object('referralId', p_referral, 'status', 'requested', 'sentAt', v_sent, 'sha256', p_sha256,
                            'facilityId', r.from_facility_id, 'toFacilityId', r.to_facility_id, 'patientId', r.patient_id, 'encounterId', r.encounter_id);
end $$;

revoke all on function app.send_referral(uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function app.send_referral(uuid, uuid, uuid, jsonb, text) to service_role;

create or replace function app.call_in(p_actor uuid, p_encounter uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare enc record; q record;
begin
  select * into enc from public.encounters where id = p_encounter and deleted_at is null for update;
  if not found then raise exception 'encounter not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.memberships m where m.user_id = p_actor and m.facility_id = enc.facility_id and m.is_active
                   and (m.role in ('doctor', 'medical_officer')
                        or (m.role in ('health_worker', 'nurse') and not exists (select 1 from public.memberships d where d.facility_id = enc.facility_id and d.is_active and d.role in ('doctor', 'medical_officer'))))) then
    raise exception 'only a doctor at this facility can call a patient in' using errcode = '42501';
  end if;
  if enc.status not in ('submitted', 'in_review') then
    raise exception 'encounter is % and is no longer in the queue', enc.status using errcode = '55000';
  end if;
  select * into q from public.queue_items where encounter_id = p_encounter for update;
  if not found then raise exception 'the encounter is not in the queue yet: assess it first' using errcode = '55000'; end if;
  if q.status not in ('waiting', 'in_review') then raise exception 'the patient is no longer in the queue' using errcode = '55000'; end if;
  if q.status = 'in_review' and q.assigned_to is not null and q.assigned_to <> p_actor then
    raise exception 'this patient is already being seen by someone else' using errcode = '55000', hint = 'taken';
  end if;

  if q.assigned_doctor is not null and q.assigned_doctor <> p_actor then
    raise exception 'this patient was handed to another doctor' using errcode = '55000', hint = 'handed_elsewhere';
  end if;
  update public.queue_items set status = 'in_review', assigned_to = p_actor, called_at = coalesce(called_at, now()) where id = q.id;
  update public.encounters set status = 'in_review' where id = p_encounter and status = 'submitted';
  perform app.write_audit('update', 'queue_item', q.id, enc.patient_id, enc.facility_id, p_actor, 'success', null, null, 'visit-flow', null,
                          jsonb_build_object('op', 'call_in', 'urgency', q.urgency_code, 'waitedSeconds', floor(extract(epoch from (now() - q.entered_at)))));
  return jsonb_build_object('encounterId', p_encounter, 'status', 'in_review', 'facilityId', enc.facility_id, 'patientId', enc.patient_id);
end $$;

create or replace function app.complete_visit(p_actor uuid, p_encounter uuid, p_outcome text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare enc record; q record; latest record; v_queue text; v_reviewer boolean;
begin
  if p_outcome not in ('treated_here', 'sent_home', 'did_not_wait') then
    raise exception 'unknown outcome (a referral is completed by sending it)' using errcode = '22023';
  end if;
  select * into enc from public.encounters where id = p_encounter and deleted_at is null for update;
  if not found then raise exception 'encounter not found' using errcode = 'P0002'; end if;

  v_reviewer := exists (select 1 from public.memberships m where m.user_id = p_actor and m.facility_id = enc.facility_id and m.is_active
                          and (m.role in ('doctor', 'medical_officer')
                               or (m.role = 'nurse' and not exists (select 1 from public.memberships d where d.facility_id = enc.facility_id and d.is_active and d.role in ('doctor', 'medical_officer')))));
  if p_outcome = 'did_not_wait' then
    if not (v_reviewer or exists (select 1 from public.memberships m where m.user_id = p_actor and m.facility_id = enc.facility_id and m.is_active and m.role in ('health_worker', 'nurse'))) then
      raise exception 'only clinical staff at this facility can do this' using errcode = '42501';
    end if;
  elsif not v_reviewer then
    raise exception 'only a doctor at this facility can complete a visit' using errcode = '42501';
  end if;

  if enc.status not in ('submitted', 'in_review') then
    raise exception 'encounter is % and cannot be completed', enc.status using errcode = '55000';
  end if;
  select * into q from public.queue_items where encounter_id = p_encounter for update;
  if not found then raise exception 'the encounter is not in the queue' using errcode = '55000'; end if;
  if p_outcome <> 'did_not_wait' and q.assigned_doctor is not null and q.assigned_doctor <> p_actor then
    raise exception 'this patient was handed to another doctor' using errcode = '55000', hint = 'handed_elsewhere';
  end if;

  if p_outcome <> 'did_not_wait' then
    select * into latest from public.triage_assessments where encounter_id = p_encounter order by version desc limit 1;
    if not found or not exists (select 1 from public.review_actions r where r.assessment_id = latest.id and r.action in ('approve', 'override_urgency')) then
      raise exception 'a nurse or doctor must review the priority before the visit is completed' using errcode = '55000', hint = 'review_first';
    end if;
  end if;

  v_queue := case p_outcome when 'treated_here' then 'seen' when 'sent_home' then 'closed' else 'no_show' end;
  update public.queue_items set status = v_queue::public.queue_status, completed_at = now(), assigned_to = coalesce(assigned_to, p_actor) where id = q.id;
  update public.encounters set status = 'closed', closed_at = now(), outcome = p_outcome, closed_by = p_actor where id = p_encounter;
  perform app.write_audit('update', 'queue_item', q.id, enc.patient_id, enc.facility_id, p_actor, 'success', null, null, 'visit-flow', null,
                          jsonb_build_object('op', 'complete_visit', 'outcome', p_outcome, 'urgency', q.urgency_code, 'totalSeconds', floor(extract(epoch from (now() - q.entered_at)))));
  return jsonb_build_object('encounterId', p_encounter, 'outcome', p_outcome, 'queueStatus', v_queue, 'facilityId', enc.facility_id, 'patientId', enc.patient_id);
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
  if exists (select 1 from public.memberships m where m.user_id = p_doctor and m.facility_id = enc.facility_id and m.is_active
               and m.role in ('doctor', 'medical_officer') and m.on_duty)
     is not true then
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

create or replace function app.facility_doctors(p_actor uuid, p_facility uuid)
returns table (user_id uuid, display_name text, role text, on_duty boolean, open_total int, open_red int, open_orange int, open_yellow int, open_green int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.memberships m where m.user_id = p_actor and m.facility_id = p_facility and m.is_active
                   and m.role in ('health_worker', 'nurse', 'doctor', 'medical_officer', 'facility_admin')) then
    raise exception 'not a member of this facility' using errcode = '42501';
  end if;
  return query
    select m.user_id, p.display_name, m.role::text, m.on_duty,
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
     order by m.on_duty desc, count(q.id), p.display_name;
end $$;

create or replace function app.set_on_duty(p_actor uuid, p_facility uuid, p_on boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.memberships set on_duty = p_on
   where user_id = p_actor and facility_id = p_facility and is_active and role in ('doctor', 'medical_officer');
  get diagnostics n = row_count;
  if n = 0 then raise exception 'only a doctor can change their own duty status' using errcode = '42501'; end if;
  return p_on;
end $$;

revoke all on function app.hand_off(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function app.hand_off(uuid, uuid, uuid) to service_role;
revoke all on function app.facility_doctors(uuid, uuid) from public, anon, authenticated;
grant execute on function app.facility_doctors(uuid, uuid) to service_role;
revoke all on function app.set_on_duty(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function app.set_on_duty(uuid, uuid, boolean) to service_role;
