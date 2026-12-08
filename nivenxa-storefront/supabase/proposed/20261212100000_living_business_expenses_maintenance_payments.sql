-- NIVENXA LIVING: EXPENSE MANAGEMENT, RECOVERY SCHEDULES, RELATIONAL MAINTENANCE, PAYMENTS (v1). PROPOSED, NOT APPLIED to any database.
-- Depends on 20261210100000_living_foundation_identity_regional_ledger.sql and 20261211100000_living_identity_workflows.sql (apply in that order). Additive only: every object is new (prefix biz_).
-- Legacy JSON maintenance/expense data is NOT touched, migrated or corrected here. Historical migration is a separate, approved, reconciled step.
-- ACCOUNTING POLICY IMPLEMENTED (accrual, Model B ledger): expense approval, recognition, payment, recovery billing and collection are SEPARATE events.
--   approval   = authorisation only (no ledger entry)              recognition = Dr expense (or capital asset / prepaid) Cr payable | bank | cash | resident reimbursement payable
--   payment    = Dr payable / reimbursement payable, Cr bank | cash  recovery billing = Dr maintenance receivable, Cr RECOVERY_BILLED (never a second expense)
--   collection = Dr bank | cash, Cr receivable (excess becomes a resident advance)
-- RECOVERY RULES: default one SCHEDULED instalment per cycle (partial unique index, not an inflexible rule: unequal, deferred, additional and several-per-cycle instalments are supported by marking them additional);
--   a draft calculation never consumes an instalment; publication consumes it atomically; published instalments, bills and items are immutable; rescheduling supersedes only UNPUBLISHED instalments and keeps them.
-- Every state-changing operation is a SECURITY DEFINER function with an explicit database-read authorisation check, an empty search_path and (for money) an idempotency key. Clients may only SELECT.
-- Member-facing transparency is provided by security-barrier views that filter by the caller's own membership/flat; the base tables are manager-only.

do $$
begin
  if to_regclass('public.biz_flat_attributes') is null then raise exception 'the identity workflow migration must be applied first'; end if;
  if to_regclass('public.biz_expenses') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Reference data and expense tables ═══
