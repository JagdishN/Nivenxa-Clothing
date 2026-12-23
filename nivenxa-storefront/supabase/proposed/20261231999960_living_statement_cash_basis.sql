-- LIVING: THE FINANCIAL STATEMENT FOLLOWS THE MONEY (package 7u, 20261231999960; finding RV-19 of document 58, owner approval 21 December 2026). PROPOSED; NOT installed on staging or production.
-- Installs AFTER 7t (20261231999950) and BEFORE CR-02 Part A. Only the EARLIER system's records (living_*) are concerned; the new financial system is not touched.
--
-- The defect. An expense a resident paid was taken off the closing balance when it was recorded, and its repayment was taken off again. The closing balance was too low by every resident-paid expense so far, and
-- each statement starts from the one before, so the difference stayed. Package 7o checked statements by the same rule.
-- From now on, five things are kept apart and come from ONE calculation in the database, which the screens and the check of a statement both use:
--   expenses            every expense counts once, in the month it is recorded in, whoever paid it
--   cash and bank       changes only when money moves: payments received, expenses the association paid itself, repayments to residents in cash
--   owed to residents   grows with an expense a resident paid, falls with every repayment, in cash or on a bill
--   dues of the flats   a repayment on a bill lowers what the flat owes (the bill already does this); no money moves and no expense is counted
--   repaid on bills     that adjustment, shown on its own
-- It also makes the DATABASE enforce what the application already asked: a repayment is for an expense a resident paid, of the same flat, not reversed, and never more than what is still owed, also when two people
-- record one at the same moment.
-- STATEMENTS PUBLISHED BEFORE stay exactly as they are. Where such a statement took resident-paid expenses off twice, the next statement of that apartment is NOT published until the owner has decided how the
-- difference is shown (statement-cash-basis-inventory.sql lists them): it is neither carried on nor corrected silently. No stored record is changed by installing this package.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regclass('public.living_period_extensions') is null then raise exception 'package 7t (whole months and safe undo) must be installed first'; end if;
  if to_regclass('public.living_statement_details') is not null then raise exception 'this package is already installed'; end if;
  if public.living_database_level() <> 3 then raise exception 'the level of this database is not the expected one'; end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.living_i_closed_guard()'::regprocedure) <> '06d933882afebd21fb32a9933199e247' then raise exception 'living_i_closed_guard is not the reviewed version'; end if;
end $$;

-- ═══ 1. the calculation ═══ (p_as_of: what was recorded at that moment; null: now)
-- A repayment belongs to the billing period it was stamped with. One without a period (an old record) belongs to the first published period that ends on or after the day it was recorded in the apartment.
create function public.living_i_repayments(p_apartment uuid, p_as_of timestamptz) returns table (expense_id uuid, flat_id uuid, cash boolean, amount numeric, period_id uuid) language sql stable security definer set search_path = '' as $$
  select r.expense_id, r.flat_id, r.settlement_type = 'cash', r.amount, coalesce(r.maintenance_month_id, (select m.id from public.living_maintenance_months m where m.apartment_id = p_apartment and m.status = 'published'
           and m.period_end >= (r.created_at at time zone coalesce((select z.tz from public.fnd_i_zone(p_apartment, r.created_at) z), (select t.timezone from public.fnd_regional_templates t where t.code = 'IN'), 'UTC'))::date order by m.month limit 1))
    from public.living_reimbursement_settlements r where r.apartment_id = p_apartment and (p_as_of is null or r.created_at <= p_as_of)
$$;
-- what is owed to residents at the end of a period (null: over everything recorded), flat by flat: one flat that was paid back too much never lowers what is owed to another
create function public.living_i_owed_to_residents(p_apartment uuid, p_upto date, p_as_of timestamptz) returns table (owed numeric, overpaid numeric) language sql stable security definer set search_path = '' as $$
  with x as (
    select e.resident_flat_id as flat, e.amount as amount from public.living_expenses e join public.living_maintenance_months m on m.id = e.maintenance_month_id
     where e.apartment_id = p_apartment and e.paid_by = 'resident' and (p_upto is null or (m.status = 'published' and m.month <= p_upto)) and (p_as_of is null or e.created_at <= p_as_of) and (e.voided_at is null or e.voided_at > p_as_of)
    union all
    select r.flat_id, -r.amount from public.living_i_repayments(p_apartment, p_as_of) r left join public.living_maintenance_months m on m.id = r.period_id where p_upto is null or (m.status = 'published' and m.month <= p_upto)
  ), f as (select flat, round(sum(amount), 2) as n from x group by flat)
  select coalesce(sum(greatest(n, 0)), 0), coalesce(sum(greatest(-n, 0)), 0) from f
