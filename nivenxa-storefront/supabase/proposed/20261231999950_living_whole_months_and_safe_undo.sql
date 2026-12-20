-- LIVING: WHOLE BILLING MONTHS, SAFE UNDO OF ADVANCE TRANSFERS, RECEIPT NUMBERS, WATER SETTINGS, TIME-ZONE CHECK (package 7t, 20261231999950; findings RV-04, RV-05, RV-07, RV-13 (notice), RV-15, RV-16 and RV-17 of
-- document 56, owner approval 20 December 2026). PROPOSED; NOT installed on staging or production. Installs AFTER 7s (20261231999940) and BEFORE CR-02 Part A.
--
-- RV-05. Readings belong to a calendar month, but a billing period could start and end on any day, so nobody could say which month's water it contains.
--   New periods are whole calendar months. An open period that is not may be extended ONCE, to the end of the month in which it ends: living_extend_period, with the costs reviewed, the month of its water
--   named, a reason, and the original dates and costs kept. Nothing is divided by days. Periods that exist stay exactly as they are, also when they are not whole months; the month of their water is not guessed.
-- RV-04. Undoing a transfer of an advance could leave the receiving flat with a negative advance. It is refused when that flat has less than the amount, and the transfer stays in the list, marked as undone.
--   No change can make an advance negative or more negative.
-- RV-07. The database gives each earlier-system payment its receipt number (same format NXL-YYYY-MM-flat-NNN). A number is not given twice, also after a payment is removed. Existing numbers stay, duplicates included.
-- RV-15. living_save_water_settings: the billing method and the broken-meter rules are saved one group at a time, complete or not at all. A bill is not published for a faulty meter without rules.
-- RV-16. A bill is not published when water was paid for but no quantity is recorded. A month without tankers needs no tanker rates.
-- RV-17. A time zone is checked against a table and the server itself; the slow list of all zones is read only for a name that the table does not have. The answers are the same.
-- RV-13. The notices about approving money alone name the day, the time and the zone of the apartment, not the day in UTC. Notices already sent stay as they were sent.
-- No stored period, reading, payment, receipt number, advance, transfer, setting or statement is changed by installing it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regprocedure('public.living_save_tanker_rates(uuid,date,text,jsonb)') is null then raise exception 'package 7s (bill basis and tanker rates) must be installed first'; end if;
  if to_regclass('public.living_period_extensions') is not null then raise exception 'this package is already installed'; end if;
  if public.living_database_level() <> 2 then raise exception 'the level of this database is not the expected one'; end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.living_i_records_guard()'::regprocedure) <> 'cd0b79ac79fe0967e80d00f5a0140192' then raise exception 'living_i_records_guard is not the reviewed version'; end if;
end $$;

-- replaces one piece of a function, only if that piece is there exactly p_times
create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text, p_times integer default 1) returns void language plpgsql as $$
declare f text := pg_get_functiondef(p_fn);
begin
  if length(f) - length(replace(f, p_old, '')) <> p_times * length(p_old) then raise exception '% is not the expected version (%)', p_fn, left(p_old, 60); end if;
  execute replace(f, p_old, p_new);
end $$;

-- ═══ 1. time zones (RV-17) ═══
create table public.fnd_time_zones (name text primary key);
insert into public.fnd_time_zones (name) select n.name from pg_catalog.pg_timezone_names n on conflict do nothing;
alter table public.fnd_time_zones enable row level security;
revoke all on public.fnd_time_zones from public, anon, authenticated, service_role;
-- The same answer as "is it in pg_timezone_names", which reads about 1,200 files each time. 1. the server must be able to use the name; 2. it must be a name of the list (the server also accepts abbreviations
-- and rules such as 'XYZ-5:30', which are not zones). A usable name that the table does not know (a zone newer than this package) is looked up in the list itself.
create function public.fnd_i_known_zone(p_zone text) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if p_zone is null then return false; end if;
  begin perform timestamptz '2000-01-01 00:00+00' at time zone p_zone; exception when invalid_parameter_value then return false; end;
  if exists (select 1 from public.fnd_time_zones z where z.name = p_zone) then return true; end if;
  return exists (select 1 from pg_catalog.pg_timezone_names n where n.name = p_zone);