create table public.biz_expense_categories (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid references public.living_apartments (id) on delete restrict,   -- null = system category
  code text not null check (code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  name text not null,
  default_treatment text not null default 'operating' check (default_treatment in ('operating', 'capital', 'prepaid')),
  active boolean not null default true
);
create unique index biz_expense_categories_uk on public.biz_expense_categories (coalesce(apartment_id, '00000000-0000-0000-0000-000000000000'::uuid), code);
insert into public.biz_expense_categories (code, name, default_treatment) values
  ('MAINTENANCE_REPAIR', 'Repairs and maintenance', 'operating'), ('ELECTRICITY', 'Common electricity', 'operating'), ('WATER_SUPPLY', 'Water supply and tankers', 'operating'),
  ('SECURITY', 'Security services', 'operating'), ('HOUSEKEEPING', 'Housekeeping and cleaning', 'operating'), ('LIFT', 'Lift maintenance', 'operating'), ('GARDEN', 'Garden and landscaping', 'operating'),
  ('INSURANCE', 'Insurance', 'prepaid'), ('STATUTORY', 'Statutory and professional fees', 'operating'), ('EVENT', 'Events and festivals', 'operating'),
  ('CAPITAL_ASSET', 'Capital purchase or replacement', 'capital'), ('OTHER', 'Other', 'operating');

create table public.biz_expenses (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  category_code text not null check (category_code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  party_id uuid,
  vendor_name text,                                       -- snapshot of the vendor name (kept even if the vendor record changes)
  description text not null check (length(description) between 1 and 500),
  amount numeric(20, 3) not null check (amount > 0),
  expense_date date not null,
  recognition_date date not null,
  treatment text not null check (treatment in ('operating', 'capital', 'prepaid')),
  funding text not null check (funding in ('payable', 'bank', 'cash', 'resident', 'reserve')),   -- reserve = settled from the bank within the RESERVE (or another) fund
  fund_code text not null default 'OPERATING',
  paid_by_flat_id uuid,                                   -- resident-funded expenses: the flat that paid and is owed reimbursement
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'recognised', 'voided')),
  recovery_decision text not null default 'undecided' check (recovery_decision in ('undecided', 'none', 'recover')),
  created_by uuid not null,
  submitted_by uuid, submitted_at timestamptz,
  approved_by uuid, approved_at timestamptz,
  rejected_by uuid, rejected_at timestamptz, rejected_reason text,
  recognised_txn_id uuid, recognised_at timestamptz,
  void_txn_id uuid, void_reason text, voided_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (party_id, apartment_id) references public.fnd_parties (id, apartment_id) on delete restrict,
  foreign key (paid_by_flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (recognised_txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  foreign key (void_txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  unique (id, apartment_id),
  check (funding <> 'payable' or party_id is not null),
  check ((funding = 'resident') = (paid_by_flat_id is not null)),
  check (status not in ('recognised', 'voided') or recognised_txn_id is not null),
  check (status <> 'voided' or void_txn_id is not null)
);
create index biz_expenses_apartment_idx on public.biz_expenses (apartment_id, status);
create table public.biz_expense_documents (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  expense_id uuid not null,
  storage_path text not null check (length(storage_path) between 1 and 500 and storage_path !~ '\.\.'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type text not null,
  bytes bigint not null check (bytes > 0),
  added_by uuid not null,
  added_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict
);
create table public.biz_expense_payments (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  expense_id uuid not null,
  kind text not null check (kind in ('vendor_payment', 'direct_reimbursement', 'bill_adjustment')),
  amount numeric(20, 3) not null check (amount > 0),
  paid_date date not null,
  txn_id uuid not null,
  idem_key text not null,
  status text not null default 'posted' check (status in ('posted', 'reversed')),
  reversal_txn_id uuid,
  resident_payment_id uuid,
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  foreign key (txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  unique (apartment_id, idem_key),
  check ((status = 'reversed') = (reversal_txn_id is not null))
);

-- ═══ 2. Recovery schedules and instalments ═══
create table public.biz_recovery_schedules (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  expense_id uuid not null,
  total_amount numeric(20, 3) not null check (total_amount > 0),
  allocation_method text not null check (allocation_method in ('equal', 'area')),
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  unique (id, apartment_id)
);
create unique index biz_recovery_one_live_schedule on public.biz_recovery_schedules (expense_id) where status in ('active', 'completed');   -- no duplicate recovery of one expense
create table public.biz_recovery_flat_weights (
  schedule_id uuid not null,
  apartment_id uuid not null,
  flat_id uuid not null,
  weight numeric not null check (weight > 0),
  primary key (schedule_id, flat_id),
  foreign key (schedule_id, apartment_id) references public.biz_recovery_schedules (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create table public.biz_recovery_instalments (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  schedule_id uuid not null,
  seq int not null check (seq > 0),
  cycle_month date not null check (cycle_month = date_trunc('month', cycle_month)::date),
  amount numeric(20, 3) not null check (amount > 0),
  kind text not null default 'scheduled' check (kind in ('scheduled', 'additional')),
  status text not null default 'scheduled' check (status in ('scheduled', 'published', 'superseded', 'cancelled')),
  published_period_id uuid,
  published_txn_id uuid,
  published_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  foreign key (schedule_id, apartment_id) references public.biz_recovery_schedules (id, apartment_id) on delete restrict,
  unique (schedule_id, seq),
  unique (id, apartment_id),
  check ((status = 'published') = (published_at is not null))
);
create unique index biz_recovery_one_scheduled_per_cycle on public.biz_recovery_instalments (schedule_id, cycle_month) where kind = 'scheduled' and status in ('scheduled', 'published');
create index biz_recovery_instalments_cycle_idx on public.biz_recovery_instalments (apartment_id, cycle_month) where status = 'scheduled';

-- ═══ 3. Relational maintenance ═══
create table public.biz_maint_periods (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  seq int not null default 1 check (seq > 0),            -- 1 = the regular period; higher numbers are supplementary billing for the same month
  status text not null default 'draft' check (status in ('draft', 'calculated', 'published', 'collection', 'closed')),
  calc_hash text,
  calculated_at timestamptz,
  published_at timestamptz,
  published_by uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (apartment_id, month, seq),
  unique (id, apartment_id),
  check (status in ('draft') or calc_hash is not null)
);
create table public.biz_maint_charges (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  period_id uuid not null,
  description text not null check (length(description) between 1 and 200),
  method text not null check (method in ('equal', 'fixed', 'area', 'flat_type', 'consumption', 'hybrid')),
  total_amount numeric(20, 3) check (total_amount is null or total_amount > 0),
  params jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict,
  check (method in ('fixed', 'flat_type') or total_amount is not null)
);
create table public.biz_maint_consumption_inputs (
  period_id uuid not null,
  apartment_id uuid not null,
  flat_id uuid not null,
  units numeric not null check (units >= 0),
  primary key (period_id, flat_id),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create table public.biz_maint_bills (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  period_id uuid not null,
  flat_id uuid not null,
  total numeric(20, 3) not null default 0 check (total >= 0),
  status text not null default 'draft' check (status in ('draft', 'published')),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  unique (period_id, flat_id),
  unique (id, apartment_id)
);
create table public.biz_maint_bill_items (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  bill_id uuid not null,
  kind text not null check (kind in ('regular', 'recovery')),
  description text not null,
  amount numeric(20, 3) not null check (amount > 0),
  charge_id uuid references public.biz_maint_charges (id) on delete restrict,
  instalment_id uuid references public.biz_recovery_instalments (id) on delete restrict,
  inputs jsonb not null,                                   -- the calculation inputs and the interpretation at the time (method, parameters, weight, share) are kept with the bill
  foreign key (bill_id, apartment_id) references public.biz_maint_bills (id, apartment_id) on delete restrict,
  check ((kind = 'recovery') = (instalment_id is not null))
);
create index biz_maint_bill_items_bill_idx on public.biz_maint_bill_items (bill_id);
create table public.biz_maint_publications (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  period_id uuid not null,
  idem_key text not null,
  regular_txn_id uuid,
  recovery_txn_id uuid,
  total_billed numeric(20, 3) not null,
  instalments_consumed int not null,
  published_by uuid not null,
  published_at timestamptz not null default now(),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict,
  unique (apartment_id, idem_key),
  unique (period_id)
);
create table public.biz_maint_adjustments (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  period_id uuid not null,
  flat_id uuid not null,
  direction text not null check (direction in ('charge', 'credit')),
  amount numeric(20, 3) not null check (amount > 0),
  reason text not null check (length(reason) >= 3),
  txn_id uuid not null,
  idem_key text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  unique (apartment_id, idem_key)
);

-- ═══ 4. Payments, advances, allocations ═══
create table public.biz_resident_payments (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  flat_id uuid not null,
  amount numeric(20, 3) not null check (amount > 0),
  paid_date date not null,
  method text not null check (method in ('bank_transfer', 'cash', 'cheque', 'upi', 'other', 'advance', 'reimbursement_adjustment')),
  confirmation text not null check (confirmation in ('manager_confirmed_bank_statement', 'manager_confirmed_cash_receipt', 'manager_confirmed_cheque_cleared', 'internal_adjustment')),   -- a screenshot or an app launch is never proof
  reference text check (reference is null or length(reference) <= 40),
  txn_id uuid not null,
  idem_key text not null,
  status text not null default 'posted' check (status in ('posted', 'reversed')),
  reversal_txn_id uuid,
  unallocated numeric(20, 3) not null default 0 check (unallocated >= 0),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  unique (apartment_id, idem_key),
  unique (id, apartment_id),
  check ((status = 'reversed') = (reversal_txn_id is not null))
);
alter table public.biz_expense_payments add constraint biz_expense_payments_rp_fk foreign key (resident_payment_id, apartment_id) references public.biz_resident_payments (id, apartment_id) on delete restrict;
create table public.biz_payment_allocations (
  id bigint generated always as identity primary key,
  apartment_id uuid not null,
  payment_id uuid not null,
  bill_id uuid not null,
  amount numeric(20, 3) not null check (amount > 0),
  foreign key (payment_id, apartment_id) references public.biz_resident_payments (id, apartment_id) on delete restrict,
  foreign key (bill_id, apartment_id) references public.biz_maint_bills (id, apartment_id) on delete restrict
);

-- ═══ 5. Internal helpers (never callable by clients) ═══
create function public.biz_i_digits(p_apartment uuid, p_date date) returns int language plpgsql stable security definer set search_path = '' as $$
declare v_set public.fnd_apartment_settings; v int;
begin
  v_set := public.fnd_settings_on(p_apartment, p_date);
  if v_set.id is null then raise exception 'no regional configuration is effective on %', p_date using errcode = '55000'; end if;
  select minor_unit_digits into v from public.fnd_currencies where code = v_set.currency_code;
  return v;
end $$;

-- Exact apportionment (largest remainder): the parts add up to the total to the last minor unit, deterministically (ties go to the earlier position).
create function public.biz_i_apportion(p_total numeric, p_weights numeric[], p_digits int) returns numeric[] language plpgsql immutable set search_path = '' as $$
declare n int := coalesce(array_length(p_weights, 1), 0); u numeric := power(10::numeric, p_digits); tu numeric := round(p_total * u); sw numeric := 0; i int; fl numeric[] := '{}'; fr numeric[] := '{}'; used numeric := 0; rem int; idx int; best numeric; res numeric[] := '{}';
begin
  if n = 0 then raise exception 'no weights' using errcode = '22023'; end if;
  for i in 1..n loop
    if p_weights[i] is null or p_weights[i] < 0 then raise exception 'invalid weight' using errcode = '22023'; end if;
    sw := sw + p_weights[i];
  end loop;
  if sw <= 0 then raise exception 'the weights must have a positive sum' using errcode = '22023'; end if;
  for i in 1..n loop fl[i] := floor(tu * p_weights[i] / sw); fr[i] := (tu * p_weights[i] / sw) - fl[i]; used := used + fl[i]; end loop;
  rem := (tu - used)::int;
  while rem > 0 loop
    best := -1; idx := 0;
    for i in 1..n loop if fr[i] > best then best := fr[i]; idx := i; end if; end loop;
    fl[idx] := fl[idx] + 1; fr[idx] := -1; rem := rem - 1;
  end loop;
  for i in 1..n loop res[i] := fl[i] / u; end loop;
  return res;
end $$;

create function public.biz_i_balance(p_apartment uuid, p_flat uuid, p_account text) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id
   where e.apartment_id = p_apartment and e.flat_id = p_flat and a.code = p_account
$$;

-- one extra set of ledger accounts is not needed: every account used here exists in the foundation chart of accounts

create function public.biz_i_hash_period(p_period uuid) returns text language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(string_agg(format('%s|%s|%s|%s|%s', b.flat_id, i.kind, i.amount, coalesce(i.instalment_id::text, ''), coalesce(i.charge_id::text, '')), ';'
         order by b.flat_id, i.kind, i.charge_id nulls first, i.instalment_id nulls first, i.amount), ''), 'UTF8')), 'hex')
    from public.biz_maint_bills b join public.biz_maint_bill_items i on i.bill_id = b.id where b.period_id = p_period
$$;

create function public.biz_i_check_schedule(p_schedule uuid) returns void language plpgsql security definer set search_path = '' as $$
declare s public.biz_recovery_schedules; v_sum numeric; v_exp numeric;
begin
  select * into s from public.biz_recovery_schedules where id = p_schedule;
  if s.id is null or s.status = 'cancelled' then return; end if;
  select coalesce(sum(amount), 0) into v_sum from public.biz_recovery_instalments where schedule_id = s.id and status in ('scheduled', 'published');
  if v_sum <> s.total_amount then raise exception 'the instalments (%) do not add up to the schedule total (%)', v_sum, s.total_amount using errcode = '23514'; end if;
  select amount into v_exp from public.biz_expenses where id = s.expense_id;
  if s.total_amount > v_exp then raise exception 'a schedule cannot recover more than the expense (% > %)', s.total_amount, v_exp using errcode = '23514'; end if;
end $$;
create function public.biz_i_trg_check_schedule() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'biz_recovery_schedules' then perform public.biz_i_check_schedule(new.id); else perform public.biz_i_check_schedule(new.schedule_id); end if;
  return null;
end $$;
create constraint trigger biz_instalments_sum after insert or update on public.biz_recovery_instalments deferrable initially deferred for each row execute function public.biz_i_trg_check_schedule();
create constraint trigger biz_schedules_sum after insert or update of total_amount, status on public.biz_recovery_schedules deferrable initially deferred for each row execute function public.biz_i_trg_check_schedule();

-- ═══ 6. Immutability guards (hold even if a function is wrong) ═══
create function public.biz_i_guard_instalment() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'recovery instalments are never deleted (supersede or cancel them)' using errcode = '55000'; end if;
  if new.schedule_id is distinct from old.schedule_id or new.seq is distinct from old.seq or new.cycle_month is distinct from old.cycle_month or new.amount is distinct from old.amount or new.kind is distinct from old.kind or new.apartment_id is distinct from old.apartment_id then
    raise exception 'an instalment''s schedule, number, cycle, amount and kind cannot change (supersede it with a new instalment)' using errcode = '55000'; end if;
  if old.status = 'published' then
    if new.status is distinct from 'published' or new.published_period_id is distinct from old.published_period_id or new.published_txn_id is distinct from old.published_txn_id or new.published_at is distinct from old.published_at then
      raise exception 'a published instalment is immutable' using errcode = '55000'; end if;
  elsif old.status in ('superseded', 'cancelled') and new.status is distinct from old.status then raise exception 'a % instalment cannot be reopened', old.status using errcode = '55000';
  end if;
  return new;
end $$;
create trigger biz_instalment_guard before update or delete on public.biz_recovery_instalments for each row execute function public.biz_i_guard_instalment();
create trigger biz_instalment_no_truncate before truncate on public.biz_recovery_instalments for each statement execute function public.biz_i_guard_instalment();

create function public.biz_i_guard_period() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'maintenance periods are never deleted' using errcode = '55000'; end if;
  if new.apartment_id is distinct from old.apartment_id or new.month is distinct from old.month or new.seq is distinct from old.seq then raise exception 'a period''s apartment, month and number cannot change' using errcode = '55000'; end if;
  if new.status is distinct from old.status and not ((old.status, new.status) in (('draft', 'calculated'), ('calculated', 'draft'), ('calculated', 'published'), ('published', 'collection'), ('collection', 'closed'), ('published', 'closed'))) then
    raise exception 'a maintenance period cannot move from % to %', old.status, new.status using errcode = '55000'; end if;
  if old.status in ('published', 'collection', 'closed') and (new.calc_hash is distinct from old.calc_hash or new.published_at is distinct from old.published_at) then raise exception 'a published period is immutable' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_period_guard before update or delete on public.biz_maint_periods for each row execute function public.biz_i_guard_period();

create function public.biz_i_guard_published_children() returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_period uuid; v_status text;
begin
  if tg_table_name = 'biz_maint_bills' then v_period := coalesce(new.period_id, old.period_id);
  elsif tg_table_name = 'biz_maint_bill_items' then select period_id into v_period from public.biz_maint_bills where id = coalesce(new.bill_id, old.bill_id);
  else v_period := coalesce(new.period_id, old.period_id); end if;
  select status into v_status from public.biz_maint_periods where id = v_period;
  if v_status in ('published', 'collection', 'closed') then raise exception 'a published period''s bills, items, charges and inputs are immutable' using errcode = '55000'; end if;
  return coalesce(new, old);
end $$;
create trigger biz_bills_guard before insert or update or delete on public.biz_maint_bills for each row execute function public.biz_i_guard_published_children();
create trigger biz_items_guard before insert or update or delete on public.biz_maint_bill_items for each row execute function public.biz_i_guard_published_children();
create trigger biz_charges_guard before insert or update or delete on public.biz_maint_charges for each row execute function public.biz_i_guard_published_children();
create trigger biz_consumption_guard before insert or update or delete on public.biz_maint_consumption_inputs for each row execute function public.biz_i_guard_published_children();

create function public.biz_i_forbid_change() returns trigger language plpgsql security invoker set search_path = '' as $$
begin raise exception '% is append-only', tg_table_name using errcode = '55000'; end $$;
create trigger biz_publications_immutable before update or delete on public.biz_maint_publications for each row execute function public.biz_i_forbid_change();
create trigger biz_adjustments_immutable before update or delete on public.biz_maint_adjustments for each row execute function public.biz_i_forbid_change();
create trigger biz_allocations_immutable before update or delete on public.biz_payment_allocations for each row execute function public.biz_i_forbid_change();
create trigger biz_documents_immutable before update or delete on public.biz_expense_documents for each row execute function public.biz_i_forbid_change();

-- ═══ 7. Expense workflow ═══
create function public.biz_add_category(p_apartment uuid, p_code text, p_name text, p_default_treatment text default 'operating') returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.biz_expense_categories where apartment_id is null and code = p_code) then raise exception 'that code belongs to a system category' using errcode = '23505'; end if;
  insert into public.biz_expense_categories (apartment_id, code, name, default_treatment) values (p_apartment, p_code, p_name, p_default_treatment) returning id into v;
  perform public.fnd_audit(p_apartment, 'category_added', 'expense_category', v::text, jsonb_build_object('code', p_code));
  return v;
end $$;

create function public.biz_create_expense(p_apartment uuid, p_category text, p_party uuid, p_vendor_name text, p_description text, p_amount numeric, p_expense_date date, p_recognition_date date,
                                          p_treatment text, p_funding text, p_paid_by_flat uuid default null, p_fund text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v uuid; v_treat text; v_fund text; v_vendor text; v_digits int;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if public.fnd_can_post(p_apartment) then null;
  elsif p_funding = 'resident' and p_paid_by_flat is not null and p_paid_by_flat in (select public.fnd_my_flat_ids(p_apartment)) then null;   -- a resident may submit a claim only for money they paid for their OWN flat
  else raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.biz_expense_categories where code = p_category and active and (apartment_id is null or apartment_id = p_apartment)) then raise exception 'unknown expense category %', p_category using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be greater than zero' using errcode = '22023'; end if;
  v_digits := public.biz_i_digits(p_apartment, p_recognition_date);
  if p_amount <> round(p_amount, v_digits) then raise exception 'the amount has more decimals than the currency allows' using errcode = '22023'; end if;
  v_treat := coalesce(p_treatment, (select default_treatment from public.biz_expense_categories where code = p_category and (apartment_id = p_apartment or apartment_id is null) order by apartment_id nulls last limit 1));
  v_fund := case when p_funding = 'reserve' then 'RESERVE' else coalesce(p_fund, 'OPERATING') end;
  if not exists (select 1 from public.fnd_funds where apartment_id = p_apartment and code = v_fund) then raise exception 'unknown fund %', v_fund using errcode = '22023'; end if;
  if p_funding = 'payable' and p_party is null then raise exception 'a vendor is required for an unpaid invoice' using errcode = '22023'; end if;
  if p_party is not null then select name into v_vendor from public.fnd_parties where id = p_party and apartment_id = p_apartment; if v_vendor is null then raise exception 'that vendor is not in this apartment' using errcode = '22023'; end if; end if;
  insert into public.biz_expenses (apartment_id, category_code, party_id, vendor_name, description, amount, expense_date, recognition_date, treatment, funding, fund_code, paid_by_flat_id, created_by)
  values (p_apartment, p_category, p_party, coalesce(v_vendor, p_vendor_name), p_description, p_amount, p_expense_date, p_recognition_date, v_treat, p_funding, v_fund, p_paid_by_flat, v_uid) returning id into v;
  perform public.fnd_audit(p_apartment, 'expense_created', 'expense', v::text, jsonb_build_object('amount', p_amount, 'category', p_category, 'funding', p_funding));
  return v;
end $$;

create function public.biz_add_expense_document(p_expense uuid, p_path text, p_sha256 text, p_mime text, p_bytes bigint) returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v uuid;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (public.fnd_can_post(e.apartment_id) or e.created_by = auth.uid()) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.biz_expense_documents (apartment_id, expense_id, storage_path, sha256, mime_type, bytes, added_by) values (e.apartment_id, e.id, p_path, p_sha256, p_mime, p_bytes, auth.uid()) returning id into v;
  perform public.fnd_audit(e.apartment_id, 'expense_document_added', 'expense', e.id::text, jsonb_build_object('sha256', p_sha256));
  return v;
end $$;

create function public.biz_submit_expense(p_expense uuid) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (e.created_by = auth.uid() or public.fnd_can_post(e.apartment_id)) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'draft' then raise exception 'only a draft can be submitted' using errcode = '55000'; end if;
  update public.biz_expenses set status = 'submitted', submitted_by = auth.uid(), submitted_at = now() where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'expense_submitted', 'expense', e.id::text, '{}'::jsonb);
end $$;

-- Recovery treatment is an explicit decision, never a default: 'none' (the apartment bears it) or 'recover' (a schedule follows).
create function public.biz_decide_recovery(p_expense uuid, p_decision text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_decision not in ('none', 'recover') then raise exception 'the decision must be none or recover' using errcode = '22023'; end if;
  if e.status in ('rejected', 'voided') then raise exception 'the expense is %', e.status using errcode = '55000'; end if;
  if e.recovery_decision = p_decision then return; end if;
  if exists (select 1 from public.biz_recovery_schedules where expense_id = e.id and status in ('active', 'completed')) then raise exception 'a recovery schedule exists; cancel or complete it first' using errcode = '55000'; end if;
  if e.status = 'recognised' and e.recovery_decision <> 'undecided' then raise exception 'the recovery decision of a recognised expense cannot be changed' using errcode = '55000'; end if;
  update public.biz_expenses set recovery_decision = p_decision where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'recovery_decided', 'expense', e.id::text, jsonb_build_object('decision', p_decision));
end $$;

create function public.biz_approve_expense(p_expense uuid) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_posters int;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'submitted' then raise exception 'only a submitted expense can be approved' using errcode = '55000'; end if;
  if e.recovery_decision = 'undecided' then raise exception 'an explicit recovery treatment (none or recover) is required before approval' using errcode = '55000'; end if;
  -- separation of duties: the submitter cannot approve their own expense, unless they are the ONLY person who can post for this apartment
  select count(distinct m.user_id) into v_posters from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id where r.apartment_id = e.apartment_id and r.role in ('admin', 'treasurer') and r.valid_during @> current_date and m.status = 'active';
  if e.submitted_by = auth.uid() and v_posters > 1 then raise exception 'an expense cannot be approved by the person who submitted it' using errcode = '42501'; end if;
  update public.biz_expenses set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'expense_approved', 'expense', e.id::text, '{}'::jsonb);
end $$;

create function public.biz_reject_expense(p_expense uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status not in ('submitted', 'approved') then raise exception 'only a submitted or approved expense can be rejected (a recognised one is voided)' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  update public.biz_expenses set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(), rejected_reason = p_reason where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'expense_rejected', 'expense', e.id::text, jsonb_build_object('reason', p_reason));
end $$;

-- Recognition posts the ledger entry. Idempotent (the key is derived from the expense); an expense is recognised at most once.
create function public.biz_recognise_expense(p_expense uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_debit text; v_credit text; v_kind text; r jsonb;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status = 'recognised' then return jsonb_build_object('txn_id', e.recognised_txn_id, 'replayed', true); end if;
  if e.status <> 'approved' then raise exception 'only an approved expense can be recognised' using errcode = '55000'; end if;
  if e.recovery_decision = 'undecided' then raise exception 'an explicit recovery treatment is required' using errcode = '55000'; end if;
  v_debit := case e.treatment when 'operating' then 'EXPENSE' when 'capital' then 'FIXED_ASSET' else 'PREPAID_EXPENSE' end;
  v_credit := case e.funding when 'payable' then 'VENDOR_PAYABLE' when 'resident' then 'REIMBURSEMENT_PAYABLE' when 'cash' then 'CASH' else 'BANK' end;
  v_kind := case e.treatment when 'capital' then 'capital_expenditure' when 'prepaid' then 'prepaid_payment' else (case when e.funding in ('payable', 'resident') then 'expense_recognition' else 'expense_payment' end) end;
  r := public.fnd_post_transaction(e.apartment_id, 'biz:exp:' || e.id || ':recognise', e.recognition_date, v_kind, left(e.description, 200), 'expense', e.id,
        jsonb_build_array(jsonb_build_object('account', v_debit, 'fund', e.fund_code, 'side', 'debit', 'amount', e.amount, 'category', e.category_code, 'party', e.party_id),
                          jsonb_build_object('account', v_credit, 'fund', e.fund_code, 'side', 'credit', 'amount', e.amount, 'party', e.party_id, 'flat', e.paid_by_flat_id)));
  update public.biz_expenses set status = 'recognised', recognised_txn_id = (r->>'txn_id')::uuid, recognised_at = now() where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'expense_recognised', 'expense', e.id::text, jsonb_build_object('txn', r->>'txn_id'));
  return r;
end $$;

-- Void a RECOGNISED expense by reversing its ledger entry. Refused while any payment is live or any recovery instalment has been published (reverse those first, with their own audit trail).
create function public.biz_void_expense(p_expense uuid, p_reason text, p_date date default current_date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; r jsonb;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status = 'voided' then return jsonb_build_object('txn_id', e.void_txn_id, 'replayed', true); end if;
  if e.status <> 'recognised' then raise exception 'only a recognised expense can be voided' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_expense_payments where expense_id = e.id and status = 'posted') then raise exception 'reverse the payments of this expense first' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_recovery_instalments i join public.biz_recovery_schedules s on s.id = i.schedule_id where s.expense_id = e.id and i.status = 'published') then raise exception 'recovery has already been billed; correct it with an adjustment instead' using errcode = '55000'; end if;
  r := public.fnd_post_reversal(e.apartment_id, 'biz:exp:' || e.id || ':void', e.recognised_txn_id, p_date, p_reason);
  update public.biz_recovery_schedules set status = 'cancelled' where expense_id = e.id and status = 'active';
  update public.biz_recovery_instalments set status = 'cancelled' where status = 'scheduled' and schedule_id in (select id from public.biz_recovery_schedules where expense_id = e.id);
  update public.biz_expenses set status = 'voided', void_txn_id = (r->>'txn_id')::uuid, void_reason = p_reason, voided_at = now() where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'expense_voided', 'expense', e.id::text, jsonb_build_object('reason', p_reason));
  return r;
