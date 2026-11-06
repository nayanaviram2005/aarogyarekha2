create table if not exists public.sms_optouts (
  phone_hash   bytea primary key,
  opted_out_at timestamptz not null default now()
);

alter table public.sms_optouts enable row level security;
revoke all on public.sms_optouts from public, anon, authenticated;

create or replace function app.sms_phone_hash(p_phone text)
returns bytea language sql immutable set search_path = '' as $$
  select case
    when length(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')) < 10 then null
    else sha256(convert_to(right(regexp_replace(p_phone, '[^0-9]', '', 'g'), 10), 'UTF8'))
  end
$$;

create or replace function app.revoke_sms_consents(p_phone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'); v_n int;
begin
  if length(v_digits) < 10 then raise exception 'not a phone number' using errcode = '22023'; end if;
  insert into public.sms_optouts (phone_hash) values (app.sms_phone_hash(v_digits)) on conflict (phone_hash) do nothing;
  with p as (
    select id from public.patients
     where deleted_at is null and phone is not null
       and right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = right(v_digits, 10)
  ), c as (
    update public.consents set revoked_at = now()
     where revoked_at is null and purpose::text in ('status_messages', 'reminders') and patient_id in (select id from p)
    returning id
  )
  select count(*) into v_n from c;
  perform app.write_audit('update', 'consent', null, null, null, null, 'success', null, null, 'sms-opt-out', null, jsonb_build_object('op', 'sms_stop', 'revoked', v_n));
  return jsonb_build_object('revoked', v_n);
end $$;

revoke all on function app.revoke_sms_consents(text) from public, anon, authenticated;
grant execute on function app.revoke_sms_consents(text) to service_role;