end $$;
do $$
declare v_def text;
begin
  perform pg_temp.swap('public.fnd_i_role_timezone(uuid,date)', 'exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v)', 'public.fnd_i_known_zone(v)', 2);
  perform pg_temp.swap('public.fnd_i_zone(uuid,timestamptz)', 'not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v)', 'not public.fnd_i_known_zone(v)');
  perform pg_temp.swap('public.living_i_today(uuid)', 'exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v_tz)', 'public.fnd_i_known_zone(v_tz)');
  -- the list of roles: the table first, the long list only for a name the table does not have
  v_def := pg_get_viewdef('public.biz_v_member_roles'::regclass);
  if (select count(*) from regexp_matches(v_def, 'pg_timezone_names', 'g')) <> 1 or v_def !~ 'WHEN \(EXISTS \( SELECT 1\s+FROM pg_timezone_names n(\(name, abbrev, utc_offset, is_dst\))?\s+WHERE \(n\.name = z\.timezone\)\)\) THEN z\.timezone' then raise exception 'biz_v_member_roles is not the expected version'; end if;
  v_def := regexp_replace(v_def, '(WHEN \(EXISTS \( SELECT 1\s+FROM )pg_timezone_names n(?:\(name, abbrev, utc_offset, is_dst\))?(\s+WHERE \(n\.name = z\.timezone\)\)\) THEN z\.timezone)',
    '\1public.fnd_time_zones n\2 WHEN (EXISTS ( SELECT 1 FROM pg_catalog.pg_timezone_names n WHERE (n.name = z.timezone))) THEN z.timezone');
  execute 'create or replace view public.biz_v_member_roles with (security_barrier = true) as ' || v_def;
end $$;

-- a moment as it is written in a notice: the apartment's own day and time with the name of the zone; "UTC" only when the zone cannot be told, and then it says so (RV-13)
create function public.living_i_instant_text(p_apartment uuid, p_at timestamptz) returns text language sql stable security definer set search_path = '' as $$
  select to_char(p_at at time zone coalesce(z.tz, 'UTC'), 'DD Mon YYYY, HH24:MI') || ' (' || coalesce(z.tz, 'UTC') || ')' from public.fnd_i_zone(p_apartment, p_at) z