end $$;

-- ═══ 8. Expense payments and reimbursements ═══
create function public.biz_i_expense_paid(p_expense uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0) from public.biz_expense_payments where expense_id = p_expense and status = 'posted'
$$;

create function public.biz_pay_expense(p_expense uuid, p_key text, p_date date, p_amount numeric, p_from text default 'BANK') returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; r jsonb; v_old public.biz_expense_payments; v_pid uuid; v_debit text; v_kind text;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_from not in ('BANK', 'CASH') then raise exception 'payments come from BANK or CASH' using errcode = '22023'; end if;
  select * into v_old from public.biz_expense_payments where apartment_id = e.apartment_id and idem_key = p_key;
  if v_old.id is not null then
    if v_old.expense_id = e.id and v_old.amount = p_amount and v_old.paid_date = p_date then return jsonb_build_object('payment_id', v_old.id, 'txn_id', v_old.txn_id, 'replayed', true); end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  if e.status <> 'recognised' then raise exception 'only a recognised expense can be paid' using errcode = '55000'; end if;
  if e.funding not in ('payable', 'resident') then raise exception 'this expense was settled when it was recognised' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || e.apartment_id::text, 0));
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be greater than zero' using errcode = '22023'; end if;
  if public.biz_i_expense_paid(e.id) + p_amount > e.amount then raise exception 'payments would exceed the expense (paid % of %)', public.biz_i_expense_paid(e.id), e.amount using errcode = '23514'; end if;
  v_debit := case e.funding when 'payable' then 'VENDOR_PAYABLE' else 'REIMBURSEMENT_PAYABLE' end;
  v_kind := case e.funding when 'payable' then 'vendor_payment' else 'direct_reimbursement' end;
  r := public.fnd_post_transaction(e.apartment_id, 'biz:exp:' || e.id || ':pay:' || p_key, p_date, case e.funding when 'payable' then 'expense_payment' else 'reimbursement' end, left(e.description, 200), 'expense_payment', e.id,
        jsonb_build_array(jsonb_build_object('account', v_debit, 'fund', e.fund_code, 'side', 'debit', 'amount', p_amount, 'party', e.party_id, 'flat', e.paid_by_flat_id),
                          jsonb_build_object('account', p_from, 'fund', e.fund_code, 'side', 'credit', 'amount', p_amount)));
  insert into public.biz_expense_payments (apartment_id, expense_id, kind, amount, paid_date, txn_id, idem_key, recorded_by) values (e.apartment_id, e.id, v_kind, p_amount, p_date, (r->>'txn_id')::uuid, p_key, auth.uid()) returning id into v_pid;
  perform public.fnd_audit(e.apartment_id, 'expense_paid', 'expense', e.id::text, jsonb_build_object('amount', p_amount, 'payment', v_pid));
  return jsonb_build_object('payment_id', v_pid, 'txn_id', r->>'txn_id', 'replayed', false);
