-- LIVING: PAST BILLS KEEP THEIR OWN BASIS, TANKER RATES ARE NEVER GUESSED (package 7s, 20261231999940; findings RV-01 and RV-02 of document 56, owner approval 20 December 2026).
-- PROPOSED; NOT installed on staging or production. Installs AFTER 7r (20261231999930) and BEFORE CR-02 Part A. Only the EARLIER system's records (living_*) are concerned.
--
-- RV-01. The earlier system works out a bill each time it is shown. A past bill was therefore divided with TODAY's flats, sizes, merged meters and split setting: a change made later moved old bills.
--   living_period_bill_basis   how a published month was divided: the split setting, the divisor and every flat with its size and role. Kept ONCE, when the month stops being the current one (the next
--                              period is started) or when its financial statement is published. The current month keeps following the current settings, exactly as before.
--   Months that are already past are given the settings of the moment of installation (kept_when = 'installation'): what is shown today stays; what the settings were earlier is not known and not claimed.
-- RV-02. Private and government tanker rates share one line and are saved from two forms. Each form wrote the other group as 0 when it could not be read, and also when the date was new.
--   living_save_tanker_rates   the only way for a signed-in person to save rates: one group at a time, every figure required; the other group stays, or is carried on from the line in force before.
--   living_tanker_rate_states  for each group: entered, carried, or not set. A 0 that somebody entered and a rate that nobody entered are no longer the same.
--   A bill is not published while tankers are counted for which no rate was ever entered, and the rates of a closed month cannot be changed.
-- No stored bill, payment, reading, rate or statement is changed by installing it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regprocedure('public.living_database_level()') is null or to_regclass('public.living_consents') is null then raise exception 'package 7r (consent history) must be installed first'; end if;
  if to_regclass('public.living_period_bill_basis') is not null then raise exception 'this package is already installed'; end if;
  if public.living_database_level() <> 1 then raise exception 'the level of this database is not the expected one'; end if;
end $$;

-- ═══ 1. how a past month was divided ═══
create table public.living_period_bill_basis (
  maintenance_month_id uuid primary key references public.living_maintenance_months (id) on delete cascade,
  apartment_id uuid not null references public.living_apartments (id) on delete cascade,
  split text not null,
  divisor integer,
  flats jsonb not null check (jsonb_typeof(flats) = 'array'),     -- [{id, flat_no, sq_ft, share_override, excluded, merged_into}]
  kept_when text not null check (kept_when in ('next_period', 'statement', 'installation')),
  kept_at timestamptz not null default now()
);
create index living_period_bill_basis_apartment on public.living_period_bill_basis (apartment_id);

create function public.living_i_keep_bill_basis(p_period uuid, p_when text) returns void language sql security definer set search_path = '' as $$
  insert into public.living_period_bill_basis (maintenance_month_id, apartment_id, split, divisor, flats, kept_when)
  select m.id, m.apartment_id, a.flat_split, a.shared_cost_divisor,
         coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'flat_no', f.flat_no, 'sq_ft', f.sq_ft, 'share_override', f.share_override, 'excluded', f.excluded_from_billing, 'merged_into', f.merged_into_flat_id) order by f.flat_no, f.id)
                     from public.living_flats f where f.apartment_id = m.apartment_id), '[]'::jsonb), p_when
    from public.living_maintenance_months m join public.living_apartments a on a.id = m.apartment_id
   where m.id = p_period and m.status = 'published'
  on conflict (maintenance_month_id) do nothing          -- the first one stays