$$;
do $$
begin
  perform pg_temp.swap('public.biz_request_governance_recovery(uuid,text)', $q$to_char(v_after at time zone 'UTC', 'DD Mon YYYY')$q$, 'public.living_i_instant_text(p_apartment, v_after)');
  perform pg_temp.swap('public.biz_request_governance_recovery_exceptional(uuid,text,text)', $q$to_char(v_after at time zone 'UTC', 'DD Mon YYYY')$q$, 'public.living_i_instant_text(p_apartment, v_after)');
  perform pg_temp.swap('public.biz_confirm_governance_recovery(uuid,boolean,text,text)', $q$to_char(q.effective_after at time zone 'UTC', 'DD Mon YYYY')$q$, 'public.living_i_instant_text(q.apartment_id, q.effective_after)');
  perform pg_temp.swap('public.biz_complete_governance_recovery(uuid)', $q$to_char(q.effective_after at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC'$q$, 'public.living_i_instant_text(q.apartment_id, q.effective_after)');
end $$;

-- ═══ 2. whole calendar months (RV-05) ═══
-- the month whose readings and water costs a period is billed with, when a person had to say it (an extended period). Empty: the rule below.
alter table public.living_maintenance_months add column water_month date check (water_month is null or extract(day from water_month) = 1);
create table public.living_period_extensions (
  maintenance_month_id uuid primary key references public.living_maintenance_months (id) on delete cascade,      -- once per period
  apartment_id uuid not null references public.living_apartments (id) on delete cascade,
  original_start date not null, original_end date not null, revised_end date not null check (revised_end >= original_end),
  original_lines jsonb not null, revised_lines jsonb not null,
  water_month date not null, reason text not null,
  extended_by uuid not null, extended_at timestamptz not null default now()
);
create index living_period_extensions_apartment on public.living_period_extensions (apartment_id);

create function public.living_i_whole_month(p_start date, p_end date) returns boolean language sql immutable set search_path = '' as $$
  select extract(day from p_start) = 1 and p_end = (p_start + interval '1 month - 1 day')::date
$$;
-- one rule, the application's getRelevantWaterMonth: the month that was named; a period that has not begun: its own; a running period: this month; a past one: its own
create function public.living_i_water_month(p_start date, p_end date, p_named date, p_today date) returns date language sql immutable set search_path = '' as $$
  select case when p_named is not null then p_named when p_start > p_today then date_trunc('month', p_start)::date when p_end >= p_today then date_trunc('month', p_today)::date else p_start end
$$;
do $$
begin
  perform pg_temp.swap('public.living_i_records_guard()',
    'v_month := case when (n->>''period_end'')::date >= public.living_i_today(v_apt) then date_trunc(''month'', public.living_i_today(v_apt))::date else (n->>''month'')::date end;',
    'if n->>''water_month'' is null and not public.living_i_whole_month((n->>''month'')::date, (n->>''period_end'')::date) then
      raise exception ''this billing period is not a whole calendar month: extend it to the end of the month'' using errcode = ''55000''; end if;   -- before the readings: which month they belong to is not known yet
    v_month := public.living_i_water_month((n->>''month'')::date, (n->>''period_end'')::date, (n->>''water_month'')::date, public.living_i_today(v_apt));');
  -- a month that a closed period only touches: what was recorded when its statement was published supports it and stays; what is recorded later does not belong to it
  perform pg_temp.swap('public.living_i_records_guard()',
    'else public.living_i_month_closed((r->>''apartment_id'')::uuid, (r->>''month'')::date) end;',
    'else public.living_i_month_closed((r->>''apartment_id'')::uuid, (r->>''month'')::date) or public.living_i_month_supports_closed((r->>''apartment_id'')::uuid, (r->>''month'')::date, (o->>''created_at'')::timestamptz) end;');
end $$;
create or replace function public.living_i_month_closed(p_apartment uuid, p_month date) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.living_maintenance_months m join public.living_financial_statements s on s.maintenance_month_id = m.id
                  where m.apartment_id = p_apartment and (p_month between m.month and m.period_end or p_month = m.water_month))
$$;
create function public.living_i_month_supports_closed(p_apartment uuid, p_month date, p_recorded timestamptz) returns boolean language sql stable security definer set search_path = '' as $$
  select p_recorded is not null and exists (select 1 from public.living_maintenance_months m join public.living_financial_statements s on s.maintenance_month_id = m.id
                  where m.apartment_id = p_apartment and m.water_month is null and p_month = date_trunc('month', m.month)::date and p_month < m.month and p_recorded <= s.published_at)
$$;

-- What a signed-in person (or a service) may do with the dates. It runs with the caller's own name, hence not "security definer": living_extend_period and an import by the operator are not a signed-in person.
create function public.living_i_period_rule() returns trigger language plpgsql set search_path = '' as $$
declare v_dates boolean := tg_op = 'INSERT' or (new.month, new.period_end) is distinct from (old.month, old.period_end);
begin
  if current_user not in ('anon', 'authenticated', 'service_role') then return new; end if;
  if (tg_op = 'INSERT' and new.water_month is not null) or (tg_op = 'UPDATE' and new.water_month is distinct from old.water_month) then raise exception 'the month of the water is set only when a billing period is extended' using errcode = '42501'; end if;
  if v_dates then
    if not public.living_i_whole_month(new.month, new.period_end) then raise exception 'a billing period is one whole calendar month, from its first to its last day' using errcode = '22023'; end if;
    if tg_op = 'UPDATE' then
      if old.status = 'published' then raise exception 'the dates of a published billing period cannot be changed' using errcode = '55000'; end if;
      if not public.living_i_whole_month(old.month, old.period_end) then raise exception 'this billing period is not a whole calendar month: extend it to the end of the month' using errcode = '55000'; end if;
    end if;
    if exists (select 1 from public.living_maintenance_months m where m.apartment_id = new.apartment_id and m.id <> new.id and m.month <= new.period_end and m.period_end >= new.month) then
      raise exception 'these days are already part of another billing period' using errcode = '55000'; end if;
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') and new.water_month is null and not public.living_i_whole_month(new.month, new.period_end) then
    raise exception 'this billing period is not a whole calendar month: extend it to the end of the month' using errcode = '55000'; end if;
  return new;
end $$;
create trigger living_records_period before insert or update on public.living_maintenance_months for each row execute function public.living_i_period_rule();

-- The one exception: the open period that is not a whole month goes on to the end of the month in which it ends. p_end is the end date the person saw; p_lines are the costs they reviewed for the longer period.
create function public.living_extend_period(p_period uuid, p_end date, p_lines jsonb, p_water_month date, p_reason text, p_confirm boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); m public.living_maintenance_months; v_apt uuid; v_new date;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select x.apartment_id into v_apt from public.living_maintenance_months x where x.id = p_period and exists (select 1 from public.living_memberships k where k.user_id = v_uid and k.apartment_id = x.apartment_id);
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not exists (select 1 from public.living_memberships k where k.user_id = v_uid and k.apartment_id = v_apt and k.role in ('admin', 'treasurer')) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || v_apt::text, 0));
  select * into m from public.living_maintenance_months x where x.id = p_period for update;
  if exists (select 1 from public.living_period_extensions e where e.maintenance_month_id = m.id) then raise exception 'this billing period was already extended; it can be done only once' using errcode = '55000'; end if;
  if m.status <> 'draft' or public.living_i_period_closed(m.id) then raise exception 'only an open billing period that is not published can be extended' using errcode = '55000'; end if;
  if exists (select 1 from public.living_maintenance_months n where n.apartment_id = v_apt and n.month > m.month) then raise exception 'only the current billing period can be extended' using errcode = '55000'; end if;
  if public.living_i_whole_month(m.month, m.period_end) then raise exception 'this billing period is already a whole calendar month' using errcode = '55000'; end if;
  if p_end is distinct from m.period_end then raise exception 'the billing period was changed in the meantime; open the page again' using errcode = '55000'; end if;
  if p_confirm is not true then raise exception 'confirm that the costs were reviewed for the longer period' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 5 and 300 then raise exception 'say why the period is extended (5 to 300 characters)' using errcode = '22023'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'every cost of the period needs a description and an amount' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where jsonb_typeof(l) <> 'object' or coalesce(btrim(l->>'description'), '') = '' or coalesce(jsonb_typeof(l->'amount'), '') <> 'number') then
    raise exception 'every cost of the period needs a description and an amount' using errcode = '22023'; end if;
  v_new := (date_trunc('month', m.period_end) + interval '1 month - 1 day')::date;
  if p_water_month is null or extract(day from p_water_month) <> 1 or p_water_month < date_trunc('month', m.month) or p_water_month > v_new then raise exception 'choose the month whose water readings and costs belong to this period' using errcode = '22023'; end if;
  if exists (select 1 from public.living_maintenance_months x where x.apartment_id = v_apt and x.id <> m.id and x.month <= v_new and x.period_end >= m.month) then raise exception 'these days are already part of another billing period' using errcode = '55000'; end if;
  -- a period whose own month is named or known has used that month's water already
  if exists (select 1 from public.living_maintenance_months x where x.apartment_id = v_apt and x.id <> m.id and x.status = 'published' and coalesce(x.water_month, x.month) = p_water_month) then raise exception 'the water of that month is already part of another billing period' using errcode = '55000'; end if;
  insert into public.living_period_extensions (maintenance_month_id, apartment_id, original_start, original_end, revised_end, original_lines, revised_lines, water_month, reason, extended_by)
    values (m.id, v_apt, m.month, m.period_end, v_new, m.line_items, p_lines, p_water_month, btrim(p_reason), v_uid);
  update public.living_maintenance_months set period_end = v_new, line_items = p_lines, water_month = p_water_month where id = m.id returning * into m;
  return to_jsonb(m);