end $$;

-- FIFO allocation of an amount to the flat's oldest published, still-outstanding bills; returns the part that could not be allocated to a bill.
create function public.biz_i_allocate(p_apartment uuid, p_payment uuid, p_flat uuid, p_amount numeric) returns numeric language plpgsql security definer set search_path = '' as $$
declare b record; v_left numeric := p_amount; v_take numeric;
begin
  for b in select bl.id, bl.total - coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = bl.id and rp.status = 'posted'), 0) as outstanding
             from public.biz_maint_bills bl join public.biz_maint_periods pr on pr.id = bl.period_id
            where bl.apartment_id = p_apartment and bl.flat_id = p_flat and bl.status = 'published' order by pr.month, pr.seq, bl.id loop
    exit when v_left <= 0;
    continue when b.outstanding <= 0;
    v_take := least(v_left, b.outstanding);
    insert into public.biz_payment_allocations (apartment_id, payment_id, bill_id, amount) values (p_apartment, p_payment, b.id, v_take);
    v_left := v_left - v_take;
  end loop;
  return v_left;
end $$;

-- A reimbursement adjusted against the resident's monthly bills (instead of paying cash): Dr reimbursement payable, Cr maintenance receivable of that flat.
create function public.biz_apply_reimbursement_to_bill(p_expense uuid, p_key text, p_date date, p_amount numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; r jsonb; v_old public.biz_expense_payments; v_rp uuid; v_pid uuid; v_due numeric; v_left numeric;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_old from public.biz_expense_payments where apartment_id = e.apartment_id and idem_key = p_key;
  if v_old.id is not null then
    if v_old.expense_id = e.id and v_old.amount = p_amount and v_old.paid_date = p_date then return jsonb_build_object('payment_id', v_old.id, 'txn_id', v_old.txn_id, 'replayed', true); end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  if e.status <> 'recognised' or e.funding <> 'resident' then raise exception 'only a recognised resident-funded expense can be reimbursed' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || e.apartment_id::text, 0));
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be greater than zero' using errcode = '22023'; end if;
  if public.biz_i_expense_paid(e.id) + p_amount > e.amount then raise exception 'reimbursement would exceed the expense' using errcode = '23514'; end if;
  v_due := public.biz_i_balance(e.apartment_id, e.paid_by_flat_id, 'MAINT_RECEIVABLE');
  if p_amount > greatest(v_due, 0) then raise exception 'the flat owes only % against bills; pay the rest directly', greatest(v_due, 0) using errcode = '23514'; end if;
  r := public.fnd_post_transaction(e.apartment_id, 'biz:exp:' || e.id || ':adj:' || p_key, p_date, 'reimbursement', 'Reimbursement adjusted against bills', 'expense_payment', e.id,
        jsonb_build_array(jsonb_build_object('account', 'REIMBURSEMENT_PAYABLE', 'fund', e.fund_code, 'side', 'debit', 'amount', p_amount, 'flat', e.paid_by_flat_id),
                          jsonb_build_object('account', 'MAINT_RECEIVABLE', 'fund', e.fund_code, 'side', 'credit', 'amount', p_amount, 'flat', e.paid_by_flat_id)));
  insert into public.biz_resident_payments (apartment_id, flat_id, amount, paid_date, method, confirmation, txn_id, idem_key, recorded_by) values (e.apartment_id, e.paid_by_flat_id, p_amount, p_date, 'reimbursement_adjustment', 'internal_adjustment', (r->>'txn_id')::uuid, 'rp:' || p_key, auth.uid()) returning id into v_rp;
  v_left := public.biz_i_allocate(e.apartment_id, v_rp, e.paid_by_flat_id, p_amount);
  update public.biz_resident_payments set unallocated = v_left where id = v_rp;
  insert into public.biz_expense_payments (apartment_id, expense_id, kind, amount, paid_date, txn_id, idem_key, resident_payment_id, recorded_by) values (e.apartment_id, e.id, 'bill_adjustment', p_amount, p_date, (r->>'txn_id')::uuid, p_key, v_rp, auth.uid()) returning id into v_pid;
  perform public.fnd_audit(e.apartment_id, 'reimbursement_adjusted', 'expense', e.id::text, jsonb_build_object('amount', p_amount, 'payment', v_pid));
  return jsonb_build_object('payment_id', v_pid, 'txn_id', r->>'txn_id', 'replayed', false);
end $$;

