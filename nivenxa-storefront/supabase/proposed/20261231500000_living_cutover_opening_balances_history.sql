-- NIVENXA LIVING: CUTOVER, OPENING BALANCES AND READ-ONLY HISTORY (package 6u, v1). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 6t. It edits no earlier file.
-- Owner decision (Dec 2026): an apartment moves from the previous application on a CUTOVER DATE. Its old records become read-only history, exactly as stored, and it starts in the new ledger with opening balances that people reviewed, evidenced and approved.
--   1. HISTORY: biz_legacy_records holds one immutable row per old record with its source table, key and hash. An amount the old application never stored (a flat's maintenance charge) is recorded as NOT STORED, never filled in with a recalculation.
--   2. OPENING BALANCES: a batch of items per apartment. Every item starts PENDING; unknown stays unknown. A person confirms each one with evidence (or states that there is none), somebody submits, a different authorised person approves under the apartment's approval rule, and only then can it
--      be posted. Posting uses fnd_post_transaction (kind 'opening', against OPENING_BALANCE, dated the day before cutover), so nothing is counted as income, expense or collection. Dues become one payable "balance brought forward" bill per flat; vendor and reimbursement balances become
--      payable expenses; remaining recoveries become a normal recovery schedule.
--   3. NO BYPASS, NO DOUBLE COUNT: an 'opening' ledger transaction is accepted only while an approved batch is being posted; it cannot be reversed; once posted, nothing else may be dated before cutover.
--   4. LEGACY FREEZE: while an apartment is frozen every write to its old financial records is refused for everyone, including the service role. The old screens write while merely SHOWING a bill, so a freeze is the only safe migration window. Other apartments, Chess and the rest of the site are untouched.
--   5. Fixes: the monthly financial report showed water charges of 0 for an apartment billed by the legacy water rule, and counted opening balances as money received; bank matching treated an opening balance as a payment missing from the statement.
do $$
begin
  if to_regclass('public.biz_change_flat_config') is null then raise exception 'package 6t must be applied first'; end if;
  if to_regclass('public.biz_opening_batches') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables ═══
create table public.biz_legacy_freeze (
  apartment_id uuid primary key references public.living_apartments (id) on delete restrict,
  reason text not null check (length(trim(reason)) >= 10), approval_ref text not null check (length(approval_ref) >= 8),
  frozen_at timestamptz not null default now(), lifted_at timestamptz, lifted_reason text,
  check ((lifted_at is null) = (lifted_reason is null))
);
create table public.biz_legacy_load_runs (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  cutover_date date not null check (cutover_date = date_trunc('month', cutover_date)::date),
  source_hash text not null, plan_hash text not null, approval_ref text not null check (length(approval_ref) >= 8), loader_version text not null,
  counts jsonb not null default '{}', loaded_at timestamptz not null default now(),
  unique (apartment_id, cutover_date, source_hash)
);
create table public.biz_legacy_records (
  id bigint generated always as identity primary key,
  run_id uuid not null references public.biz_legacy_load_runs (id) on delete restrict,
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  flat_id uuid,
  record_type text not null check (record_type in ('maintenance_month', 'bill', 'flat_ledger', 'payment', 'expense', 'reimbursement_settlement', 'advance_transfer', 'water_reading', 'water_charge', 'water_supply', 'water_settings', 'statement', 'event_collection', 'event_expense', 'document')),
  source_table text not null, source_key text not null,
  month date, occurred_on date,
  amount numeric,
  -- recorded: stored by the old application. evidenced: read from a document supplied by the apartment. not_stored: the old application never kept it. unreadable: stored in a form that cannot be read as money. not_money: not an amount
  amount_basis text not null check (amount_basis in ('recorded', 'evidenced', 'not_stored', 'unreadable', 'not_money')),
  evidence text, label text, payload jsonb not null, row_hash text not null, loaded_at timestamptz not null default now(),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  unique (record_type, source_table, source_key),
  check ((amount is null) = (amount_basis in ('not_stored', 'unreadable', 'not_money'))),
  check (amount_basis <> 'evidenced' or length(trim(evidence)) >= 5)
);
create index biz_legacy_records_lookup_idx on public.biz_legacy_records (apartment_id, record_type, month);
create index biz_legacy_records_flat_idx on public.biz_legacy_records (flat_id) where flat_id is not null;
create table public.biz_opening_batches (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  cutover_date date not null check (cutover_date = date_trunc('month', cutover_date)::date),
  run_id uuid references public.biz_legacy_load_runs (id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'posted', 'cancelled')),
  items_hash text, created_by uuid, created_at timestamptz not null default now(),
  submitted_by uuid, submitted_at timestamptz, decided_by uuid, decided_at timestamptz, decision_note text, posted_by uuid, posted_at timestamptz,
  check ((status = 'posted') = (posted_at is not null)),
  unique (id, apartment_id)
);
create unique index biz_opening_one_live on public.biz_opening_batches (apartment_id) where status <> 'cancelled';
create table public.biz_opening_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null, apartment_id uuid not null,
  item_key text not null,
  kind text not null check (kind in ('dues', 'advance', 'reimbursement', 'vendor', 'bank', 'cash', 'prepaid', 'fixed_asset', 'recovery', 'meter_reading', 'declaration')),
  flat_id uuid, party_name text,
  fund_code text not null default 'OPERATING' check (fund_code ~ '^[A-Z][A-Z0-9_]{1,40}$'), fund_kind text not null default 'operating' check (fund_kind in ('operating', 'reserve', 'event')), fund_name text,
  label text not null,
  proposed_amount numeric(20, 3),
  -- recorded/derived: the loader found or computed the proposal from stored rows. unknown: the old application does not hold it. entered: added by a person
  basis text not null check (basis in ('recorded', 'derived', 'unknown', 'entered')),
  source jsonb not null default '{}', detail jsonb not null default '{}',
  decision text not null default 'pending' check (decision in ('pending', 'confirmed', 'none')),
  amount numeric(20, 3), evidence text, decided_by uuid, decided_at timestamptz,
  txn_id uuid, expense_id uuid, bill_id uuid,
  foreign key (batch_id, apartment_id) references public.biz_opening_batches (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  unique (batch_id, item_key),
  check ((kind in ('dues', 'advance', 'reimbursement', 'meter_reading')) = (flat_id is not null)),
  check (basis <> 'unknown' or proposed_amount is null),
  check ((decision = 'confirmed') = (amount is not null)),
  check (decision = 'pending' or (length(trim(evidence)) >= 5 and decided_by is not null and decided_at is not null)),
  check (kind <> 'declaration' or decision <> 'confirmed'),
  check (amount is null or kind in ('bank', 'cash', 'meter_reading') or amount > 0),
  check (amount is null or kind <> 'meter_reading' or amount >= 0),
  check (amount is null or kind not in ('bank', 'cash') or amount <> 0)
);
create trigger biz_legacy_records_immutable before update or delete on public.biz_legacy_records for each row execute function public.biz_i_forbid_change();
create trigger biz_legacy_load_runs_immutable before update or delete on public.biz_legacy_load_runs for each row execute function public.biz_i_forbid_change();
do $$
declare t text;
begin
  foreach t in array array['biz_legacy_freeze', 'biz_legacy_load_runs', 'biz_legacy_records', 'biz_opening_batches', 'biz_opening_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
end $$;

-- ═══ 2. Legacy freeze ═══
create function public.biz_i_guard_legacy_freeze() returns trigger language plpgsql security definer set search_path = '' as $$
declare k text := case when tg_table_name = 'living_apartments' then 'id' else 'apartment_id' end; v uuid[] := '{}';
begin
  -- read through jsonb: the two kinds of table do not share a column
  if tg_op <> 'INSERT' then v := v || (to_jsonb(old)->>k)::uuid; end if;
  if tg_op <> 'DELETE' then v := v || (to_jsonb(new)->>k)::uuid; end if;
  if exists (select 1 from public.biz_legacy_freeze f where f.apartment_id = any (v) and f.lifted_at is null) then
    raise exception 'the earlier financial records of this apartment are read-only: it is moving, or has moved, to the new billing system' using errcode = '55000'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
do $$
declare t text;
begin
  foreach t in array array['living_maintenance_months', 'living_flat_ledger', 'living_payments', 'living_expenses', 'living_reimbursement_settlements', 'living_advance_transfers', 'living_water_readings', 'living_water_bill_snapshots', 'living_water_supply_costs',
                           'living_financial_statements', 'living_event_collections', 'living_event_expenses', 'living_slab_configs', 'living_tanker_rates'] loop
    execute format('create trigger living_legacy_freeze before insert or update or delete on public.%I for each row execute function public.biz_i_guard_legacy_freeze()', t);
  end loop;
end $$;
-- the document library stays open for new papers; what is already there cannot be changed or removed
create trigger living_legacy_freeze before update or delete on public.living_bill_documents for each row execute function public.biz_i_guard_legacy_freeze();
create trigger living_legacy_freeze before update on public.living_apartments for each row
  when (old.flat_split is distinct from new.flat_split or old.shared_cost_divisor is distinct from new.shared_cost_divisor or old.opening_cash_balance is distinct from new.opening_cash_balance) execute function public.biz_i_guard_legacy_freeze();
-- a freeze is never lifted once the opening balances are posted: the two systems must not both be live
create function public.biz_i_guard_freeze_row() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'a freeze is lifted, never deleted' using errcode = '55000'; end if;
  if new.apartment_id is distinct from old.apartment_id then raise exception 'a freeze belongs to one apartment' using errcode = '55000'; end if;
  if new.lifted_at is not null and exists (select 1 from public.biz_opening_batches b where b.apartment_id = old.apartment_id and b.status = 'posted') then raise exception 'the opening balances are posted: the earlier records stay read-only' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_legacy_freeze_guard before update or delete on public.biz_legacy_freeze for each row execute function public.biz_i_guard_freeze_row();

-- ═══ 3. Ledger guard: opening entries only through an approved batch, never reversed, and nothing else before cutover ═══
create function public.biz_i_guard_opening_ledger() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_cut date;
begin
  if new.kind = 'opening' then
    if new.source_type is distinct from 'opening_balance' or not exists (select 1 from public.biz_opening_batches b join public.biz_opening_items i on i.batch_id = b.id
         where b.id::text = current_setting('biz.opening_batch', true) and b.apartment_id = new.apartment_id and b.status = 'approved' and i.id = new.source_id and i.decision = 'confirmed' and new.txn_date = b.cutover_date - 1) then
      raise exception 'opening balances are posted only from an approved opening-balance batch' using errcode = '42501'; end if;
    return new;
  end if;
  if new.reverses_txn_id is not null and exists (select 1 from public.fnd_ledger_transactions t where t.id = new.reverses_txn_id and t.kind = 'opening' and t.source_type = 'opening_balance') then
    raise exception 'a signed-off opening balance cannot be reversed; correct it with a dated adjustment' using errcode = '55000'; end if;
  select cutover_date into v_cut from public.biz_opening_batches where apartment_id = new.apartment_id and status = 'posted';
  if v_cut is not null and new.txn_date < v_cut then raise exception 'nothing can be dated before % (the cutover): that time is covered by the opening balances', v_cut using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_opening_ledger_guard before insert on public.fnd_ledger_transactions for each row execute function public.biz_i_guard_opening_ledger();

-- ═══ 4. The "balance brought forward" bill: its own kind of period, so it is payable like any bill but never counted as billing ═══
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.biz_maint_periods'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%period_kind = ANY%' and pg_get_constraintdef(oid) not like '%billing_month%' loop
    execute format('alter table public.biz_maint_periods drop constraint %I', c);
  end loop;
  alter table public.biz_maint_periods add constraint biz_maint_periods_period_kind_check check (period_kind in ('maintenance', 'water', 'opening'));
end $$;
create function public.biz_i_guard_opening_period() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.period_kind = 'opening' and not exists (select 1 from public.biz_opening_batches b where b.id::text = current_setting('biz.opening_batch', true) and b.apartment_id = new.apartment_id and b.status = 'approved') then
    raise exception 'a brought-forward period is created only by posting approved opening balances' using errcode = '42501'; end if;
  return new;
end $$;
create trigger biz_opening_period_guard before insert on public.biz_maint_periods for each row execute function public.biz_i_guard_opening_period();
-- a brought-forward balance is not a service charge, so it must not claim that a service month was billed
drop trigger biz_timing_published_effects on public.biz_maint_periods;
create trigger biz_timing_published_effects after update on public.biz_maint_periods for each row when (new.status = 'published' and old.status is distinct from 'published' and new.period_kind <> 'opening') execute function public.biz_i_period_published_effects();

-- ═══ 5. Opening balances: prepare, review, approve, post ═══
create function public.biz_i_opening_totals(p_batch uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(kind, jsonb_build_object('items', n, 'total', s)), '{}') from (select kind, count(*) n, sum(amount) s from public.biz_opening_items where batch_id = p_batch and decision = 'confirmed' and kind <> 'meter_reading' group by kind) q
$$;
create function public.biz_i_opening_hash(p_batch uuid) returns text language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(string_agg(jsonb_build_array(item_key, kind, flat_id, party_name, fund_code, decision, amount, detail)::text, '|' order by item_key), ''), 'UTF8')), 'hex') from public.biz_opening_items where batch_id = p_batch
$$;
-- the questions every apartment must answer, so nothing can be left out silently. Adds only what is missing.
create function public.biz_i_opening_seed(p_batch uuid) returns int language plpgsql security definer set search_path = '' as $$
declare v_apt uuid; n int := 0; k int;
begin
  select apartment_id into v_apt from public.biz_opening_batches where id = p_batch;
  insert into public.biz_opening_items (batch_id, apartment_id, item_key, kind, flat_id, label, basis)
    select p_batch, v_apt, x.kind || ':' || f.id, x.kind, f.id, x.label || f.flat_no, 'unknown' from public.living_flats f cross join (values ('dues', 'Unpaid dues of flat '), ('advance', 'Advance held for flat ')) x(kind, label)
     where f.apartment_id = v_apt and f.merged_into_flat_id is null on conflict (batch_id, item_key) do nothing;
  get diagnostics k = row_count; n := n + k;
  insert into public.biz_opening_items (batch_id, apartment_id, item_key, kind, fund_code, fund_kind, label, basis) values
    (p_batch, v_apt, 'bank:OPERATING', 'bank', 'OPERATING', 'operating', 'Money in the bank for running costs', 'unknown'), (p_batch, v_apt, 'cash:OPERATING', 'cash', 'OPERATING', 'operating', 'Cash in hand for running costs', 'unknown'),
    (p_batch, v_apt, 'bank:RESERVE', 'bank', 'RESERVE', 'reserve', 'Reserve fund in the bank', 'unknown'),
    (p_batch, v_apt, 'declaration:vendors', 'declaration', 'OPERATING', 'operating', 'No other unpaid vendor bills', 'unknown'), (p_batch, v_apt, 'declaration:reimbursements', 'declaration', 'OPERATING', 'operating', 'No other money to pay back to residents', 'unknown'),
    (p_batch, v_apt, 'declaration:recoveries', 'declaration', 'OPERATING', 'operating', 'No other expense still being recovered in instalments', 'unknown'), (p_batch, v_apt, 'declaration:other', 'declaration', 'OPERATING', 'operating', 'No other fund, asset or amount owed', 'unknown')
    on conflict (batch_id, item_key) do nothing;
  get diagnostics k = row_count; return n + k;