$$;
-- one line per billing period; each figure is rounded once, so a statement always adds up
create function public.living_i_cash_lines(p_apartment uuid, p_as_of timestamptz) returns table (period_id uuid, month date, published boolean, collections numeric, paid_from_account numeric, paid_by_residents numeric, repaid_in_cash numeric, repaid_on_bills numeric)
language sql stable security definer set search_path = '' as $$
  select m.id, m.month, m.status = 'published',
         round(coalesce((select sum(p.amount) from public.living_payments p where p.maintenance_month_id = m.id and p.method <> 'advance' and (p_as_of is null or p.created_at <= p_as_of)), 0), 2),   -- 'advance' lines only show money that came in before
         round(coalesce(e.own, 0), 2), round(coalesce(e.res, 0), 2), round(coalesce(r.cash, 0), 2), round(coalesce(r.bill, 0), 2)
    from public.living_maintenance_months m
    left join lateral (select sum(x.amount) filter (where x.paid_by is distinct from 'resident') as own, sum(x.amount) filter (where x.paid_by = 'resident') as res from public.living_expenses x
                        where x.maintenance_month_id = m.id and (p_as_of is null or x.created_at <= p_as_of) and (x.voided_at is null or x.voided_at > p_as_of)) e on true
    left join (select y.period_id, sum(y.amount) filter (where y.cash) as cash, sum(y.amount) filter (where not y.cash) as bill from public.living_i_repayments(p_apartment, p_as_of) y group by y.period_id) r on r.period_id = m.id
   where m.apartment_id = p_apartment
$$;
create function public.living_i_cash_walk(p_apartment uuid, p_as_of timestamptz) returns table (period_id uuid, month date, opening_cash numeric, collections numeric, expenses numeric, paid_from_account numeric, paid_by_residents numeric, repaid_in_cash numeric, repaid_on_bills numeric, closing_cash numeric)
language sql stable security definer set search_path = '' as $$
  select l.period_id, l.month, c.closing - l.collections + l.paid_from_account + l.repaid_in_cash, l.collections, l.paid_from_account + l.paid_by_residents, l.paid_from_account, l.paid_by_residents, l.repaid_in_cash, l.repaid_on_bills, c.closing
    from (select x.*, round(coalesce((select a.opening_cash_balance from public.living_apartments a where a.id = p_apartment), 0), 2) + sum(x.collections - x.paid_from_account - x.repaid_in_cash) over (order by x.month) as closing_cash
            from public.living_i_cash_lines(p_apartment, p_as_of) x where x.published) l cross join lateral (select l.closing_cash as closing) c
$$;

-- ═══ 2. what a new statement says about them ═══ (written by the database when a statement is published; a statement without a line here was published before this package)
create table public.living_statement_details (
  statement_id uuid primary key references public.living_financial_statements (id) on delete cascade,
  apartment_id uuid not null references public.living_apartments (id) on delete cascade,
  paid_from_account numeric not null,
  paid_by_residents numeric not null,
  repaid_in_cash numeric not null,
  repaid_on_bills numeric not null,
  owed_to_residents numeric not null check (owed_to_residents >= 0),
  overpaid_to_residents numeric not null check (overpaid_to_residents >= 0),
  recorded_at timestamptz not null default now()
);
create index living_statement_details_apartment on public.living_statement_details (apartment_id);

-- ═══ 3. statements that took resident-paid expenses off twice ═══ (they stay as they were published)
-- Only statements from before this package. twice: the resident-paid expenses recorded when it was published; a statement whose closing balance did follow the money is not listed.
create function public.living_i_statements_in_review(p_apartment uuid) returns table (statement_id uuid, month date, published_at timestamptz, stored_closing numeric, cash_when_published numeric, cash_now numeric, twice numeric) language sql stable security definer set search_path = '' as $$
  select s.id, m.month, s.published_at, s.closing_balance, w.closing_cash, n.closing_cash, w.twice
    from public.living_financial_statements s join public.living_maintenance_months m on m.id = s.maintenance_month_id
    join lateral (select q.period_id, q.closing_cash, sum(q.paid_by_residents) over (order by q.month) as twice from public.living_i_cash_walk(p_apartment, s.published_at) q) w on w.period_id = m.id
    join lateral (select q.closing_cash from public.living_i_cash_walk(p_apartment, null) q where q.period_id = m.id) n on true
   where s.apartment_id = p_apartment and not exists (select 1 from public.living_statement_details d where d.statement_id = s.id) and w.twice > 0 and abs(s.closing_balance - w.closing_cash) > 0.01