create function public.biz_reverse_expense_payment(p_payment uuid, p_key text, p_reason text, p_date date default current_date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_expense_payments; r jsonb;
begin
  select * into p from public.biz_expense_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status = 'reversed' then return jsonb_build_object('txn_id', p.reversal_txn_id, 'replayed', true); end if;
  r := public.fnd_post_reversal(p.apartment_id, 'biz:exppayrev:' || p_key, p.txn_id, p_date, p_reason);
  update public.biz_expense_payments set status = 'reversed', reversal_txn_id = (r->>'txn_id')::uuid where id = p.id;
  if p.resident_payment_id is not null then update public.biz_resident_payments set status = 'reversed', reversal_txn_id = (r->>'txn_id')::uuid where id = p.resident_payment_id; end if;
  perform public.fnd_audit(p.apartment_id, 'expense_payment_reversed', 'expense_payment', p.id::text, jsonb_build_object('reason', p_reason));
  return r;
end $$;

-- ═══ 9. Recovery schedules ═══
create function public.biz_i_billable_flats(p_apartment uuid, p_exempt uuid[]) returns table (flat_id uuid, area numeric) language sql stable security definer set search_path = '' as $$
  select f.id, f.sq_ft from public.living_flats f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null and not (f.id = any (coalesce(p_exempt, '{}'))) order by f.flat_no, f.id
$$;

-- Creates the schedule of ONE recognised expense that was decided 'recover'. Equal instalments over p_months starting at p_first_cycle, OR explicit instalments [{"cycle_month":"2027-01-01","amount":5000,"kind":"scheduled"}].
-- The total may be less than the expense (the rest is borne by the apartment); it can never exceed it. A second schedule for the same expense is refused (no duplicate recovery).
create function public.biz_create_recovery_schedule(p_expense uuid, p_instalments jsonb default null, p_months int default null, p_first_cycle date default null, p_allocation text default 'equal', p_exempt_flats uuid[] default '{}', p_total numeric default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_sched uuid; v_digits int; v_total numeric; v_amts numeric[]; i int := 0; it jsonb; f record; v_first date;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'recognised' then raise exception 'recovery can be scheduled only for a recognised expense' using errcode = '55000'; end if;
  if e.recovery_decision <> 'recover' then raise exception 'the recovery decision for this expense is %', e.recovery_decision using errcode = '55000'; end if;
  if exists (select 1 from public.biz_recovery_schedules where expense_id = e.id and status in ('active', 'completed')) then raise exception 'this expense already has a recovery schedule' using errcode = '23505'; end if;
  if p_allocation not in ('equal', 'area') then raise exception 'allocation must be equal or area' using errcode = '22023'; end if;
  v_digits := public.biz_i_digits(e.apartment_id, e.recognition_date);
  if p_instalments is not null then
    if jsonb_typeof(p_instalments) <> 'array' or jsonb_array_length(p_instalments) = 0 then raise exception 'instalments must be a non-empty array' using errcode = '22023'; end if;
    select sum((x->>'amount')::numeric) into v_total from jsonb_array_elements(p_instalments) x;
  else
    if p_months is null or p_months < 1 or p_months > 120 or p_first_cycle is null then raise exception 'months (1-120) and the first cycle are required' using errcode = '22023'; end if;
    v_total := coalesce(p_total, e.amount);
  end if;
  if v_total <= 0 or v_total > e.amount then raise exception 'the recovery total must be greater than zero and not more than the expense' using errcode = '23514'; end if;
  insert into public.biz_recovery_schedules (apartment_id, expense_id, total_amount, allocation_method, created_by) values (e.apartment_id, e.id, v_total, p_allocation, auth.uid()) returning id into v_sched;
  for f in select * from public.biz_i_billable_flats(e.apartment_id, p_exempt_flats) loop
    if p_allocation = 'area' and f.area is null then raise exception 'flat % has no area; area-based recovery needs every flat''s area', f.flat_id using errcode = '22023'; end if;
    insert into public.biz_recovery_flat_weights (schedule_id, apartment_id, flat_id, weight) values (v_sched, e.apartment_id, f.flat_id, case p_allocation when 'area' then f.area else 1 end);
  end loop;
  if not exists (select 1 from public.biz_recovery_flat_weights where schedule_id = v_sched) then raise exception 'no billable flats' using errcode = '22023'; end if;
  if p_instalments is not null then
    for it in select value from jsonb_array_elements(p_instalments) loop
      i := i + 1;
      if (it->>'amount')::numeric <> round((it->>'amount')::numeric, v_digits) then raise exception 'instalment % has more decimals than the currency allows', i using errcode = '22023'; end if;
      insert into public.biz_recovery_instalments (apartment_id, schedule_id, seq, cycle_month, amount, kind) values (e.apartment_id, v_sched, i, date_trunc('month', (it->>'cycle_month')::date)::date, (it->>'amount')::numeric, coalesce(it->>'kind', 'scheduled'));
    end loop;
  else
    v_amts := public.biz_i_apportion(v_total, array_fill(1::numeric, array[p_months]), v_digits);
    v_first := date_trunc('month', p_first_cycle)::date;
    for i in 1..p_months loop
      insert into public.biz_recovery_instalments (apartment_id, schedule_id, seq, cycle_month, amount) values (e.apartment_id, v_sched, i, (v_first + make_interval(months => i - 1))::date, v_amts[i]);
    end loop;
  end if;
  perform public.fnd_audit(e.apartment_id, 'recovery_scheduled', 'recovery_schedule', v_sched::text, jsonb_build_object('expense', e.id, 'total', v_total));
  return v_sched;
end $$;

-- Reschedules the UNPUBLISHED part: every scheduled instalment is superseded (kept, never deleted) and replaced by the given ones, which must add up to the unrecovered balance of the schedule.
-- A period that was already calculated with the old instalments is returned to draft so it must be recalculated.
create function public.biz_reschedule_recovery(p_schedule uuid, p_instalments jsonb, p_reason text) returns int language plpgsql security definer set search_path = '' as $$
declare s public.biz_recovery_schedules; v_digits int; v_pub numeric; v_new numeric; it jsonb; v_seq int; n int := 0;
begin
  select * into s from public.biz_recovery_schedules where id = p_schedule for update;
  if s.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(s.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if s.status <> 'active' then raise exception 'the schedule is %', s.status using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if jsonb_typeof(p_instalments) <> 'array' or jsonb_array_length(p_instalments) = 0 then raise exception 'instalments must be a non-empty array' using errcode = '22023'; end if;
  v_digits := public.biz_i_digits(s.apartment_id, current_date);
  select coalesce(sum(amount), 0) into v_pub from public.biz_recovery_instalments where schedule_id = s.id and status = 'published';
  select sum((x->>'amount')::numeric) into v_new from jsonb_array_elements(p_instalments) x;
  if v_new <> s.total_amount - v_pub then raise exception 'the new instalments (%) must equal the unrecovered balance (%)', v_new, s.total_amount - v_pub using errcode = '23514'; end if;
  select coalesce(max(seq), 0) into v_seq from public.biz_recovery_instalments where schedule_id = s.id;
  update public.biz_recovery_instalments set status = 'superseded', note = coalesce(note || '; ', '') || 'rescheduled: ' || p_reason where schedule_id = s.id and status = 'scheduled';
  for it in select value from jsonb_array_elements(p_instalments) loop
    v_seq := v_seq + 1; n := n + 1;
    if (it->>'amount')::numeric <> round((it->>'amount')::numeric, v_digits) then raise exception 'an instalment has more decimals than the currency allows' using errcode = '22023'; end if;
    if date_trunc('month', (it->>'cycle_month')::date)::date < (select coalesce(max(cycle_month), date '0001-01-01') from public.biz_recovery_instalments where schedule_id = s.id and status = 'published') then
      raise exception 'a rescheduled instalment cannot fall before an already published cycle' using errcode = '22023'; end if;
    insert into public.biz_recovery_instalments (apartment_id, schedule_id, seq, cycle_month, amount, kind, note) values (s.apartment_id, s.id, v_seq, date_trunc('month', (it->>'cycle_month')::date)::date, (it->>'amount')::numeric, coalesce(it->>'kind', 'scheduled'), 'rescheduled: ' || p_reason);
  end loop;
  update public.biz_maint_periods set status = 'draft' where apartment_id = s.apartment_id and status = 'calculated';
  perform public.fnd_audit(s.apartment_id, 'recovery_rescheduled', 'recovery_schedule', s.id::text, jsonb_build_object('reason', p_reason, 'instalments', n));
  return n;
end $$;

-- Additional approved recovery: raises the schedule total (still never above the expense) with a new 'additional' instalment.
create function public.biz_add_recovery_topup(p_schedule uuid, p_cycle date, p_amount numeric, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare s public.biz_recovery_schedules; v_seq int;
begin
  select * into s from public.biz_recovery_schedules where id = p_schedule for update;
  if s.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(s.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if s.status = 'cancelled' then raise exception 'the schedule is cancelled' using errcode = '55000'; end if;
  if p_amount is null or p_amount <= 0 or p_reason is null or length(trim(p_reason)) < 3 then raise exception 'an amount and a reason are required' using errcode = '22023'; end if;
  select coalesce(max(seq), 0) + 1 into v_seq from public.biz_recovery_instalments where schedule_id = s.id;
  update public.biz_recovery_schedules set total_amount = total_amount + p_amount, status = 'active' where id = s.id;
  insert into public.biz_recovery_instalments (apartment_id, schedule_id, seq, cycle_month, amount, kind, note) values (s.apartment_id, s.id, v_seq, date_trunc('month', p_cycle)::date, p_amount, 'additional', 'additional approved recovery: ' || p_reason);
  update public.biz_maint_periods set status = 'draft' where apartment_id = s.apartment_id and status = 'calculated';
  perform public.fnd_audit(s.apartment_id, 'recovery_topup', 'recovery_schedule', s.id::text, jsonb_build_object('amount', p_amount, 'reason', p_reason));
end $$;

-- ═══ 10. Maintenance: periods, charges, calculation, publication ═══
create function public.biz_create_period(p_apartment uuid, p_month date, p_supplementary boolean default false) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date; v_seq int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:period:' || p_apartment::text, 0));
  select coalesce(max(seq), 0) into v_seq from public.biz_maint_periods where apartment_id = p_apartment and month = v_month;
  if not p_supplementary and v_seq > 0 then raise exception 'the regular period for that month already exists' using errcode = '23505'; end if;
  if p_supplementary and v_seq = 0 then raise exception 'a supplementary period needs the regular period to exist first' using errcode = '55000'; end if;
  insert into public.biz_maint_periods (apartment_id, month, seq, created_by) values (p_apartment, v_month, v_seq + 1, auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'period_created', 'maintenance_period', v::text, jsonb_build_object('month', v_month, 'seq', v_seq + 1));
  return v;
end $$;

create function public.biz_set_period_charge(p_period uuid, p_description text, p_method text, p_total numeric, p_params jsonb default '{}'::jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v uuid;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be changed (use an adjustment or a supplementary period)' using errcode = '55000'; end if;
  insert into public.biz_maint_charges (apartment_id, period_id, description, method, total_amount, params) values (per.apartment_id, per.id, p_description, p_method, p_total, coalesce(p_params, '{}'::jsonb)) returning id into v;
  update public.biz_maint_periods set status = 'draft' where id = per.id and status = 'calculated';
  return v;
end $$;
create function public.biz_remove_period_charge(p_charge uuid) returns void language plpgsql security definer set search_path = '' as $$
declare c public.biz_maint_charges; per public.biz_maint_periods;
begin
  select * into c from public.biz_maint_charges where id = p_charge;
  if c.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  select * into per from public.biz_maint_periods where id = c.period_id for update;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be changed' using errcode = '55000'; end if;
  delete from public.biz_maint_bill_items where charge_id = c.id;
  delete from public.biz_maint_charges where id = c.id;
  update public.biz_maint_periods set status = 'draft' where id = per.id and status = 'calculated';
end $$;
create function public.biz_set_consumption(p_period uuid, p_flat uuid, p_units numeric) returns void language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be changed' using errcode = '55000'; end if;
  insert into public.biz_maint_consumption_inputs (period_id, apartment_id, flat_id, units) values (per.id, per.apartment_id, p_flat, p_units) on conflict (period_id, flat_id) do update set units = excluded.units;
  update public.biz_maint_periods set status = 'draft' where id = per.id and status = 'calculated';
end $$;

-- DRAFT CALCULATION: rebuilds the draft bills and items from the period's charges and the recovery instalments due this month. It reads instalments and NEVER changes them (nothing is consumed).
-- Missing required inputs (area, flat type, rate, consumption reading) stop the calculation with a clear message; an invalid bill can never reach publication.
create function public.biz_calculate_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_digits int; v_flats uuid[]; v_areas numeric[]; v_types text[]; n int; c public.biz_maint_charges; r record; w numeric[]; amts numeric[]; i int; j int; v_bill uuid; v_es numeric; p1 numeric[]; p2 numeric[]; v_amt numeric; v_units numeric; v_items int := 0;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be recalculated' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || per.apartment_id::text, 0));
  v_digits := public.biz_i_digits(per.apartment_id, per.month);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(a.flat_type order by f.flat_no, f.id) into v_flats, v_areas, v_types
    from public.living_flats f left join public.biz_flat_attributes a on a.flat_id = f.id where f.apartment_id = per.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
  n := coalesce(array_length(v_flats, 1), 0);
  if n = 0 then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  delete from public.biz_maint_bill_items where bill_id in (select id from public.biz_maint_bills where period_id = per.id);
  delete from public.biz_maint_bills where period_id = per.id;
  for c in select * from public.biz_maint_charges where period_id = per.id order by created_at, id loop
    amts := array_fill(0::numeric, array[n]);
    if c.method = 'equal' then amts := public.biz_i_apportion(c.total_amount, array_fill(1::numeric, array[n]), v_digits);
    elsif c.method = 'fixed' then
      v_amt := (c.params->>'amount_per_flat')::numeric;
      if v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, v_digits) then raise exception 'charge "%": a valid amount_per_flat is required', c.description using errcode = '22023'; end if;
      amts := array_fill(v_amt, array[n]);
    elsif c.method = 'area' then
      for i in 1..n loop if v_areas[i] is null then raise exception 'charge "%": flat % has no area', c.description, v_flats[i] using errcode = '22023'; end if; end loop;
      amts := public.biz_i_apportion(c.total_amount, v_areas, v_digits);
    elsif c.method = 'flat_type' then
      for i in 1..n loop
        if v_types[i] is null then raise exception 'charge "%": flat % has no flat type', c.description, v_flats[i] using errcode = '22023'; end if;
        v_amt := (c.params->'rates'->>v_types[i])::numeric;
        if v_amt is null then raise exception 'charge "%": no rate for flat type %', c.description, v_types[i] using errcode = '22023'; end if;
        amts[i] := v_amt;
      end loop;
    elsif c.method = 'consumption' then
      w := '{}';
      for i in 1..n loop
        select units into v_units from public.biz_maint_consumption_inputs where period_id = per.id and flat_id = v_flats[i];
        if v_units is null then raise exception 'charge "%": the consumption reading for flat % is missing', c.description, v_flats[i] using errcode = '22023'; end if;
        w[i] := v_units;
      end loop;
      amts := public.biz_i_apportion(c.total_amount, w, v_digits);
    elsif c.method = 'hybrid' then
      v_es := (c.params->>'equal_share')::numeric;
      if v_es is null or v_es < 0 or v_es > 1 then raise exception 'charge "%": equal_share must be between 0 and 1', c.description using errcode = '22023'; end if;
      for i in 1..n loop if v_areas[i] is null then raise exception 'charge "%": flat % has no area', c.description, v_flats[i] using errcode = '22023'; end if; end loop;
      v_amt := round(c.total_amount * v_es, v_digits);
      p1 := case when v_amt > 0 then public.biz_i_apportion(v_amt, array_fill(1::numeric, array[n]), v_digits) else array_fill(0::numeric, array[n]) end;
      p2 := case when c.total_amount - v_amt > 0 then public.biz_i_apportion(c.total_amount - v_amt, v_areas, v_digits) else array_fill(0::numeric, array[n]) end;
      for i in 1..n loop amts[i] := p1[i] + p2[i]; end loop;
    end if;
    for i in 1..n loop
      continue when amts[i] <= 0;
      insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, v_flats[i]) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, charge_id, inputs)
      values (per.apartment_id, v_bill, 'regular', c.description, amts[i], c.id, jsonb_build_object('method', c.method, 'charge_total', c.total_amount, 'params', c.params, 'area', v_areas[i], 'flat_type', v_types[i], 'flat_count', n));
      v_items := v_items + 1;
    end loop;
  end loop;
  -- recovery instalments due this month (read only: status stays 'scheduled' until publication)
  for r in select i.*, s.expense_id, s.allocation_method, x.description as expense_description,
                  (select count(*) from public.biz_recovery_instalments y where y.schedule_id = s.id and y.status in ('scheduled', 'published')) as inst_count
             from public.biz_recovery_instalments i join public.biz_recovery_schedules s on s.id = i.schedule_id join public.biz_expenses x on x.id = s.expense_id
            where i.apartment_id = per.apartment_id and i.cycle_month = per.month and i.status = 'scheduled' and s.status = 'active' and (per.seq = 1 or i.kind <> 'scheduled') order by i.created_at, i.id loop
    select array_agg(x.flat_id order by f.flat_no, f.id), array_agg(x.weight order by f.flat_no, f.id) into v_flats, w from public.biz_recovery_flat_weights x join public.living_flats f on f.id = x.flat_id where x.schedule_id = r.schedule_id;   -- stable order (flat number): the rounding remainder always goes to the same flats
    amts := public.biz_i_apportion(r.amount, w, v_digits);
    for j in 1..array_length(v_flats, 1) loop
      continue when amts[j] <= 0;
      insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, v_flats[j]) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, instalment_id, inputs)
      values (per.apartment_id, v_bill, 'recovery', 'Recovery: ' || left(r.expense_description, 120) || ' (instalment ' || r.seq || ')', amts[j], r.id,
              jsonb_build_object('schedule', r.schedule_id, 'expense', r.expense_id, 'allocation', r.allocation_method, 'weight', w[j], 'instalment_amount', r.amount, 'instalment_seq', r.seq, 'instalments_in_schedule', r.inst_count));
      v_items := v_items + 1;
    end loop;
  end loop;
  update public.biz_maint_bills b set total = (select coalesce(sum(i.amount), 0) from public.biz_maint_bill_items i where i.bill_id = b.id) where b.period_id = per.id;
  if v_items = 0 then raise exception 'nothing to bill: add a charge or schedule a recovery instalment for this month' using errcode = '22023'; end if;
  update public.biz_maint_periods set status = 'calculated', calc_hash = public.biz_i_hash_period(per.id), calculated_at = now() where id = per.id;
  return jsonb_build_object('items', v_items, 'bills', (select count(*) from public.biz_maint_bills where period_id = per.id), 'total', (select sum(total) from public.biz_maint_bills where period_id = per.id));
end $$;

-- PUBLICATION: atomic (one database transaction: any failure leaves nothing behind) and idempotent (the same key returns the stored result; another key on a published period is refused).
create function public.biz_publish_period(p_period uuid, p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_pub public.biz_maint_publications; v_reg jsonb; v_rec jsonb; v_entries jsonb; v_total numeric; v_reg_total numeric; v_n int := 0; i record; v_regular uuid; v_recovery uuid; v_flats jsonb;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(trim(p_key)) = 0 then raise exception 'an idempotency key is required' using errcode = '22023'; end if;
  select * into v_pub from public.biz_maint_publications where apartment_id = per.apartment_id and idem_key = p_key;
  if v_pub.id is not null then
    if v_pub.period_id = per.id then return jsonb_build_object('period_id', per.id, 'regular_txn_id', v_pub.regular_txn_id, 'recovery_txn_id', v_pub.recovery_txn_id, 'total_billed', v_pub.total_billed, 'replayed', true); end if;
    raise exception 'idempotency key % was already used for a different period', p_key using errcode = '23505';
  end if;
  if per.status in ('published', 'collection', 'closed') then raise exception 'this period was already published' using errcode = '55000'; end if;
  if per.status <> 'calculated' then raise exception 'calculate the period before publishing it' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || per.apartment_id::text, 0));
  if public.biz_i_hash_period(per.id) is distinct from per.calc_hash then raise exception 'the bills changed since they were calculated; recalculate' using errcode = '40001'; end if;
  -- every recovery item must still point to a scheduled instalment of the same amount, locked until we finish
  for i in select it.instalment_id, it.inputs, x.status, x.amount as inst_amount from public.biz_maint_bill_items it join public.biz_maint_bills b on b.id = it.bill_id join public.biz_recovery_instalments x on x.id = it.instalment_id where b.period_id = per.id and it.kind = 'recovery' order by it.instalment_id for update of x loop
    if i.status <> 'scheduled' then raise exception 'a recovery instalment in this period is no longer scheduled; recalculate' using errcode = '40001'; end if;
  end loop;
  select sum(amount) into v_reg_total from public.biz_maint_bill_items it join public.biz_maint_bills b on b.id = it.bill_id where b.period_id = per.id and it.kind = 'regular';
  select coalesce(jsonb_agg(jsonb_build_object('flat', flat_id, 'amount', s) order by flat_id), '[]'::jsonb) into v_flats from (select b.flat_id, sum(it.amount) s from public.biz_maint_bill_items it join public.biz_maint_bills b on b.id = it.bill_id where b.period_id = per.id and it.kind = 'recovery' group by b.flat_id) q;
  if coalesce(v_reg_total, 0) > 0 then
    select jsonb_agg(jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'debit', 'amount', s, 'flat', flat_id) order by flat_id) into v_entries from (select b.flat_id, sum(it.amount) s from public.biz_maint_bill_items it join public.biz_maint_bills b on b.id = it.bill_id where b.period_id = per.id and it.kind = 'regular' group by b.flat_id) q;
    v_entries := v_entries || jsonb_build_object('account', 'MAINT_INCOME', 'side', 'credit', 'amount', v_reg_total);
    v_reg := public.fnd_post_transaction(per.apartment_id, 'biz:pub:' || per.id || ':regular', per.month, 'bill_publication', 'Maintenance bills ' || to_char(per.month, 'YYYY-MM'), 'maintenance_period', per.id, v_entries);
    v_regular := (v_reg->>'txn_id')::uuid;
  end if;
  if jsonb_array_length(v_flats) > 0 then
    v_rec := public.fnd_post_recovery_billing(per.apartment_id, 'biz:pub:' || per.id || ':recovery', per.month, v_flats, per.id);
    v_recovery := (v_rec->>'txn_id')::uuid;
    update public.biz_recovery_instalments set status = 'published', published_period_id = per.id, published_txn_id = v_recovery, published_at = now()
     where id in (select it.instalment_id from public.biz_maint_bill_items it join public.biz_maint_bills b on b.id = it.bill_id where b.period_id = per.id and it.kind = 'recovery');
    get diagnostics v_n = row_count;
    update public.biz_recovery_schedules s set status = 'completed' where s.status = 'active' and s.id in (select schedule_id from public.biz_recovery_instalments where published_period_id = per.id)
       and not exists (select 1 from public.biz_recovery_instalments y where y.schedule_id = s.id and y.status = 'scheduled');
  end if;
  update public.biz_maint_bills set status = 'published' where period_id = per.id;
  select sum(total) into v_total from public.biz_maint_bills where period_id = per.id;
  update public.biz_maint_periods set status = 'published', published_at = now(), published_by = auth.uid() where id = per.id;
  insert into public.biz_maint_publications (apartment_id, period_id, idem_key, regular_txn_id, recovery_txn_id, total_billed, instalments_consumed, published_by) values (per.apartment_id, per.id, p_key, v_regular, v_recovery, v_total, v_n, auth.uid());
  perform public.fnd_audit(per.apartment_id, 'period_published', 'maintenance_period', per.id::text, jsonb_build_object('total', v_total, 'instalments', v_n));
  return jsonb_build_object('period_id', per.id, 'regular_txn_id', v_regular, 'recovery_txn_id', v_recovery, 'total_billed', v_total, 'instalments_consumed', v_n, 'replayed', false);