end $$;
create function public.biz_i_opening_batch(p_batch uuid, p_status text[]) returns public.biz_opening_batches language plpgsql security definer set search_path = '' as $$
declare b public.biz_opening_batches;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into b from public.biz_opening_batches where id = p_batch for update;
  if b.id is null or not public.fnd_is_manager(b.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_can_post(b.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not b.status = any (p_status) then raise exception 'the opening balances are %', b.status using errcode = '55000'; end if;
  return b;
end $$;
create function public.biz_opening_start(p_apartment uuid, p_cutover date) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_cutover is null or p_cutover <> date_trunc('month', p_cutover)::date then raise exception 'the cutover date is the first day of a month' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_opening_batches where apartment_id = p_apartment and status <> 'cancelled') then raise exception 'this apartment already has opening balances in preparation or posted' using errcode = '23505'; end if;
  insert into public.biz_opening_batches (apartment_id, cutover_date, created_by) values (p_apartment, p_cutover, auth.uid()) returning id into v;
  perform public.biz_i_opening_seed(v);
  perform public.fnd_audit(p_apartment, 'opening_started', 'opening_batch', v::text, jsonb_build_object('cutover', p_cutover));
  return v;
end $$;
-- confirm an amount with its evidence, or state that there is none
create function public.biz_opening_confirm(p_item uuid, p_amount numeric, p_none boolean, p_evidence text, p_detail jsonb default null) returns void language plpgsql security definer set search_path = '' as $$
declare i public.biz_opening_items; b public.biz_opening_batches; v_digits int;
begin
  select * into i from public.biz_opening_items where id = p_item for update;
  if i.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  b := public.biz_i_opening_batch(i.batch_id, array['draft']);
  if p_evidence is null or length(trim(p_evidence)) < 5 then raise exception 'say where this figure comes from (for example the bank statement and its date)' using errcode = '22023'; end if;
  if coalesce(p_none, false) = (p_amount is not null) then raise exception 'give an amount, or state that there is none' using errcode = '22023'; end if;
  if not coalesce(p_none, false) then
    if i.kind = 'declaration' then raise exception 'this is a declaration; add each item separately instead' using errcode = '22023'; end if;
    if i.kind in ('bank', 'cash') and p_amount = 0 or i.kind not in ('bank', 'cash', 'meter_reading') and p_amount <= 0 or p_amount < 0 and i.kind = 'meter_reading' then raise exception 'the amount must be greater than zero (or state that there is none)' using errcode = '22023'; end if;
    v_digits := public.biz_i_digits(b.apartment_id, b.cutover_date);
    if i.kind <> 'meter_reading' and p_amount <> round(p_amount, v_digits) then raise exception 'the amount has more decimals than the currency allows' using errcode = '22023'; end if;
  end if;
  update public.biz_opening_items set decision = case when p_none then 'none' else 'confirmed' end, amount = case when p_none then null else p_amount end, evidence = trim(p_evidence), detail = coalesce(p_detail, detail), decided_by = auth.uid(), decided_at = now() where id = i.id;
  perform public.fnd_audit(b.apartment_id, 'opening_item_decided', 'opening_item', i.id::text, jsonb_build_object('key', i.item_key, 'proposed', i.proposed_amount, 'amount', p_amount, 'none', coalesce(p_none, false), 'was', i.amount, 'evidence', trim(p_evidence)));
end $$;
create function public.biz_opening_add(p_batch uuid, p_kind text, p_label text, p_amount numeric, p_evidence text, p_flat uuid default null, p_party text default null, p_fund text default 'OPERATING', p_fund_kind text default 'operating', p_detail jsonb default '{}') returns uuid language plpgsql security definer set search_path = '' as $$
declare b public.biz_opening_batches; v uuid := gen_random_uuid();
begin
  b := public.biz_i_opening_batch(p_batch, array['draft']);
  if p_kind not in ('reimbursement', 'vendor', 'bank', 'cash', 'prepaid', 'fixed_asset', 'recovery', 'meter_reading') then raise exception 'that kind of balance cannot be added' using errcode = '22023'; end if;
  if p_label is null or length(trim(p_label)) < 3 then raise exception 'a description is required' using errcode = '22023'; end if;
  if p_kind = 'vendor' and coalesce(length(trim(p_party)), 0) < 2 then raise exception 'name the vendor' using errcode = '22023'; end if;
  if p_flat is not null and not exists (select 1 from public.living_flats where id = p_flat and apartment_id = b.apartment_id) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  insert into public.biz_opening_items (id, batch_id, apartment_id, item_key, kind, flat_id, party_name, fund_code, fund_kind, fund_name, label, basis, detail)
    values (v, b.id, b.apartment_id, p_kind || ':added:' || v, p_kind, p_flat, nullif(trim(p_party), ''), coalesce(p_fund, 'OPERATING'), coalesce(p_fund_kind, 'operating'), trim(p_label), trim(p_label), 'entered', coalesce(p_detail, '{}'));
  perform public.biz_opening_confirm(v, p_amount, false, p_evidence, null);
  return v;
end $$;
create function public.biz_i_opening_problems(p_batch uuid) returns text[] language plpgsql stable security definer set search_path = '' as $$
declare b public.biz_opening_batches; out text[] := '{}'; i record; v_sum numeric; n int;
begin
  select * into b from public.biz_opening_batches where id = p_batch;
  select count(*) into n from public.biz_opening_items where batch_id = b.id and decision = 'pending';
  if n > 0 then out := out || (n || ' item(s) are not decided yet'); end if;
  if (public.fnd_settings_on(b.apartment_id, b.cutover_date - 1)).id is null then out := out || ('no currency and region settings apply on ' || (b.cutover_date - 1)); end if;
  if not exists (select 1 from public.fnd_ledger_accounts where apartment_id = b.apartment_id and code = 'OPENING_BALANCE') then out := out || 'the apartment''s accounts are not set up'::text; end if;
  if exists (select 1 from public.fnd_ledger_transactions where apartment_id = b.apartment_id and txn_date < b.cutover_date) then out := out || 'the new ledger already has entries dated before the cutover; opening balances would count them twice'::text; end if;
  if exists (select 1 from public.biz_maint_periods where apartment_id = b.apartment_id and month < b.cutover_date and status in ('published', 'collection', 'closed')) then out := out || 'a month before the cutover is already billed in the new system'::text; end if;
  if (exists (select 1 from public.living_maintenance_months where apartment_id = b.apartment_id) or exists (select 1 from public.living_payments where apartment_id = b.apartment_id) or exists (select 1 from public.living_expenses where apartment_id = b.apartment_id)) then
    if not exists (select 1 from public.biz_legacy_freeze where apartment_id = b.apartment_id and lifted_at is null) then out := out || 'the earlier records are not frozen'::text; end if;
    if b.run_id is null then out := out || 'the earlier records have not been loaded as history'::text; end if;
    if exists (select 1 from public.living_payments where apartment_id = b.apartment_id and payment_date >= b.cutover_date) or exists (select 1 from public.living_expenses where apartment_id = b.apartment_id and expense_date >= b.cutover_date and voided_at is null) then out := out || 'the earlier records contain payments or expenses on or after the cutover'::text; end if;
  end if;
  for i in select * from public.biz_opening_items where batch_id = b.id and decision = 'confirmed' loop
    if i.kind = 'vendor' and coalesce(length(trim(i.party_name)), 0) < 2 then out := out || (i.label || ': no vendor is named'); end if;
    if i.kind = 'recovery' then
      select sum((x->>'amount')::numeric), count(*) filter (where (x->>'cycle_month')::date < b.cutover_date) into v_sum, n from jsonb_array_elements(case when jsonb_typeof(i.detail->'instalments') = 'array' then i.detail->'instalments' else '[]' end) x;
      if v_sum is distinct from i.amount then out := out || (i.label || ': the instalments do not add up to the amount'); end if;
      if n > 0 then out := out || (i.label || ': an instalment falls before the cutover'); end if;
    end if;
  end loop;
  return out;
end $$;
create function public.biz_opening_submit(p_batch uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.biz_opening_batches; v text[];
begin
  b := public.biz_i_opening_batch(p_batch, array['draft']);
  v := public.biz_i_opening_problems(b.id);
  if array_length(v, 1) > 0 then raise exception 'not ready: %', array_to_string(v, '; ') using errcode = '55000'; end if;
  update public.biz_opening_batches set status = 'submitted', submitted_by = auth.uid(), submitted_at = now(), items_hash = public.biz_i_opening_hash(b.id), decided_by = null, decided_at = null, decision_note = null where id = b.id;
  perform public.fnd_audit(b.apartment_id, 'opening_submitted', 'opening_batch', b.id::text, public.biz_i_opening_totals(b.id));
  return public.biz_i_opening_totals(b.id);
end $$;
-- approval under the apartment's monetary rule. The person who submitted may approve only where a single person runs the apartment and its rule allows it.
create function public.biz_opening_decide(p_batch uuid, p_approve boolean, p_note text, p_confirm boolean) returns void language plpgsql security definer set search_path = '' as $$
declare b public.biz_opening_batches; rule jsonb; v text[];
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into b from public.biz_opening_batches where id = p_batch for update;
  if b.id is null or not public.fnd_is_manager(b.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if b.status <> 'submitted' then raise exception 'the opening balances are %', b.status using errcode = '55000'; end if;
  if p_approve is null or p_confirm is distinct from true then raise exception 'confirm the decision explicitly' using errcode = '22023'; end if;
  if p_note is null or length(trim(p_note)) < 10 then raise exception 'a decision note of at least 10 characters is required' using errcode = '22023'; end if;
  rule := public.biz_i_rule(b.apartment_id, 'monetary', current_date);
  if not public.biz_i_user_may_decide(b.apartment_id, auth.uid(), rule) then raise exception 'you may not approve opening balances under the apartment''s approval rule' using errcode = '42501'; end if;
  if p_approve then
    if auth.uid() = b.submitted_by and not (rule->>'mode' <> 'maker_checker' and coalesce((rule->>'self')::boolean, false) and public.biz_i_sole_decider(b.apartment_id, rule)) then raise exception 'a different person must approve the opening balances' using errcode = '42501'; end if;
    if b.items_hash is distinct from public.biz_i_opening_hash(b.id) then raise exception 'the items changed after they were submitted' using errcode = '40001'; end if;
    v := public.biz_i_opening_problems(b.id);
    if array_length(v, 1) > 0 then raise exception 'not ready: %', array_to_string(v, '; ') using errcode = '55000'; end if;
  end if;
  update public.biz_opening_batches set status = case when p_approve then 'approved' else 'draft' end, decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = b.id;
  perform public.fnd_audit(b.apartment_id, case when p_approve then 'opening_approved' else 'opening_returned' end, 'opening_batch', b.id::text, jsonb_build_object('note', trim(p_note), 'totals', public.biz_i_opening_totals(b.id)));
end $$;
create function public.biz_opening_withdraw(p_batch uuid, p_reason text, p_cancel boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare b public.biz_opening_batches;
begin
  b := public.biz_i_opening_batch(p_batch, array['draft', 'submitted', 'approved']);
  if p_reason is null or length(trim(p_reason)) < 5 then raise exception 'a reason is required' using errcode = '22023'; end if;
  update public.biz_opening_batches set status = case when p_cancel then 'cancelled' else 'draft' end where id = b.id;
  perform public.fnd_audit(b.apartment_id, case when p_cancel then 'opening_cancelled' else 'opening_withdrawn' end, 'opening_batch', b.id::text, jsonb_build_object('was', b.status, 'reason', trim(p_reason)));
end $$;
create function public.biz_opening_post(p_batch uuid, p_confirm boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.biz_opening_batches; i record; d date; v text[]; a text; r jsonb; e jsonb; v_party uuid; v_exp uuid; v_per uuid; v_bill uuid; v_n int := 0; v_fund text;
begin
  b := public.biz_i_opening_batch(p_batch, array['approved', 'posted']);
  if b.status = 'posted' then return jsonb_build_object('batch', b.id, 'replayed', true); end if;
  if p_confirm is distinct from true then raise exception 'confirm explicitly: posting cannot be undone' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || b.apartment_id::text, 0));
  if b.items_hash is distinct from public.biz_i_opening_hash(b.id) then raise exception 'the items changed after they were approved' using errcode = '40001'; end if;
  v := public.biz_i_opening_problems(b.id);
  if array_length(v, 1) > 0 then raise exception 'not ready: %', array_to_string(v, '; ') using errcode = '55000'; end if;
  d := b.cutover_date - 1;
  perform set_config('biz.opening_batch', b.id::text, true);
  if exists (select 1 from public.biz_opening_items where batch_id = b.id and kind = 'dues' and decision = 'confirmed') then
    insert into public.biz_maint_periods (apartment_id, month, seq, status, period_kind, created_by, publication_date, due_date) values (b.apartment_id, date_trunc('month', d)::date, 1, 'draft', 'opening', auth.uid(), d, b.cutover_date) returning id into v_per;
  end if;
  for i in select * from public.biz_opening_items where batch_id = b.id and decision = 'confirmed' and kind <> 'meter_reading' order by item_key loop
    v_party := null; v_exp := null; v_bill := null;
    insert into public.fnd_funds (apartment_id, code, name, kind) values (b.apartment_id, i.fund_code, coalesce(i.fund_name, i.label), i.fund_kind) on conflict (apartment_id, code) do nothing;
    if i.kind = 'vendor' then
      select id into v_party from public.fnd_parties where apartment_id = b.apartment_id and kind = 'vendor' and lower(name) = lower(trim(i.party_name)) order by id limit 1;
      if v_party is null then insert into public.fnd_parties (apartment_id, kind, name) values (b.apartment_id, 'vendor', trim(i.party_name)) returning id into v_party; end if;
    end if;
    a := case i.kind when 'dues' then 'MAINT_RECEIVABLE' when 'advance' then 'RESIDENT_ADVANCE' when 'reimbursement' then 'REIMBURSEMENT_PAYABLE' when 'vendor' then 'VENDOR_PAYABLE' when 'bank' then 'BANK' when 'cash' then 'CASH' when 'prepaid' then 'PREPAID_EXPENSE' when 'fixed_asset' then 'FIXED_ASSET' else 'OPENING_BALANCE' end;
    -- assets (and a positive bank or cash balance) are debits; what the apartment owes is a credit. A recovery still to bill is an obligation, not a balance: it is recorded against itself so it is traceable and moves nothing.
    e := jsonb_build_array(
      jsonb_strip_nulls(jsonb_build_object('account', a, 'fund', i.fund_code, 'side', case when i.kind in ('dues', 'prepaid', 'fixed_asset', 'recovery') or (i.kind in ('bank', 'cash') and i.amount > 0) then 'debit' else 'credit' end, 'amount', abs(i.amount), 'flat', case when i.kind in ('dues', 'advance', 'reimbursement') then i.flat_id end, 'party', v_party)),
      jsonb_build_object('account', 'OPENING_BALANCE', 'fund', i.fund_code, 'side', case when i.kind in ('dues', 'prepaid', 'fixed_asset', 'recovery') or (i.kind in ('bank', 'cash') and i.amount > 0) then 'credit' else 'debit' end, 'amount', abs(i.amount)));
    r := public.fnd_post_transaction(b.apartment_id, 'biz:opening:' || i.id, d, 'opening', left('Opening balance: ' || i.label, 200), 'opening_balance', i.id, e);
    if i.kind = 'dues' then
      insert into public.biz_maint_bills (apartment_id, period_id, flat_id, total, status) values (b.apartment_id, v_per, i.flat_id, i.amount, 'draft') returning id into v_bill;
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, inputs) values (b.apartment_id, v_bill, 'regular', 'Balance brought forward to ' || to_char(d, 'DD Mon YYYY'), i.amount, jsonb_build_object('method', 'opening', 'opening_item', i.id));
    elsif i.kind in ('vendor', 'reimbursement', 'recovery') then
      insert into public.biz_expenses (apartment_id, category_code, party_id, vendor_name, description, amount, expense_date, recognition_date, treatment, funding, fund_code, paid_by_flat_id, status, recovery_decision, created_by, approved_by, approved_at, recognised_txn_id, recognised_at)
        values (b.apartment_id, 'OTHER', v_party, i.party_name, left('Brought forward: ' || i.label, 500), i.amount, d, d, 'operating', case i.kind when 'vendor' then 'payable' when 'reimbursement' then 'resident' else 'bank' end, i.fund_code, case when i.kind = 'reimbursement' then i.flat_id end,
                'recognised', case when i.kind = 'recovery' then 'recover' else 'none' end, b.submitted_by, b.decided_by, b.decided_at, (r->>'txn_id')::uuid, now()) returning id into v_exp;
      if i.kind = 'recovery' then perform public.biz_create_recovery_schedule(v_exp, i.detail->'instalments', null, null, coalesce(i.detail->>'allocation', 'equal')); end if;
    end if;
    update public.biz_opening_items set txn_id = (r->>'txn_id')::uuid, expense_id = v_exp, bill_id = v_bill where id = i.id;
    v_n := v_n + 1;
  end loop;
  if v_per is not null then
    update public.biz_maint_periods set status = 'calculated', calc_hash = public.biz_i_hash_period(v_per), calculated_at = now() where id = v_per;
    update public.biz_maint_bills set status = 'published' where period_id = v_per;
    update public.biz_maint_periods set status = 'published', published_at = now(), published_by = auth.uid() where id = v_per;
  end if;
  update public.biz_opening_batches set status = 'posted', posted_by = auth.uid(), posted_at = now() where id = b.id;
  perform set_config('biz.opening_batch', '', true);
  perform public.fnd_audit(b.apartment_id, 'opening_posted', 'opening_batch', b.id::text, jsonb_build_object('cutover', b.cutover_date, 'items', v_n, 'totals', public.biz_i_opening_totals(b.id)));
  return jsonb_build_object('batch', b.id, 'items', v_n, 'totals', public.biz_i_opening_totals(b.id), 'replayed', false);
end $$;
-- a posted or submitted batch and its items never change behind the workflow's back
create function public.biz_i_guard_opening() returns trigger language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  if tg_table_name = 'biz_opening_batches' then
    if tg_op = 'DELETE' then raise exception 'opening balances are never deleted' using errcode = '55000'; end if;
    if old.status in ('posted', 'cancelled') then raise exception 'these opening balances are %', old.status using errcode = '55000'; end if;
    if new.apartment_id is distinct from old.apartment_id or new.cutover_date is distinct from old.cutover_date then raise exception 'the apartment and the cutover date cannot change' using errcode = '55000'; end if;
    if (old.status, new.status) not in (('draft', 'draft'), ('draft', 'submitted'), ('submitted', 'approved'), ('submitted', 'draft'), ('approved', 'draft'), ('approved', 'posted'), ('draft', 'cancelled'), ('submitted', 'cancelled'), ('approved', 'cancelled')) then raise exception 'opening balances cannot move from % to %', old.status, new.status using errcode = '55000'; end if;
    return new;
  end if;
  select status into s from public.biz_opening_batches where id = case when tg_op = 'INSERT' then new.batch_id else old.batch_id end;
  if tg_op = 'DELETE' then raise exception 'opening items are never deleted' using errcode = '55000'; end if;
  if s = 'draft' then return new; end if;
  -- while posting, only the links to what was posted may be filled in, once
  if tg_op = 'UPDATE' and s = 'approved' and old.txn_id is null and (to_jsonb(new) - '{txn_id,expense_id,bill_id}'::text[]) = (to_jsonb(old) - '{txn_id,expense_id,bill_id}'::text[]) then return new; end if;
  raise exception 'the items cannot change once the opening balances are %', s using errcode = '55000';
end $$;
create trigger biz_opening_batches_guard before update or delete on public.biz_opening_batches for each row execute function public.biz_i_guard_opening();
create trigger biz_opening_items_guard before insert or update or delete on public.biz_opening_items for each row execute function public.biz_i_guard_opening();

-- ═══ 6. Reading history and opening balances ═══
create view public.biz_v_opening_batches with (security_barrier = true) as
  select b.*, (select count(*) from public.biz_opening_items i where i.batch_id = b.id) as items, (select count(*) from public.biz_opening_items i where i.batch_id = b.id and i.decision = 'pending') as items_pending,
         case when b.status in ('draft', 'submitted', 'approved') then public.biz_i_opening_problems(b.id) else '{}'::text[] end as problems, public.biz_i_opening_totals(b.id) as totals
    from public.biz_opening_batches b where public.fnd_is_manager(b.apartment_id);
create view public.biz_v_opening_items with (security_barrier = true) as
  select i.*, f.flat_no from public.biz_opening_items i left join public.living_flats f on f.id = i.flat_id where public.fnd_is_manager(i.apartment_id);
-- managers see every old record; a resident sees their own flat's bills, payments and water, without other people's details
create view public.biz_v_earlier_records with (security_barrier = true) as
  select r.id, r.apartment_id, r.flat_id, f.flat_no, r.record_type, r.month, r.occurred_on, r.amount, r.amount_basis, r.label, r.source_table, r.source_key, case when public.fnd_is_manager(r.apartment_id) then r.payload end as payload, r.evidence
    from public.biz_legacy_records r left join public.living_flats f on f.id = r.flat_id
   where public.fnd_is_manager(r.apartment_id) or (r.flat_id in (select public.fnd_my_flat_ids(r.apartment_id)) and r.record_type in ('bill', 'payment', 'water_reading', 'water_charge'));
create view public.biz_v_cutover with (security_barrier = true) as
  select b.apartment_id, b.cutover_date, b.status, b.posted_at from public.biz_opening_batches b where b.status = 'posted' and public.fnd_is_member(b.apartment_id);
-- the time before the cutover, reported apart from the ledger and never added to it
create function public.biz_earlier_summary(p_apartment uuid, p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_cut date; v_to date;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'the start date must be on or before the end date' using errcode = '22023'; end if;
  select cutover_date into v_cut from public.biz_opening_batches where apartment_id = p_apartment and status <> 'cancelled';
  v_to := least(p_to, coalesce(v_cut - 1, p_to));
  return jsonb_build_object('cutover_date', v_cut, 'from', p_from, 'to', v_to, 'source', 'previous application, as stored', 'included_in_ledger_totals', false,
    'records', (select coalesce(jsonb_agg(x order by x->>'month', x->>'record_type'), '[]') from (
      select jsonb_build_object('month', date_trunc('month', coalesce(month, occurred_on))::date, 'record_type', record_type, 'records', count(*), 'amount_recorded', sum(amount), 'amounts_not_stored', count(*) filter (where amount_basis in ('not_stored', 'unreadable'))) x
        from public.biz_legacy_records where apartment_id = p_apartment and coalesce(occurred_on, month) between p_from and v_to and amount_basis <> 'not_money' group by date_trunc('month', coalesce(month, occurred_on))::date, record_type) q));
end $$;

-- ═══ 7. Two reports corrected (the bodies are the released ones with the marked change only) ═══
do $$
declare f text; old text; new text;
begin
  -- 7a. an apartment on the legacy water rule has no separate "individual charges" in its snapshot: what it billed is "recoverable". Brought-forward expenses are not expenditure of the month.
  f := pg_get_functiondef('public.biz_i_period_financial_report(uuid,date)'::regprocedure);
  old := '''individual_charges'', w.individual_charges,'; new := '''individual_charges'', case when w.tariff_id is null and w.fixed_tariff_id is null then w.recoverable else w.individual_charges end,';
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'biz_i_period_financial_report is not the expected version (water)'; end if;
  f := replace(f, old, new);
  old := 'e.recognition_date >= m0 and e.recognition_date < m1 group by e.treatment'; new := 'e.recognition_date >= m0 and e.recognition_date < m1 and not exists (select 1 from public.biz_opening_items oi where oi.expense_id = e.id) group by e.treatment';
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'biz_i_period_financial_report is not the expected version (expenses)'; end if;
  f := replace(f, old, new);
  -- opening balances are where the cash started, not money received or paid in the month they were entered
  old := 'filter (where t.txn_date < m0)';
  new := 'filter (where t.txn_date < m0 or (t.txn_date < m1 and t.kind = ''opening'' and t.source_type = ''opening_balance''))';
  if (length(f) - length(replace(f, old, ''))) <> 2 * length(old) then raise exception 'biz_i_period_financial_report is not the expected version (cash)'; end if;
  f := replace(f, old, new);
  old := 'filter (where e.side = ''debit'' and t.txn_date >= m0 and t.txn_date < m1)';
  new := 'filter (where e.side = ''debit'' and t.txn_date >= m0 and t.txn_date < m1 and (t.kind = ''opening'' and t.source_type = ''opening_balance'') is not true)';
  if (length(f) - length(replace(f, old, ''))) <> 2 * length(old) then raise exception 'biz_i_period_financial_report is not the expected version (cash)'; end if;
  f := replace(f, old, new);
  old := 'filter (where e.side = ''credit'' and t.txn_date >= m0 and t.txn_date < m1)';
  new := 'filter (where e.side = ''credit'' and t.txn_date >= m0 and t.txn_date < m1 and (t.kind = ''opening'' and t.source_type = ''opening_balance'') is not true)';
  if (length(f) - length(replace(f, old, ''))) <> 2 * length(old) then raise exception 'biz_i_period_financial_report is not the expected version (cash)'; end if;
  f := replace(f, old, new);
  old := 'and t.txn_date >= m0 and t.txn_date < m1 group by t.kind order by t.kind';
  new := 'and t.txn_date >= m0 and t.txn_date < m1 and (t.kind = ''opening'' and t.source_type = ''opening_balance'') is not true group by t.kind order by t.kind';
  if (length(f) - length(replace(f, old, ''))) <> 1 * length(old) then raise exception 'biz_i_period_financial_report is not the expected version (cash)'; end if;
  f := replace(f, old, new);
  old := 'd_cash := (cash_total->>''closing'')::numeric - (cash_total->>''opening'')::numeric;';
  new := 'd_cash := public.biz_i_ledger_balance(p_apartment, ''BANK'', null, m1) + public.biz_i_ledger_balance(p_apartment, ''CASH'', null, m1) - public.biz_i_ledger_balance(p_apartment, ''BANK'', null, m0) - public.biz_i_ledger_balance(p_apartment, ''CASH'', null, m0);';
  if (length(f) - length(replace(f, old, ''))) <> 1 * length(old) then raise exception 'biz_i_period_financial_report is not the expected version (cash)'; end if;
  f := replace(f, old, new);
  execute f;
  -- 7b. an opening balance is not a payment, so it is not "missing from the bank statement"
  f := pg_get_functiondef('public.biz_i_bank_reconcile(uuid,uuid,date,numeric)'::regprocedure);
  old := 'where t.apartment_id = p_apartment and t.txn_date <= p_as_of and n.net <> 0)'; new := 'where t.apartment_id = p_apartment and t.txn_date <= p_as_of and n.net <> 0 and not (t.kind = ''opening'' and t.source_type = ''opening_balance''))';
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'biz_i_bank_reconcile is not the expected version'; end if;
  execute replace(f, old, new);
  f := pg_get_viewdef('public.biz_v_bank_book_items'::regclass);
  old := 'WHERE ((a.kind = ''bank''::text)'; new := 'WHERE ((NOT ((t.kind = ''opening''::text) AND (t.source_type = ''opening_balance''::text))) AND (a.kind = ''bank''::text)';
  if position(old in f) = 0 then raise exception 'biz_v_bank_book_items is not the expected version'; end if;
  execute 'create or replace view public.biz_v_bank_book_items with (security_barrier = true) as ' || replace(f, old, new);
end $$;

-- ═══ 8. Privileges ═══
do $$
declare f record; v text;
begin
  foreach v in array array['biz_v_opening_batches', 'biz_v_opening_items', 'biz_v_earlier_records', 'biz_v_cutover'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'biz\_opening\_%' or p.proname like 'biz\_i\_opening\_%' or p.proname in ('biz_earlier_summary', 'biz_i_guard_legacy_freeze', 'biz_i_guard_freeze_row', 'biz_i_guard_opening_ledger', 'biz_i_guard_opening_period', 'biz_i_guard_opening')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if has_table_privilege('authenticated', 'public.biz_opening_items', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_opening_seed(uuid)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