$$;
-- "current" is the latest period of the apartment, as in the application (getCurrentMaintenancePeriod)
create function public.living_i_bill_basis() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_apt uuid := case when tg_op = 'DELETE' then old.apartment_id else new.apartment_id end; v_latest uuid; r record;
begin
  if tg_table_name = 'living_financial_statements' then perform public.living_i_keep_bill_basis(new.maintenance_month_id, 'statement'); return null; end if;
  if not exists (select 1 from public.living_apartments a where a.id = v_apt) then return null; end if;                     -- the whole apartment is being removed
  select m.id into v_latest from public.living_maintenance_months m where m.apartment_id = v_apt order by m.month desc limit 1;
  if tg_op = 'DELETE' then      -- the period started last was removed: the one before it is the current one again
    delete from public.living_period_bill_basis b where b.maintenance_month_id = v_latest and b.kept_when <> 'statement' and not public.living_i_period_closed(v_latest);
    return null; end if;
  for r in select m.id from public.living_maintenance_months m where m.apartment_id = v_apt and m.status = 'published' and m.id <> v_latest
             and not exists (select 1 from public.living_period_bill_basis b where b.maintenance_month_id = m.id) loop
    perform public.living_i_keep_bill_basis(r.id, 'next_period'); end loop;
  return null;
end $$;
create trigger living_bill_basis after insert or delete or update of status, month on public.living_maintenance_months for each row execute function public.living_i_bill_basis();
create trigger living_bill_basis after insert on public.living_financial_statements for each row execute function public.living_i_bill_basis();

do $$
declare r record;
begin
  for r in select m.id from public.living_maintenance_months m where m.status = 'published'
             and (public.living_i_period_closed(m.id) or exists (select 1 from public.living_maintenance_months n where n.apartment_id = m.apartment_id and n.month > m.month)) loop
    perform public.living_i_keep_bill_basis(r.id, 'installation'); end loop;
end $$;