end $$;

create function public.biz_set_period_status(p_period uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_out numeric;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status = 'closed' then
    select coalesce(sum(b.total - coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = b.id and rp.status = 'posted'), 0)), 0) into v_out from public.biz_maint_bills b where b.period_id = per.id;
    if v_out > 0 then raise exception 'the period still has % outstanding', v_out using errcode = '55000'; end if;
  end if;
  update public.biz_maint_periods set status = p_status where id = per.id;
  perform public.fnd_audit(per.apartment_id, 'period_status', 'maintenance_period', per.id::text, jsonb_build_object('status', p_status));
end $$;

-- Adjustment of a published period: never edits the bill; posts a ledger adjustment (charge or credit) for the flat, with a reason, once per key.
create function public.biz_post_adjustment(p_period uuid, p_flat uuid, p_direction text, p_amount numeric, p_reason text, p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; r jsonb; v_old public.biz_maint_adjustments;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.status not in ('published', 'collection') then raise exception 'adjustments apply to published periods only' using errcode = '55000'; end if;
  if p_direction not in ('charge', 'credit') then raise exception 'direction must be charge or credit' using errcode = '22023'; end if;
  select * into v_old from public.biz_maint_adjustments where apartment_id = per.apartment_id and idem_key = p_key;
  if v_old.id is not null then return jsonb_build_object('adjustment_id', v_old.id, 'txn_id', v_old.txn_id, 'replayed', true); end if;
  r := public.fnd_post_transaction(per.apartment_id, 'biz:adj:' || p_key, current_date, 'adjustment', left(p_reason, 200), 'maintenance_adjustment', per.id,
        jsonb_build_array(jsonb_build_object('account', case p_direction when 'charge' then 'MAINT_RECEIVABLE' else 'MAINT_INCOME' end, 'side', 'debit', 'amount', p_amount, 'flat', case p_direction when 'charge' then p_flat end),
                          jsonb_build_object('account', case p_direction when 'charge' then 'MAINT_INCOME' else 'MAINT_RECEIVABLE' end, 'side', 'credit', 'amount', p_amount, 'flat', case p_direction when 'credit' then p_flat end)));
  insert into public.biz_maint_adjustments (apartment_id, period_id, flat_id, direction, amount, reason, txn_id, idem_key, created_by) values (per.apartment_id, per.id, p_flat, p_direction, p_amount, p_reason, (r->>'txn_id')::uuid, p_key, auth.uid());
  perform public.fnd_audit(per.apartment_id, 'adjustment_posted', 'maintenance_period', per.id::text, jsonb_build_object('flat', p_flat, 'direction', p_direction, 'amount', p_amount));
  return r;
end $$;

-- ═══ 11. Resident payments, advances, refunds ═══
create function public.biz_record_resident_payment(p_apartment uuid, p_key text, p_date date, p_flat uuid, p_amount numeric, p_into text, p_method text, p_confirmation text, p_reference text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old public.biz_resident_payments; r jsonb; v_id uuid; v_left numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_method not in ('bank_transfer', 'cash', 'cheque', 'upi', 'other') then raise exception 'unsupported payment method' using errcode = '22023'; end if;
  if p_confirmation not in ('manager_confirmed_bank_statement', 'manager_confirmed_cash_receipt', 'manager_confirmed_cheque_cleared') then raise exception 'a payment is recorded only after a manager has confirmed it against a bank statement, a cash receipt or a cleared cheque' using errcode = '22023'; end if;
  select * into v_old from public.biz_resident_payments where apartment_id = p_apartment and idem_key = p_key;
  if v_old.id is not null then
    if v_old.flat_id = p_flat and v_old.amount = p_amount and v_old.paid_date = p_date then return jsonb_build_object('payment_id', v_old.id, 'txn_id', v_old.txn_id, 'replayed', true); end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  if not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  r := public.fnd_post_resident_payment(p_apartment, 'biz:pay:' || p_key, p_date, p_flat, p_amount, p_into);
  insert into public.biz_resident_payments (apartment_id, flat_id, amount, paid_date, method, confirmation, reference, txn_id, idem_key, recorded_by) values (p_apartment, p_flat, p_amount, p_date, p_method, p_confirmation, p_reference, (r->>'txn_id')::uuid, p_key, auth.uid()) returning id into v_id;
  v_left := public.biz_i_allocate(p_apartment, v_id, p_flat, p_amount);
  update public.biz_resident_payments set unallocated = v_left where id = v_id;
  perform public.fnd_audit(p_apartment, 'resident_payment_recorded', 'resident_payment', v_id::text, jsonb_build_object('flat', p_flat, 'amount', p_amount, 'method', p_method));
  return jsonb_build_object('payment_id', v_id, 'txn_id', r->>'txn_id', 'unallocated', v_left, 'replayed', false);
end $$;

create function public.biz_apply_advance(p_apartment uuid, p_key text, p_date date, p_flat uuid, p_amount numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old public.biz_resident_payments; r jsonb; v_id uuid; v_adv numeric; v_due numeric; v_left numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_old from public.biz_resident_payments where apartment_id = p_apartment and idem_key = p_key;
  if v_old.id is not null then
    if v_old.flat_id = p_flat and v_old.amount = p_amount then return jsonb_build_object('payment_id', v_old.id, 'txn_id', v_old.txn_id, 'replayed', true); end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  v_adv := -public.biz_i_balance(p_apartment, p_flat, 'RESIDENT_ADVANCE'); v_due := public.biz_i_balance(p_apartment, p_flat, 'MAINT_RECEIVABLE');
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be greater than zero' using errcode = '22023'; end if;
  if p_amount > v_adv then raise exception 'the flat has an advance of only %', v_adv using errcode = '23514'; end if;
  if p_amount > greatest(v_due, 0) then raise exception 'the flat owes only %', greatest(v_due, 0) using errcode = '23514'; end if;
  r := public.fnd_post_transaction(p_apartment, 'biz:adv:' || p_key, p_date, 'advance_application', 'Advance applied to dues', 'advance_application', null,
        jsonb_build_array(jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'debit', 'amount', p_amount, 'flat', p_flat), jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'credit', 'amount', p_amount, 'flat', p_flat)));
  insert into public.biz_resident_payments (apartment_id, flat_id, amount, paid_date, method, confirmation, txn_id, idem_key, recorded_by) values (p_apartment, p_flat, p_amount, p_date, 'advance', 'internal_adjustment', (r->>'txn_id')::uuid, p_key, auth.uid()) returning id into v_id;
  v_left := public.biz_i_allocate(p_apartment, v_id, p_flat, p_amount);
  update public.biz_resident_payments set unallocated = v_left where id = v_id;
  perform public.fnd_audit(p_apartment, 'advance_applied', 'resident_payment', v_id::text, jsonb_build_object('flat', p_flat, 'amount', p_amount));
  return jsonb_build_object('payment_id', v_id, 'txn_id', r->>'txn_id', 'replayed', false);
end $$;

create function public.biz_reverse_resident_payment(p_payment uuid, p_key text, p_reason text, p_date date default current_date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_resident_payments; r jsonb;
begin
  select * into p from public.biz_resident_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status = 'reversed' then return jsonb_build_object('txn_id', p.reversal_txn_id, 'replayed', true); end if;
  if exists (select 1 from public.biz_expense_payments where resident_payment_id = p.id) then raise exception 'reverse the reimbursement from the expense instead' using errcode = '55000'; end if;
  r := public.fnd_post_reversal(p.apartment_id, 'biz:payrev:' || p_key, p.txn_id, p_date, p_reason);
  update public.biz_resident_payments set status = 'reversed', reversal_txn_id = (r->>'txn_id')::uuid where id = p.id;
  perform public.fnd_audit(p.apartment_id, 'resident_payment_reversed', 'resident_payment', p.id::text, jsonb_build_object('reason', p_reason));
  return r;
end $$;

create function public.biz_refund_advance(p_apartment uuid, p_key text, p_date date, p_flat uuid, p_amount numeric, p_from text default 'BANK') returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_adv numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_from not in ('BANK', 'CASH') then raise exception 'refunds are paid from BANK or CASH' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  v_adv := -public.biz_i_balance(p_apartment, p_flat, 'RESIDENT_ADVANCE');
  if p_amount is null or p_amount <= 0 or p_amount > v_adv then raise exception 'the flat has an advance of only %', v_adv using errcode = '23514'; end if;
  return public.fnd_post_transaction(p_apartment, 'biz:refund:' || p_key, p_date, 'refund', 'Advance refunded', 'advance_refund', null,
        jsonb_build_array(jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'debit', 'amount', p_amount, 'flat', p_flat), jsonb_build_object('account', p_from, 'side', 'credit', 'amount', p_amount)));
end $$;

-- ═══ 12. Views ═══
-- Internal (not granted): derived expense state.
create view public.biz_i_expense_state as
  select e.*, coalesce((select sum(p.amount) from public.biz_expense_payments p where p.expense_id = e.id and p.status = 'posted'), 0) as paid_amount,
         coalesce((select sum(i.amount) from public.biz_recovery_instalments i join public.biz_recovery_schedules s on s.id = i.schedule_id where s.expense_id = e.id and i.status = 'published'), 0) as recovered_amount,
         coalesce((select sum(i.amount) from public.biz_recovery_instalments i join public.biz_recovery_schedules s on s.id = i.schedule_id where s.expense_id = e.id and i.status = 'scheduled'), 0) as recovery_pending
    from public.biz_expenses e;

-- Transparency for every member of the apartment: recognised common expenditure and how it is funded and recovered. NO payer, submitter, flat, document or bank detail.
create view public.biz_v_common_expenditure with (security_barrier = true) as
  select s.id as expense_id, s.apartment_id, s.expense_date, s.recognition_date, s.category_code, s.description, s.vendor_name, s.amount, s.treatment, s.status, s.recovery_decision,
         case when s.status = 'voided' then 'voided' when s.funding in ('bank', 'cash', 'reserve') then 'paid' when s.paid_amount = 0 then 'unpaid' when s.paid_amount < s.amount then 'partially_paid' else 'paid' end as payment_status,
         s.recovered_amount, s.recovery_pending
    from public.biz_i_expense_state s where s.status in ('recognised', 'voided') and public.fnd_is_member(s.apartment_id);
-- Management detail.
create view public.biz_v_expense_management with (security_barrier = true) as
  select s.id as expense_id, s.apartment_id, s.expense_date, s.recognition_date, s.category_code, s.description, s.vendor_name, s.party_id, s.amount, s.treatment, s.funding, s.fund_code, s.paid_by_flat_id, s.status, s.recovery_decision,
         case when s.status <> 'recognised' then 'not_applicable' when s.funding in ('bank', 'cash', 'reserve') then 'paid' when s.paid_amount = 0 then 'unpaid' when s.paid_amount < s.amount then 'partially_paid' else 'paid' end as payment_status,
         s.paid_amount, s.amount - s.paid_amount as outstanding, s.recovered_amount, s.recovery_pending, s.created_by, s.submitted_by, s.approved_by, s.recognised_txn_id,
         (s.status = 'recognised' and s.recovery_decision = 'recover' and not exists (select 1 from public.biz_recovery_schedules r where r.expense_id = s.id and r.status in ('active', 'completed'))) as recovery_schedule_missing
    from public.biz_i_expense_state s where public.fnd_is_manager(s.apartment_id);
-- A resident sees the claims they or their flat submitted, with their own reimbursement balance (nobody else's).
create view public.biz_v_reimbursements with (security_barrier = true) as
  select s.id as expense_id, s.apartment_id, s.paid_by_flat_id as flat_id, s.description, s.recognition_date, s.amount, s.paid_amount as reimbursed, s.amount - s.paid_amount as outstanding, s.status
    from public.biz_i_expense_state s where s.funding = 'resident' and s.status in ('recognised', 'voided') and (public.fnd_is_manager(s.apartment_id) or s.paid_by_flat_id in (select public.fnd_my_flat_ids(s.apartment_id)));
create view public.biz_v_recovery_progress with (security_barrier = true) as
  select s.id as schedule_id, s.apartment_id, s.expense_id, x.description, x.category_code, s.total_amount, s.status, s.allocation_method,
         coalesce(sum(i.amount) filter (where i.status = 'published'), 0) as recovered, coalesce(sum(i.amount) filter (where i.status = 'scheduled'), 0) as pending,
         count(*) filter (where i.status = 'published') as instalments_published, count(*) filter (where i.status = 'scheduled') as instalments_pending, min(i.cycle_month) filter (where i.status = 'scheduled') as next_cycle
    from public.biz_recovery_schedules s join public.biz_expenses x on x.id = s.expense_id left join public.biz_recovery_instalments i on i.schedule_id = s.id
   where public.fnd_is_member(s.apartment_id) group by s.id, x.description, x.category_code;
-- Period-level totals for every member (no per-flat figure).
create view public.biz_v_period_summary with (security_barrier = true) as
  select p.id as period_id, p.apartment_id, p.month, p.seq, p.status, p.published_at,
         coalesce(sum(i.amount) filter (where i.kind = 'regular'), 0) as regular_billed, coalesce(sum(i.amount) filter (where i.kind = 'recovery'), 0) as recovery_billed, count(distinct b.flat_id) as flats_billed
    from public.biz_maint_periods p left join public.biz_maint_bills b on b.period_id = p.id left join public.biz_maint_bill_items i on i.bill_id = b.id
   where public.fnd_is_member(p.apartment_id) and (p.status <> 'draft' or public.fnd_is_manager(p.apartment_id)) group by p.id;
-- A flat's own bills (managers see all); items keep the calculation inputs.
create view public.biz_v_maintenance_bills with (security_barrier = true) as
  select b.id as bill_id, b.apartment_id, b.flat_id, f.flat_no, p.id as period_id, p.month, p.seq, p.status as period_status, b.status as bill_status, b.total,
         coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = b.id and rp.status = 'posted'), 0) as paid,
         b.total - coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = b.id and rp.status = 'posted'), 0) as outstanding
    from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id join public.living_flats f on f.id = b.flat_id
   where b.status = 'published' and (public.fnd_is_manager(b.apartment_id) or b.flat_id in (select public.fnd_my_flat_ids(b.apartment_id)));