$$;

-- ═══ 4. a new statement must say what the calculation says ═══ (replaces the check of 7o; changing or removing a statement stays refused)
create or replace function public.living_i_closed_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare m public.living_maintenance_months; w record;
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.living_apartments a where a.id = old.apartment_id) then return old; end if;
    raise exception 'a published financial statement cannot be changed or removed' using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' then raise exception 'a published financial statement cannot be changed or removed' using errcode = '55000'; end if;
  select * into m from public.living_maintenance_months where id = new.maintenance_month_id;
  if m.id is null or m.apartment_id <> new.apartment_id or m.status <> 'published' then raise exception 'a statement needs a published month of the same apartment' using errcode = '55000'; end if;
  if exists (select 1 from public.living_financial_statements s where s.maintenance_month_id = m.id) then raise exception 'this month is closed: its financial statement has been published' using errcode = '55000'; end if;
  if exists (select 1 from public.living_i_statements_in_review(m.apartment_id)) then
    raise exception 'an earlier statement took expenses paid by residents off the balance twice: that difference must be decided first; nothing was published' using errcode = '55000'; end if;
  select * into w from public.living_i_cash_walk(m.apartment_id, null) q where q.period_id = m.id;
  if new.collections is distinct from w.collections or new.expenses is distinct from w.expenses or new.opening_balance is distinct from w.opening_cash or new.closing_balance is distinct from w.closing_cash then
    raise exception 'the statement does not agree with the recorded payments and expenses; nothing was published' using errcode = '55000';
  end if;
  return new;
end $$;
-- Those statements are recognised by comparing them with the recorded money, which starts from the opening cash of the apartment: that figure stays while one is waiting, otherwise changing it would hide the difference.
create function public.living_i_opening_cash_hold() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.living_i_statements_in_review(old.id)) then
    raise exception 'the opening cash cannot be changed: an earlier statement took expenses paid by residents off the balance twice, and that difference must be decided first' using errcode = '55000'; end if;
  return new;
end $$;
create trigger living_opening_cash_hold before update of opening_cash_balance on public.living_apartments for each row when (old.opening_cash_balance is distinct from new.opening_cash_balance) execute function public.living_i_opening_cash_hold();
create function public.living_i_statement_details() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.living_statement_details (statement_id, apartment_id, paid_from_account, paid_by_residents, repaid_in_cash, repaid_on_bills, owed_to_residents, overpaid_to_residents)
    select new.id, new.apartment_id, w.paid_from_account, w.paid_by_residents, w.repaid_in_cash, w.repaid_on_bills, o.owed, o.overpaid
      from public.living_i_cash_walk(new.apartment_id, null) w cross join lateral public.living_i_owed_to_residents(new.apartment_id, w.month, null) o where w.period_id = new.maintenance_month_id;
  if not found then raise exception 'the statement does not agree with the recorded payments and expenses; nothing was published' using errcode = '55000'; end if;
  return null;
end $$;
create trigger living_statement_details after insert on public.living_financial_statements for each row execute function public.living_i_statement_details();