end $$;

-- ═══ 3. advances (RV-04) ═══
alter table public.living_advance_transfers add column undone_at timestamptz, add column undone_by uuid, add constraint living_advance_transfers_undone check ((undone_at is null) = (undone_by is null));
-- for everybody: an advance is never made negative, or more negative than it was. An earlier negative one may be corrected upwards, and the rest of its line may be saved.
create function public.living_i_advance_not_negative() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_was numeric;
begin
  if new.advance_payment >= 0 then return new; end if;
  if tg_op = 'UPDATE' then v_was := old.advance_payment;
  else select l.advance_payment into v_was from public.living_flat_ledger l where l.maintenance_month_id = new.maintenance_month_id and l.flat_id = new.flat_id; end if;      -- "insert or update" asks here first
  if new.advance_payment >= coalesce(v_was, 0) then return new; end if;
  raise exception 'the advance of a flat cannot be less than 0' using errcode = '23514';
end $$;
create trigger living_records_negative before insert or update on public.living_flat_ledger for each row execute function public.living_i_advance_not_negative();
-- transfers are written only by the two functions below
create function public.living_i_transfers_by_function() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated', 'service_role') then raise exception 'transfers of an advance are recorded and undone only by the application' using errcode = '42501'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger living_transfers_by_function before insert or update or delete on public.living_advance_transfers for each row execute function public.living_i_transfers_by_function();

create function public.living_i_transfer_period(p_period uuid) returns public.living_maintenance_months language plpgsql security definer set search_path = '' as $$
declare m public.living_maintenance_months;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select x.* into m from public.living_maintenance_months x where x.id = p_period and exists (select 1 from public.living_memberships k where k.user_id = auth.uid() and k.apartment_id = x.apartment_id);
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not exists (select 1 from public.living_memberships k where k.user_id = auth.uid() and k.apartment_id = m.apartment_id and k.role in ('admin', 'treasurer')) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || m.apartment_id::text, 0));
  -- the next period took the advances over when it was started: a change here would not reach it
  if exists (select 1 from public.living_maintenance_months n where n.apartment_id = m.apartment_id and n.month > m.month) then raise exception 'the next billing period has already taken these advances over; change them there' using errcode = '55000'; end if;
  return m;