create view public.biz_v_bill_items with (security_barrier = true) as
  select i.id as item_id, i.bill_id, b.apartment_id, b.flat_id, i.kind, i.description, i.amount, i.inputs
    from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id
   where b.status = 'published' and (public.fnd_is_manager(b.apartment_id) or b.flat_id in (select public.fnd_my_flat_ids(b.apartment_id)));
-- Collections and outstanding dues (management), receivables/payables, bank and cash, funds.
create view public.biz_v_collections_outstanding with (security_barrier = true) as
  select m.apartment_id, m.flat_id, m.flat_no, sum(m.total) as billed, sum(m.paid) as collected, sum(m.outstanding) as outstanding
    from public.biz_v_maintenance_bills m where public.fnd_is_manager(m.apartment_id) group by m.apartment_id, m.flat_id, m.flat_no;
create view public.biz_v_advances with (security_barrier = true) as
  select e.apartment_id, e.flat_id, -sum(case e.side when 'debit' then e.amount else -e.amount end) as advance_balance
    from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id
   where a.code = 'RESIDENT_ADVANCE' and e.flat_id is not null and (public.fnd_is_manager(e.apartment_id) or e.flat_id in (select public.fnd_my_flat_ids(e.apartment_id))) group by e.apartment_id, e.flat_id;