-- ═══ 5. a repayment never exceeds what is owed ═══ (runs after living_lifecycle_guard and living_records_guard, in name order; the row of the expense is locked, so two repayments, or a repayment and a reversal, wait for each other)
create function public.living_i_repayment_limit() returns trigger language plpgsql security definer set search_path = '' as $$
declare e public.living_expenses; v_done numeric;
begin
  select * into e from public.living_expenses where id = new.expense_id for update;
  if e.id is null or e.apartment_id <> new.apartment_id then raise exception 'not found' using errcode = 'PT404'; end if;
  if e.paid_by is distinct from 'resident' or e.resident_flat_id is distinct from new.flat_id then raise exception 'only an expense that this flat paid can be paid back to it' using errcode = '55000'; end if;
  if tg_op = 'INSERT' and e.voided_at is not null then raise exception 'this expense was reversed: nothing is owed for it' using errcode = '55000'; end if;
  if tg_op = 'INSERT' and new.maintenance_month_id is null and auth.uid() is not null then raise exception 'a repayment needs a billing period' using errcode = '55000'; end if;
  if new.maintenance_month_id is not null and not exists (select 1 from public.living_maintenance_months m where m.id = new.maintenance_month_id and m.apartment_id = new.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  select coalesce(sum(r.amount), 0) into v_done from public.living_reimbursement_settlements r where r.expense_id = e.id and r.id <> new.id;
  if v_done + new.amount > e.amount + 0.005 then raise exception 'only % is still owed for this expense', greatest(round(e.amount - v_done, 2), 0) using errcode = '23514'; end if;
  return new;
end $$;
create trigger living_repayment_limit before insert or update on public.living_reimbursement_settlements for each row execute function public.living_i_repayment_limit();

-- ═══ 6. what the screens read ═══ managers of the apartment only
create function public.living_cash_position(p_apartment uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.living_memberships k where k.user_id = auth.uid() and k.apartment_id = p_apartment and k.role in ('admin', 'treasurer')) then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    -- every published period, oldest first
    'periods', coalesce((select jsonb_agg(to_jsonb(w) || jsonb_build_object('owed_to_residents', o.owed, 'overpaid_to_residents', o.overpaid) order by w.month)
                 from public.living_i_cash_walk(p_apartment, null) w cross join lateral public.living_i_owed_to_residents(p_apartment, w.month, null) o), '[]'::jsonb),
    -- the money as of now: every movement recorded, also of the open period
    'cash_now', round(coalesce((select a.opening_cash_balance from public.living_apartments a where a.id = p_apartment), 0), 2)
      + coalesce((select sum(l.collections - l.paid_from_account - l.repaid_in_cash) from public.living_i_cash_lines(p_apartment, null) l), 0)
      - coalesce((select round(sum(r.amount), 2) from public.living_i_repayments(p_apartment, null) r where r.cash and r.period_id is null), 0),
    'owed_now', (select o.owed from public.living_i_owed_to_residents(p_apartment, null, null) o),
    'overpaid_now', (select o.overpaid from public.living_i_owed_to_residents(p_apartment, null, null) o),
    'in_review', coalesce((select jsonb_agg(to_jsonb(v) order by v.month) from public.living_i_statements_in_review(p_apartment) v), '[]'::jsonb));
end $$;

-- ═══ 7. the hold used by the recovery of this package: off unless statement-cash-basis-forward-recovery.sql turns it on ═══ (the function is that of 7t)
create trigger living_hold_money before insert or update or delete on public.living_financial_statements for each row execute function public.living_i_hold();
create trigger living_hold_money before insert or update or delete on public.living_reimbursement_settlements for each row execute function public.living_i_hold();
create trigger living_hold_money before insert or update or delete on public.living_expenses for each row execute function public.living_i_hold();
alter table public.living_financial_statements disable trigger living_hold_money;
alter table public.living_reimbursement_settlements disable trigger living_hold_money;
alter table public.living_expenses disable trigger living_hold_money;

-- ═══ 8. who may see and do what ═══
alter table public.living_statement_details enable row level security;
revoke all on public.living_statement_details from public, anon, authenticated, service_role;
grant select on public.living_statement_details to authenticated;
create policy living_statement_details_select on public.living_statement_details for select to authenticated using (apartment_id = public.living_my_apartment_id());      -- the same people who read the statement

create or replace function public.living_database_level() returns integer language sql stable set search_path = '' as $$ select 4 $$;
comment on function public.living_database_level() is '4: every package up to 7u is installed';

revoke all on function public.living_i_opening_cash_hold(), public.living_i_repayments(uuid, timestamptz), public.living_i_owed_to_residents(uuid, date, timestamptz), public.living_i_cash_lines(uuid, timestamptz), public.living_i_cash_walk(uuid, timestamptz), public.living_i_statements_in_review(uuid),
  public.living_i_statement_details(), public.living_i_repayment_limit(), public.living_i_closed_guard(), public.living_cash_position(uuid) from public, anon, authenticated, service_role;
grant execute on function public.living_cash_position(uuid) to authenticated;
commit;