end $$;
create or replace function public.living_transfer_advance(p_period uuid, p_from uuid, p_to uuid, p_amount numeric) returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.living_maintenance_months; v_have numeric; v_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_from is null or p_to is null or p_from = p_to or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'choose two different flats and an amount above zero' using errcode = '22023'; end if;
  m := public.living_i_transfer_period(p_period);
  if (select count(*) from public.living_flats f where f.id in (p_from, p_to) and f.apartment_id = m.apartment_id) <> 2 then raise exception 'not found' using errcode = 'PT404'; end if;
  select l.advance_payment into v_have from public.living_flat_ledger l where l.maintenance_month_id = p_period and l.flat_id = p_from for update;
  if coalesce(v_have, 0) < p_amount then raise exception 'the flat has an advance of only %', coalesce(v_have, 0) using errcode = '23514'; end if;
  update public.living_flat_ledger set advance_payment = round(advance_payment - p_amount, 2), updated_at = now() where maintenance_month_id = p_period and flat_id = p_from;
  insert into public.living_flat_ledger as l (apartment_id, maintenance_month_id, flat_id, advance_payment) values (m.apartment_id, p_period, p_to, p_amount)
    on conflict (maintenance_month_id, flat_id) do update set advance_payment = round(l.advance_payment + excluded.advance_payment, 2), updated_at = now();
  insert into public.living_advance_transfers (apartment_id, maintenance_month_id, from_flat_id, to_flat_id, amount, transferred_by) values (m.apartment_id, p_period, p_from, p_to, p_amount, auth.uid()) returning id into v_id;
  return v_id;