create view public.biz_v_receivables_payables with (security_barrier = true) as
  select e.apartment_id, a.code as account, a.name, sum(case e.side when 'debit' then e.amount else -e.amount end) * case a.normal_side when 'debit' then 1 else -1 end as balance
    from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id
   where a.code in ('MAINT_RECEIVABLE', 'VENDOR_PAYABLE', 'REIMBURSEMENT_PAYABLE', 'RESIDENT_ADVANCE') and public.fnd_is_manager(e.apartment_id) group by e.apartment_id, a.code, a.name, a.normal_side;
create view public.biz_v_bank_cash_fund_balances with (security_barrier = true) as
  select e.apartment_id, f.code as fund, f.kind as fund_kind, a.code as account, sum(case e.side when 'debit' then e.amount else -e.amount end) as balance
    from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id
   where a.code in ('BANK', 'CASH') and public.fnd_is_manager(e.apartment_id) group by e.apartment_id, f.code, f.kind, a.code;
-- Reconciliation: what the schedules say was billed must equal what the ledger recorded as RECOVERY_BILLED for those instalments' transactions (distinct per period; compared per period).
create view public.biz_v_recovery_reconciliation with (security_barrier = true) as
  select s.apartment_id, s.id as schedule_id, s.expense_id, s.total_amount,
         coalesce((select sum(i.amount) from public.biz_recovery_instalments i where i.schedule_id = s.id and i.status = 'published'), 0) as published_instalments,
         coalesce((select sum(i.amount) from public.biz_recovery_instalments i where i.schedule_id = s.id and i.status = 'scheduled'), 0) as scheduled_instalments,
         s.total_amount - coalesce((select sum(i.amount) from public.biz_recovery_instalments i where i.schedule_id = s.id and i.status in ('published', 'scheduled')), 0) as schedule_difference,
         coalesce((select sum(it.amount) from public.biz_maint_bill_items it join public.biz_recovery_instalments i on i.id = it.instalment_id where i.schedule_id = s.id and i.status = 'published' and it.kind = 'recovery'), 0) as billed_to_flats
    from public.biz_recovery_schedules s where public.fnd_is_manager(s.apartment_id);
create view public.biz_v_expense_exceptions with (security_barrier = true) as
  select x.apartment_id, x.expense_id, 'recognised_recovery_without_schedule' as exception, x.description, x.amount from public.biz_v_expense_management x where x.recovery_schedule_missing
  union all
  select x.apartment_id, x.expense_id, 'approved_not_recognised', x.description, x.amount from public.biz_v_expense_management x where x.status = 'approved';

-- ═══ 13. Row-level security and privileges ═══
do $$
declare t text;
begin
  foreach t in array array['biz_expense_categories', 'biz_expenses', 'biz_expense_documents', 'biz_expense_payments', 'biz_recovery_schedules', 'biz_recovery_flat_weights', 'biz_recovery_instalments', 'biz_maint_periods', 'biz_maint_charges',
                           'biz_maint_consumption_inputs', 'biz_maint_bills', 'biz_maint_bill_items', 'biz_maint_publications', 'biz_maint_adjustments', 'biz_resident_payments', 'biz_payment_allocations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    if t <> 'biz_expense_categories' then execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t); end if;
  end loop;
end $$;
create policy biz_expense_categories_read on public.biz_expense_categories for select to authenticated using (apartment_id is null or public.fnd_is_member(apartment_id));
do $$
declare v text; f record;
begin
  for v in select unnest(array['biz_v_common_expenditure', 'biz_v_expense_management', 'biz_v_reimbursements', 'biz_v_recovery_progress', 'biz_v_period_summary', 'biz_v_maintenance_bills', 'biz_v_bill_items', 'biz_v_collections_outstanding',
                               'biz_v_advances', 'biz_v_receivables_payables', 'biz_v_bank_cash_fund_balances', 'biz_v_recovery_reconciliation', 'biz_v_expense_exceptions', 'biz_i_expense_state']) loop
    execute format('revoke all on public.%I from public, anon, authenticated', v);
    if v <> 'biz_i_expense_state' then execute format('grant select on public.%I to authenticated', v); end if;
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_%' loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname like 'biz\_i\_%' then execute format('revoke all on function %s from authenticated', f.sig); else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

-- ═══ 14. Assertions ═══
do $$
declare t text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'biz\_%' loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'RLS is not enabled on %', t; end if;
    if has_table_privilege('anon', ('public.' || t)::regclass, 'SELECT, INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'unexpected privileges on %', t; end if;
  end loop;
  if has_function_privilege('authenticated', 'public.biz_i_apportion(numeric,numeric[],int)', 'EXECUTE') then raise exception 'internal helpers must not be callable by clients'; end if;
  if (select count(*) from public.biz_expense_categories where apartment_id is null) <> 12 then raise exception 'system categories were not seeded'; end if;
end $$;