-- ═══ 2. tanker rates ═══
create table public.living_tanker_rate_states (
  rate_id uuid primary key references public.living_tanker_rates (id) on delete cascade,
  apartment_id uuid not null references public.living_apartments (id) on delete cascade,
  private_state text not null check (private_state in ('entered', 'carried', 'not_set', 'not_recorded')),        -- not_recorded: a line saved before this package; nobody can say whether its 0 was meant
  government_state text not null check (government_state in ('entered', 'carried', 'not_set', 'not_recorded')),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create index living_tanker_rate_states_apartment on public.living_tanker_rate_states (apartment_id);

-- the line in force on a day, with the state of its groups (a line without a state is an earlier one)
create function public.living_i_tanker_rate_on(p_apartment uuid, p_day date) returns table (rate_id uuid, private_state text, government_state text) language sql stable security definer set search_path = '' as $$
  select r.id, coalesce(s.private_state, 'not_recorded'), coalesce(s.government_state, 'not_recorded') from public.living_tanker_rates r left join public.living_tanker_rate_states s on s.rate_id = r.id
   where r.apartment_id = p_apartment and r.effective_from <= p_day order by r.effective_from desc limit 1
$$;

create function public.living_save_tanker_rates(p_apartment uuid, p_effective_from date, p_group text, p_rates jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_keys text[]; k text; v_txt text; v numeric; v_new jsonb := '{}'::jsonb; e public.living_tanker_rates; b public.living_tanker_rates; s public.living_tanker_rate_states; v_id uuid; v_other text; v_all jsonb;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.living_memberships m where m.user_id = v_uid and m.apartment_id = p_apartment and m.role = 'admin') then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_effective_from is null or p_effective_from < date '2000-01-01' or p_effective_from > date '2100-01-01' then raise exception 'choose the date the rates start' using errcode = '22023'; end if;
  v_keys := case p_group when 'private' then array['rate_small_5000l', 'rate_large_10000l', 'rate_xlarge_25000l'] when 'government' then array['rate_govt_small_5000l', 'rate_govt_large_10000l'] end;
  if v_keys is null then raise exception 'choose private or government tankers' using errcode = '22023'; end if;
  if p_rates is null or jsonb_typeof(p_rates) <> 'object' or exists (select 1 from jsonb_object_keys(p_rates) x where x <> all (v_keys)) then raise exception 'enter every rate of this form; enter 0 only if a tanker is free' using errcode = '22023'; end if;
  foreach k in array v_keys loop      -- a missing, empty or unreadable figure is refused, never taken as 0
    v_txt := btrim(coalesce(p_rates->>k, ''));
    if v_txt !~ '^\d{1,7}(\.\d{1,2})?$' then raise exception 'enter every rate of this form; enter 0 only if a tanker is free' using errcode = '22023'; end if;
    v := v_txt::numeric; v_new := v_new || jsonb_build_object(k, v);
  end loop;

  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select * into e from public.living_tanker_rates r where r.apartment_id = p_apartment and r.effective_from = p_effective_from for update;
  if e.id is not null then            -- only this form's columns are written
    if p_group = 'private' then update public.living_tanker_rates set rate_small_5000l = (v_new->>'rate_small_5000l')::numeric, rate_large_10000l = (v_new->>'rate_large_10000l')::numeric, rate_xlarge_25000l = (v_new->>'rate_xlarge_25000l')::numeric where id = e.id;
    else update public.living_tanker_rates set rate_govt_small_5000l = (v_new->>'rate_govt_small_5000l')::numeric, rate_govt_large_10000l = (v_new->>'rate_govt_large_10000l')::numeric where id = e.id; end if;
    v_id := e.id;
    select * into s from public.living_tanker_rate_states x where x.rate_id = v_id;
    v_other := coalesce(case p_group when 'private' then s.government_state else s.private_state end, 'not_recorded');
  else                                -- a new date: the other group goes on as it was the day before
    select * into b from public.living_tanker_rates r where r.apartment_id = p_apartment and r.effective_from < p_effective_from order by r.effective_from desc limit 1;
    if b.id is null then v_other := 'not_set';
    else
      select * into s from public.living_tanker_rate_states x where x.rate_id = b.id;
      v_other := coalesce(case p_group when 'private' then s.government_state else s.private_state end, 'not_recorded');
      if v_other = 'entered' then v_other := 'carried'; end if;
    end if;
    v_all := jsonb_build_object('rate_small_5000l', coalesce(b.rate_small_5000l, 0), 'rate_large_10000l', coalesce(b.rate_large_10000l, 0), 'rate_xlarge_25000l', coalesce(b.rate_xlarge_25000l, 0),
      'rate_govt_small_5000l', coalesce(b.rate_govt_small_5000l, 0), 'rate_govt_large_10000l', coalesce(b.rate_govt_large_10000l, 0)) || v_new;
    insert into public.living_tanker_rates (apartment_id, effective_from, rate_small_5000l, rate_large_10000l, rate_xlarge_25000l, rate_govt_small_5000l, rate_govt_large_10000l)
      values (p_apartment, p_effective_from, (v_all->>'rate_small_5000l')::numeric, (v_all->>'rate_large_10000l')::numeric, (v_all->>'rate_xlarge_25000l')::numeric, (v_all->>'rate_govt_small_5000l')::numeric, (v_all->>'rate_govt_large_10000l')::numeric)
      returning id into v_id;
  end if;
  insert into public.living_tanker_rate_states (rate_id, apartment_id, private_state, government_state, updated_by)
    values (v_id, p_apartment, case p_group when 'private' then 'entered' else v_other end, case p_group when 'government' then 'entered' else v_other end, v_uid)
    on conflict (rate_id) do update set private_state = excluded.private_state, government_state = excluded.government_state, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('id', v_id, 'effective_from', p_effective_from, 'other_group', v_other);
end $$;

-- a signed-in person cannot write the line directly (an earlier application version would write zeros); runs with the caller's own name, hence not "security definer"
create function public.living_i_tanker_rates_by_function() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then raise exception 'tanker rates can only be saved with the current version of the application' using errcode = '42501'; end if;
  return new;
end $$;
create trigger living_tanker_rates_by_function before insert or update on public.living_tanker_rates for each row execute function public.living_i_tanker_rates_by_function();

-- the rates a closed month was billed with stay as they are: a line is refused if it is, or would become, the one in force for a month whose statement is published
create function public.living_i_tanker_closed_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare o public.living_tanker_rates; n public.living_tanker_rates; r public.living_tanker_rates;
begin
  if tg_op <> 'INSERT' then o := old; end if;
  if tg_op <> 'DELETE' then n := new; end if;
  if tg_op = 'DELETE' and not exists (select 1 from public.living_apartments a where a.id = old.apartment_id) then return old; end if;
  if tg_op = 'UPDATE' and o = n then return new; end if;
  foreach r in array array[o, n] loop
    continue when r.id is null;
    if exists (select 1 from public.living_maintenance_months m join public.living_financial_statements f on f.maintenance_month_id = m.id
                where m.apartment_id = r.apartment_id and m.month >= r.effective_from
                  and not exists (select 1 from public.living_tanker_rates x where x.apartment_id = r.apartment_id and x.id <> r.id and x.effective_from > r.effective_from and x.effective_from <= m.month)) then
      raise exception 'these rates belong to a closed month; choose a start date after it' using errcode = '55000'; end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger living_records_guard before insert or update or delete on public.living_tanker_rates for each row execute function public.living_i_tanker_closed_guard();

-- a bill is not published with tankers that nobody gave a rate for (the month rule is the application's getRelevantWaterMonth)
create function public.living_i_publish_needs_rates() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_today date := public.living_i_today(new.apartment_id); v_month date; c public.living_water_supply_costs; r record;
begin
  if new.status <> 'published' or (tg_op = 'UPDATE' and old.status = 'published') then return new; end if;
  v_month := case when new.month > v_today then date_trunc('month', new.month)::date when new.period_end >= v_today then date_trunc('month', v_today)::date else new.month end;
  select * into c from public.living_water_supply_costs w where w.apartment_id = new.apartment_id and w.month = v_month;
  if c.id is null then return new; end if;
  select * into r from public.living_i_tanker_rate_on(new.apartment_id, v_month);
  if (c.small_tanker_count + c.large_tanker_count + c.xlarge_tanker_count > 0 and coalesce(r.private_state, 'not_set') = 'not_set')
     or (c.govt_small_tanker_count + c.govt_large_tanker_count > 0 and coalesce(r.government_state, 'not_set') = 'not_set') then
    raise exception 'tankers are counted for this month but their rates were never entered: enter the tanker rates first' using errcode = '55000'; end if;
  return new;
end $$;
create trigger living_records_rates before insert or update of status on public.living_maintenance_months for each row execute function public.living_i_publish_needs_rates();

-- ═══ 3. who may see and do what ═══
alter table public.living_period_bill_basis enable row level security;
alter table public.living_tanker_rate_states enable row level security;
revoke all on public.living_period_bill_basis, public.living_tanker_rate_states from public, anon, authenticated, service_role;
grant select on public.living_period_bill_basis, public.living_tanker_rate_states to authenticated;
create policy living_period_bill_basis_select on public.living_period_bill_basis for select to authenticated using (apartment_id = public.living_my_apartment_id());
create policy living_tanker_rate_states_select on public.living_tanker_rate_states for select to authenticated using (apartment_id = public.living_my_apartment_id());

-- ═══ 4. the level of this database ═══
create or replace function public.living_database_level() returns integer language sql stable set search_path = '' as $$ select 2 $$;
comment on function public.living_database_level() is '2: every package up to 7s is installed';

revoke all on function public.living_i_keep_bill_basis(uuid, text), public.living_i_bill_basis(), public.living_i_tanker_rate_on(uuid, date), public.living_save_tanker_rates(uuid, date, text, jsonb), public.living_i_tanker_rates_by_function(),
  public.living_i_tanker_closed_guard(), public.living_i_publish_needs_rates() from public, anon, authenticated, service_role;
grant execute on function public.living_save_tanker_rates(uuid, date, text, jsonb) to authenticated;
commit;