end $$;
-- all or nothing: both amounts and the mark, or a refusal that says what is missing
create or replace function public.living_undo_advance_transfer(p_transfer uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.living_advance_transfers; v_have numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into t from public.living_advance_transfers where id = p_transfer;
  if t.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  perform public.living_i_transfer_period(t.maintenance_month_id);                        -- who, the lock, the current period
  select * into t from public.living_advance_transfers where id = p_transfer for update;     -- as it is now
  if t.undone_at is not null then raise exception 'this transfer was already undone' using errcode = '55000'; end if;
  select l.advance_payment into v_have from public.living_flat_ledger l where l.maintenance_month_id = t.maintenance_month_id and l.flat_id = t.to_flat_id for update;
  if coalesce(v_have, 0) < t.amount then
    raise exception 'this transfer cannot be undone: flat % must give back % but has an advance of only %; % is missing', (select f.flat_no from public.living_flats f where f.id = t.to_flat_id), t.amount, coalesce(v_have, 0), t.amount - coalesce(v_have, 0) using errcode = '23514'; end if;
  update public.living_flat_ledger set advance_payment = round(advance_payment - t.amount, 2), updated_at = now() where maintenance_month_id = t.maintenance_month_id and flat_id = t.to_flat_id;
  insert into public.living_flat_ledger as l (apartment_id, maintenance_month_id, flat_id, advance_payment) values (t.apartment_id, t.maintenance_month_id, t.from_flat_id, t.amount)
    on conflict (maintenance_month_id, flat_id) do update set advance_payment = round(l.advance_payment + excluded.advance_payment, 2), updated_at = now();
  update public.living_advance_transfers set undone_at = now(), undone_by = auth.uid() where id = t.id;
  return jsonb_build_object('period_id', t.maintenance_month_id, 'from_flat_id', t.from_flat_id, 'to_flat_id', t.to_flat_id, 'amount', t.amount);
end $$;

-- ═══ 4. receipt numbers (RV-07) ═══
alter table public.living_payments add column request_id uuid;
create unique index living_payments_request on public.living_payments (apartment_id, request_id) where request_id is not null;      -- the same form sent twice is one payment
create table public.living_receipt_counters (
  apartment_id uuid not null references public.living_apartments (id) on delete cascade,
  prefix text not null,                       -- 'NXL-2026-09-101-'
  last_no integer not null check (last_no > 0),
  primary key (apartment_id, prefix)
);
insert into public.living_receipt_counters (apartment_id, prefix, last_no)
  select p.apartment_id, regexp_replace(p.receipt_no, '[0-9]+$', ''), max(substring(p.receipt_no from '([0-9]+)$')::integer) from public.living_payments p where p.receipt_no ~ '^NXL-[0-9]{4}-[0-9]{2}-.+-[0-9]{1,9}$' and p.receipt_no !~ '-0+$' group by 1, 2;
create function public.living_i_receipt_number() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_prefix text; v_max integer; v_no integer;
begin
  if auth.uid() is null then return new; end if;                                         -- the operator's import or restore keeps the numbers of its records
  if tg_op = 'UPDATE' then
    if new.receipt_no is distinct from old.receipt_no or new.request_id is distinct from old.request_id then raise exception 'a receipt number cannot be changed' using errcode = '42501'; end if;
    return new; end if;
  if new.method = 'advance' then new.receipt_no := null; return new; end if;               -- a line the system writes; it was never a receipt
  select 'NXL-' || to_char(new.payment_date, 'YYYY-MM') || '-' || f.flat_no || '-' into v_prefix from public.living_flats f where f.id = new.flat_id and f.apartment_id = new.apartment_id;
  if v_prefix is null then raise exception 'not found' using errcode = 'PT404'; end if;
  -- the apartment's lock is held (living_lifecycle_guard runs first); the counter's own row also serialises
  select coalesce(max(substr(p.receipt_no, length(v_prefix) + 1)::integer), 0) into v_max from public.living_payments p where p.apartment_id = new.apartment_id and left(p.receipt_no, length(v_prefix)) = v_prefix and substr(p.receipt_no, length(v_prefix) + 1) ~ '^[0-9]{1,9}$';
  insert into public.living_receipt_counters as k (apartment_id, prefix, last_no) values (new.apartment_id, v_prefix, v_max + 1)
    on conflict (apartment_id, prefix) do update set last_no = greatest(k.last_no, v_max) + 1 returning k.last_no into v_no;
  new.receipt_no := v_prefix || lpad(v_no::text, greatest(3, length(v_no::text)), '0');       -- whatever the caller sent
  return new;
end $$;
create trigger living_receipt_number before insert or update on public.living_payments for each row execute function public.living_i_receipt_number();

-- ═══ 5. water settings (RV-15) ═══
-- null: a line saved before this package; its figures are taken as they are
alter table public.living_slab_configs add column meter_state text check (meter_state in ('entered', 'carried', 'not_set'));
create function public.living_save_water_settings(p_apartment uuid, p_effective_from date, p_group text, p_values jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); e public.living_slab_configs; b public.living_slab_configs; n public.living_slab_configs; v_tiers jsonb; v_from numeric; v_to numeric; v_next numeric := 0; i integer; v_n integer; x jsonb; v_keys text[];
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.living_memberships m where m.user_id = v_uid and m.apartment_id = p_apartment and m.role = 'admin') then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_effective_from is null or p_effective_from < date '2000-01-01' or p_effective_from > date '2100-01-01' then raise exception 'choose the date these settings start' using errcode = '22023'; end if;
  v_keys := case p_group when 'method' then array['water_billing_method', 'slab_calculation_method', 'slabs'] when 'meter' then array['grace_period_days', 'escalation_cadence', 'escalation_multiplier', 'rise_threshold_percent', 'notify_admin_at_streak'] end;
  if v_keys is null or p_values is null or jsonb_typeof(p_values) <> 'object' then raise exception 'these settings are incomplete; nothing was saved' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_object_keys(p_values) k where k <> all (v_keys)) then raise exception 'these settings are incomplete; nothing was saved' using errcode = '22023'; end if;
  if p_group = 'method' then
    if coalesce(p_values->>'water_billing_method', '') not in ('standard', 'slab') then raise exception 'choose how water is billed' using errcode = '22023'; end if;
    if p_values->>'water_billing_method' = 'slab' then
      if coalesce(p_values->>'slab_calculation_method', '') not in ('progressive', 'whole_consumption') then raise exception 'choose how the slabs are calculated' using errcode = '22023'; end if;
      v_n := case when jsonb_typeof(p_values->'slabs') = 'array' then jsonb_array_length(p_values->'slabs') else 0 end;
      if v_n not between 1 and 30 then raise exception 'enter the slabs: every row needs its litres and its multiplier' using errcode = '22023'; end if;
      v_tiers := '[]'::jsonb;
      for i in 0 .. v_n - 1 loop
        x := p_values->'slabs'->i;
        if coalesce(btrim(x->>'from_liters'), '') !~ '^\d{1,9}(\.\d{1,3})?$' or coalesce(btrim(x->>'rate_multiplier'), '') !~ '^\d{1,4}(\.\d{1,4})?$' or (coalesce(btrim(x->>'to_liters'), '') !~ '^\d{1,9}(\.\d{1,3})?$' and (i < v_n - 1 or coalesce(btrim(x->>'to_liters'), '') <> '')) then
          raise exception 'enter the slabs: every row needs its litres and its multiplier' using errcode = '22023'; end if;
        v_from := (x->>'from_liters')::numeric; v_to := nullif(btrim(coalesce(x->>'to_liters', '')), '')::numeric;
        if v_from <> v_next or (v_to is not null and v_to <= v_from) or (i = v_n - 1 and v_to is not null) then raise exception 'the slabs must start at 0, follow each other without a gap, and the last one has no upper limit' using errcode = '22023'; end if;
        v_next := v_to; v_tiers := v_tiers || jsonb_build_array(jsonb_build_object('from_liters', v_from, 'to_liters', v_to, 'rate_multiplier', (x->>'rate_multiplier')::numeric));
      end loop;
    end if;
  else
    if coalesce(btrim(p_values->>'grace_period_days'), '') !~ '^\d{1,3}$' or coalesce(p_values->>'escalation_cadence', '') not in ('weekly', 'monthly') or coalesce(btrim(p_values->>'escalation_multiplier'), '') !~ '^\d{1,3}(\.\d{1,4})?$'
       or coalesce(btrim(p_values->>'rise_threshold_percent'), '') !~ '^\d{1,4}(\.\d{1,2})?$' or coalesce(btrim(p_values->>'notify_admin_at_streak'), '') !~ '^\d{1,2}$' then raise exception 'enter every figure of the faulty meter rules' using errcode = '22023'; end if;
    if (p_values->>'escalation_multiplier')::numeric <= 0 or (p_values->>'notify_admin_at_streak')::integer < 1 then raise exception 'the multiplier must be above 0 and the number of months at least 1' using errcode = '22023'; end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select * into e from public.living_slab_configs r where r.apartment_id = p_apartment and r.effective_from = p_effective_from for update;
  if e.id is null then          -- a new date: the other group goes on as it was the day before
    select * into b from public.living_slab_configs r where r.apartment_id = p_apartment and r.effective_from < p_effective_from order by r.effective_from desc limit 1; end if;
  if e.id is not null then n := e; else n := b; end if;
  if p_group = 'method' then
    n.water_billing_method := p_values->>'water_billing_method';
    n.slab_calculation_method := case when n.water_billing_method = 'slab' then p_values->>'slab_calculation_method' else coalesce(n.slab_calculation_method, 'progressive') end;
    n.slabs := v_tiers;
    if n.id is null then n.meter_state := 'not_set'; elsif e.id is null and n.meter_state = 'entered' then n.meter_state := 'carried'; end if;
  else
    n.grace_period_days := (p_values->>'grace_period_days')::integer; n.escalation_cadence := p_values->>'escalation_cadence'; n.escalation_multiplier := (p_values->>'escalation_multiplier')::numeric;
    n.rise_threshold_percent := (p_values->>'rise_threshold_percent')::numeric; n.notify_admin_at_streak := (p_values->>'notify_admin_at_streak')::integer; n.meter_state := 'entered';
  end if;
  if e.id is not null then
    update public.living_slab_configs set water_billing_method = n.water_billing_method, slab_calculation_method = n.slab_calculation_method, slabs = n.slabs, grace_period_days = n.grace_period_days, escalation_cadence = n.escalation_cadence,
      escalation_multiplier = n.escalation_multiplier, rise_threshold_percent = n.rise_threshold_percent, notify_admin_at_streak = n.notify_admin_at_streak, meter_state = n.meter_state where id = e.id;
  else
    insert into public.living_slab_configs (apartment_id, effective_from, water_billing_method, slab_calculation_method, slabs, grace_period_days, escalation_cadence, escalation_multiplier, rise_threshold_percent, notify_admin_at_streak, meter_state)
      values (p_apartment, p_effective_from, coalesce(n.water_billing_method, 'standard'), coalesce(n.slab_calculation_method, 'progressive'), n.slabs, coalesce(n.grace_period_days, 15), coalesce(n.escalation_cadence, 'monthly'), coalesce(n.escalation_multiplier, 2),
              coalesce(n.rise_threshold_percent, 20), coalesce(n.notify_admin_at_streak, 3), n.meter_state); end if;
  return jsonb_build_object('effective_from', p_effective_from, 'meter_state', n.meter_state);
end $$;
create function public.living_i_water_settings_by_function() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then raise exception 'water settings can only be saved with the current version of the application' using errcode = '42501'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger living_water_settings_by_function before insert or update or delete on public.living_slab_configs for each row execute function public.living_i_water_settings_by_function();
-- the settings (and, replacing the function of 7s, the tanker rates) a closed month was billed with stay as they are
create function public.living_i_settings_closed_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_taken boolean;
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.living_apartments a where a.id = old.apartment_id) then return old; end if;
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then return new; end if;
  foreach r in array array[case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end] loop
    continue when r is null;
    execute format('select exists (select 1 from public.living_maintenance_months m join public.living_financial_statements f on f.maintenance_month_id = m.id where m.apartment_id = $1 and coalesce(m.water_month, m.month) >= $2
       and not exists (select 1 from public.%I x where x.apartment_id = $1 and x.id <> $3 and x.effective_from > $2 and x.effective_from <= coalesce(m.water_month, m.month)))', tg_table_name)
      into v_taken using (r->>'apartment_id')::uuid, (r->>'effective_from')::date, (r->>'id')::uuid;
    if v_taken then raise exception '%', case tg_table_name when 'living_tanker_rates' then 'these rates belong to a closed month; choose a start date after it' else 'these settings belong to a closed month; choose a start date after it' end using errcode = '55000'; end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger living_records_guard before insert or update or delete on public.living_slab_configs for each row execute function public.living_i_settings_closed_guard();
drop trigger living_records_guard on public.living_tanker_rates;
create trigger living_records_guard before insert or update or delete on public.living_tanker_rates for each row execute function public.living_i_settings_closed_guard();

-- ═══ 6. a bill is published only when its water can be priced (RV-15, RV-16; the function of 7s, extended) ═══
create or replace function public.living_i_publish_needs_rates() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_month date; c public.living_water_supply_costs; r record; v_flats text;
begin
  if new.status <> 'published' or (tg_op = 'UPDATE' and old.status = 'published') then return new; end if;
  v_month := public.living_i_water_month(new.month, new.period_end, new.water_month, public.living_i_today(new.apartment_id));
  select * into c from public.living_water_supply_costs w where w.apartment_id = new.apartment_id and w.month = v_month;
  if c.id is not null then
    select * into r from public.living_i_tanker_rate_on(new.apartment_id, v_month);
    if (c.small_tanker_count + c.large_tanker_count + c.xlarge_tanker_count > 0 and coalesce(r.private_state, 'not_set') = 'not_set')
       or (c.govt_small_tanker_count + c.govt_large_tanker_count > 0 and coalesce(r.government_state, 'not_set') = 'not_set') then
      raise exception 'tankers are counted for this month but their rates were never entered: enter the tanker rates first' using errcode = '55000'; end if;
    if c.majeera_amount + (case when c.majeera_extra_enabled then coalesce(c.majeera_extra_amount, 0) else 0 end) > 0 and c.majeera_connection_count = 0
       and c.small_tanker_count + c.large_tanker_count + c.xlarge_tanker_count + c.govt_small_tanker_count + c.govt_large_tanker_count = 0 then
      raise exception 'a Majeera amount is entered for this month but no connections, so the water cannot be priced: enter the number of connections first' using errcode = '55000'; end if;
  end if;
  select string_agg(f.flat_no, ', ' order by f.flat_no) into v_flats from public.living_water_readings w join public.living_flats f on f.id = w.flat_id where w.apartment_id = new.apartment_id and w.month = v_month and w.flagged and w.flagged_since is not null;
  if v_flats is not null and coalesce((select coalesce(s.meter_state, 'entered') from public.living_slab_configs s where s.apartment_id = new.apartment_id and s.effective_from <= v_month order by s.effective_from desc limit 1), 'not_set') = 'not_set' then
    raise exception 'the meter is marked as faulty but the rules for faulty meters were never entered: %', v_flats using errcode = '55000'; end if;
  return new;
end $$;

-- ═══ 7. the hold used by the recovery of this package: off unless whole-months-safe-undo-forward-recovery.sql turns it on ═══
create function public.living_i_hold() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then raise exception 'changes to these records are paused for maintenance; nothing was saved' using errcode = '55000'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
do $$
declare t text;
begin
  foreach t in array array['living_maintenance_months', 'living_flat_ledger', 'living_advance_transfers', 'living_payments', 'living_slab_configs'] loop
    execute format('create trigger living_hold before insert or update or delete on public.%I for each row execute function public.living_i_hold()', t);      -- fires first (name order)
    execute format('alter table public.%I disable trigger living_hold', t);
  end loop;
end $$;

-- ═══ 8. who may see and do what ═══
alter table public.living_period_extensions enable row level security;
alter table public.living_receipt_counters enable row level security;
revoke all on public.living_period_extensions, public.living_receipt_counters from public, anon, authenticated, service_role;
grant select on public.living_period_extensions to authenticated;
create policy living_period_extensions_select on public.living_period_extensions for select to authenticated using (apartment_id = public.living_my_apartment_id() and public.living_my_role() in ('admin', 'treasurer'));

create or replace function public.living_database_level() returns integer language sql stable set search_path = '' as $$ select 3 $$;
comment on function public.living_database_level() is '3: every package up to 7t is installed';

revoke all on function public.fnd_i_known_zone(text), public.living_i_instant_text(uuid, timestamptz), public.living_i_whole_month(date, date), public.living_i_water_month(date, date, date, date), public.living_i_month_closed(uuid, date), public.living_i_month_supports_closed(uuid, date, timestamptz), public.living_i_period_rule(),
  public.living_i_advance_not_negative(), public.living_i_transfers_by_function(), public.living_i_transfer_period(uuid), public.living_i_receipt_number(), public.living_i_water_settings_by_function(), public.living_i_settings_closed_guard(), public.living_i_hold() from public, anon, authenticated, service_role;
revoke all on function public.living_extend_period(uuid, date, jsonb, date, text, boolean), public.living_save_water_settings(uuid, date, text, jsonb), public.living_transfer_advance(uuid, uuid, uuid, numeric), public.living_undo_advance_transfer(uuid) from public, anon, authenticated, service_role;
grant execute on function public.living_extend_period(uuid, date, jsonb, date, text, boolean), public.living_save_water_settings(uuid, date, text, jsonb), public.living_transfer_advance(uuid, uuid, uuid, numeric), public.living_undo_advance_transfer(uuid) to authenticated;
-- the rule on dates runs with the caller's own name, so the caller must be able to ask it whether a month is whole
grant execute on function public.living_i_whole_month(date, date) to authenticated, service_role;
commit;
