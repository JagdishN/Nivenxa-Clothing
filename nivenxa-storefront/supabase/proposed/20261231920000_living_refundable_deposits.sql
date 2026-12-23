-- NIVENXA LIVING: REFUNDABLE DEPOSITS (package 7a, v1). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 6z. It edits no earlier file and changes no financial record.
-- Owner decision (Dec 2026): refundable deposits are part of this release. Do not assume existing apartments hold none.
--   1. A deposit is money held for somebody and owed back: a LIABILITY (account DEPOSITS_HELD), never income. Purposes are configurable
--      (facility booking, renovation, move in, move out, access card, other, plus the apartment's own). A deposit names its payer, and the
--      flat when there is one.
--   2. Money moves only as money entries (package 6w), so the apartment's approval rule, documents, reversal, audit history and receipts all
--      apply unchanged: collection (Dr bank or cash, Cr deposits held), refund in full or in part (Dr deposits held, Cr bank or cash), and an
--      authorised deduction (Dr deposits held, Cr other income, category "Deduction from a deposit": the apartment keeps that part as income).
--   3. Never more out than in: refunds and deductions, including those still waiting for approval, cannot exceed what is held. The check runs
--      when it is recorded and again when it is posted, under the apartment's lock, so two people refunding at once cannot over-refund. The same
--      key replays; the same key with different figures is refused.
--   4. A collection gets a numbered receipt like any payment (package 6x). Reversing a collection is refused while any of it has been refunded
--      or deducted.
--   5. Reports: the monthly report's bridge to cash counts the movement in deposits held (otherwise it would not close), and the closing balance
--      of deposits held is shown on its own.
--   6. Existing deposits: the opening balances (package 6u) gain a "refundable deposit" item and a question every apartment must answer
--      ("no other refundable deposits held"). Posting one creates the deposit with its opening amount.
do $$
begin
  if to_regclass('public.biz_opening_reviewers') is null then raise exception 'package 6z must be applied first'; end if;
  if to_regclass('public.biz_deposits') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Ledger: a kind, an account and an income category ═══
do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.fnd_ledger_transactions'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%other_income%';
  execute format('alter table public.fnd_ledger_transactions drop constraint %I', c);
end $$;
alter table public.fnd_ledger_transactions add constraint fnd_ledger_transactions_kind_check check (kind in ('opening', 'expense_recognition', 'expense_payment', 'capital_expenditure', 'prepaid_payment', 'prepaid_release', 'bill_publication', 'recovery_billing', 'resident_payment',
  'advance_application', 'reimbursement', 'transfer', 'adjustment', 'reversal', 'refund', 'other_income', 'deposit'));
insert into public.fnd_ledger_accounts (apartment_id, code, name, type) select apartment_id, 'DEPOSITS_HELD', 'Refundable deposits held', 'liability' from public.fnd_ledger_accounts where code = 'BANK' on conflict (apartment_id, code) do nothing;
do $$
declare f text := pg_get_functiondef('public.fnd_init_apartment(uuid)'::regprocedure); old text := '(''OTHER_INCOME'', ''Other income'', ''income''),';
begin
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'fnd_init_apartment is not the expected version'; end if;
  execute replace(f, old, old || ' (''DEPOSITS_HELD'', ''Refundable deposits held'', ''liability''),');
end $$;
insert into public.biz_income_categories (apartment_id, code, name, event_only) values (null, 'DEPOSIT_DEDUCTION', 'Deduction from a refundable deposit', false);

-- ═══ 2. Tables ═══
create table public.biz_deposit_purposes (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid references public.living_apartments (id) on delete restrict,   -- null: standard, for every apartment
  code text not null check (code ~ '^[A-Z][A-Z0-9_]{1,40}$'), name text not null check (length(trim(name)) between 2 and 80),
  active boolean not null default true, created_by uuid, created_at timestamptz not null default now(),
  unique nulls not distinct (apartment_id, code)
);
insert into public.biz_deposit_purposes (apartment_id, code, name) values (null, 'FACILITY_BOOKING', 'Facility or hall booking'), (null, 'RENOVATION', 'Renovation or interior work'), (null, 'MOVE_IN', 'Moving in'),
  (null, 'MOVE_OUT', 'Moving out'), (null, 'ACCESS_CARD', 'Access card or key'), (null, 'OTHER', 'Other');
create table public.biz_deposits (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  purpose_code text not null,
  flat_id uuid, payer_name text not null check (length(trim(payer_name)) between 2 and 120),
  description text not null check (length(trim(description)) between 3 and 200),
  source text not null check (source in ('collected', 'opening')),
  opening_item_id uuid references public.biz_opening_items (id) on delete restrict, opening_amount numeric(20, 3),
  idem_key text check (length(idem_key) between 6 and 150),
  created_by uuid not null, created_at timestamptz not null default now(),
  unique (id, apartment_id), unique (apartment_id, idem_key), unique (opening_item_id),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  check ((source = 'opening') = (opening_item_id is not null and opening_amount is not null)),
  check (opening_amount is null or opening_amount > 0)
);
create index biz_deposits_flat_idx on public.biz_deposits (flat_id) where flat_id is not null;
create trigger biz_deposits_immutable before update or delete on public.biz_deposits for each row execute function public.biz_i_forbid_change();

-- money entries learn three deposit kinds
alter table public.biz_money_entries add column deposit_id uuid;
alter table public.biz_money_entries add constraint biz_money_entries_deposit_fk foreign key (deposit_id, apartment_id) references public.biz_deposits (id, apartment_id) on delete restrict;
create index biz_money_entries_deposit_idx on public.biz_money_entries (deposit_id) where deposit_id is not null;
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.biz_money_entries'::regclass and contype = 'c' and (pg_get_constraintdef(oid) like '%prepaid_release%' or pg_get_constraintdef(oid) like '%CASE kind%') loop
    execute format('alter table public.biz_money_entries drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.biz_money_entries add constraint biz_money_entries_kind_check check (kind in ('income', 'transfer', 'prepaid_release', 'deposit_received', 'deposit_refund', 'deposit_deduction'));
alter table public.biz_money_entries add constraint biz_money_entries_shape_check check (case kind
  when 'income' then category_code is not null and account is not null and payer_kind is not null and method is not null and to_account is null and to_fund_code is null and expense_id is null and deposit_id is null
  when 'transfer' then category_code is null and account is not null and to_account is not null and to_fund_code is not null and (account <> to_account or fund_code <> to_fund_code) and payer_kind is null and expense_id is null and deposit_id is null
  when 'prepaid_release' then expense_id is not null and account is null and payer_kind is null and deposit_id is null
  when 'deposit_received' then deposit_id is not null and account is not null and method is not null and payer_kind in ('resident', 'outside') and category_code is null and to_account is null and expense_id is null
  when 'deposit_refund' then deposit_id is not null and account is not null and method is not null and payer_kind is null and category_code is null and to_account is null and expense_id is null
  else deposit_id is not null and category_code = 'DEPOSIT_DEDUCTION' and account is null and method is null and payer_kind is null and to_account is null and expense_id is null end);

-- ═══ 3. Helpers ═══
-- what a deposit still holds: collections posted, less refunds and deductions posted or waiting (a waiting one is reserved). p_skip leaves one entry out.
create function public.biz_i_deposit_held(p_deposit uuid, p_skip uuid default null) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select opening_amount from public.biz_deposits where id = p_deposit), 0)
       + coalesce(sum(m.amount) filter (where m.kind = 'deposit_received' and m.status in ('posted', 'reversal_waiting')), 0)
       - coalesce(sum(m.amount) filter (where m.kind in ('deposit_refund', 'deposit_deduction') and m.status in ('waiting', 'posted', 'reversal_waiting')), 0)
    from public.biz_money_entries m where m.deposit_id = p_deposit and m.id is distinct from p_skip
$$;
create function public.biz_i_deposit_check(p_entry uuid) returns void language plpgsql stable security definer set search_path = '' as $$
declare m public.biz_money_entries; d public.biz_deposits; v_held numeric;
begin
  select * into m from public.biz_money_entries where id = p_entry;
  select * into d from public.biz_deposits where id = m.deposit_id and apartment_id = m.apartment_id;
  if d.id is null then raise exception 'that deposit does not exist' using errcode = '22023'; end if;
  if m.kind = 'deposit_received' then return; end if;
  if m.kind = 'deposit_deduction' and length(trim(m.description)) < 10 then raise exception 'say why this is kept (at least 10 characters)' using errcode = '22023'; end if;
  v_held := public.biz_i_deposit_held(d.id, m.id);
  if m.amount > v_held then raise exception 'this deposit holds only % (refunds and deductions waiting for approval are counted)', round(greatest(v_held, 0), public.biz_i_digits(m.apartment_id, m.entry_date)) using errcode = '55000'; end if;
end $$;

-- ═══ 4. Money-entry functions learn the deposit kinds (each is the released body with the marked change only) ═══
create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare f text := pg_get_functiondef(p_fn);
begin
  if (length(f) - length(replace(f, p_old, ''))) <> length(p_old) then raise exception '% is not the expected version (%)', p_fn, left(p_old, 60); end if;
  execute replace(f, p_old, p_new);
end $$;
do $$
declare old text;
begin
  -- checks: deposit rules; nobody records the deduction category as ordinary income
  old := '  elsif m.kind = ''transfer'' then
    if not exists (select 1 from public.fnd_funds where apartment_id = m.apartment_id and code = m.to_fund_code)';
  perform pg_temp.swap('public.biz_i_money_check(uuid)', old, '  elsif m.kind like ''deposit\_%'' then
    perform public.biz_i_deposit_check(m.id);
' || old);
  perform pg_temp.swap('public.biz_i_money_check(uuid)', 'if cat.id is null or not cat.active then', 'if cat.id is null or not cat.active or cat.code = ''DEPOSIT_DEDUCTION'' then');
  -- posting
  old := '  elsif m.kind = ''transfer'' then
    x := jsonb_build_array(';
  perform pg_temp.swap('public.biz_i_money_post(uuid)', old, '  elsif m.kind like ''deposit\_%'' then
    x := case m.kind
      when ''deposit_received'' then jsonb_build_array(jsonb_build_object(''account'', m.account, ''fund'', m.fund_code, ''side'', ''debit'', ''amount'', m.amount), jsonb_build_object(''account'', ''DEPOSITS_HELD'', ''fund'', m.fund_code, ''side'', ''credit'', ''amount'', m.amount))
      when ''deposit_refund'' then jsonb_build_array(jsonb_build_object(''account'', ''DEPOSITS_HELD'', ''fund'', m.fund_code, ''side'', ''debit'', ''amount'', m.amount), jsonb_build_object(''account'', m.account, ''fund'', m.fund_code, ''side'', ''credit'', ''amount'', m.amount))
      else jsonb_build_array(jsonb_build_object(''account'', ''DEPOSITS_HELD'', ''fund'', m.fund_code, ''side'', ''debit'', ''amount'', m.amount), jsonb_build_object(''account'', ''OTHER_INCOME'', ''fund'', m.fund_code, ''side'', ''credit'', ''amount'', m.amount, ''category'', ''DEPOSIT_DEDUCTION'')) end;
    r := public.fnd_post_transaction(m.apartment_id, ''biz:money:'' || m.id, m.entry_date, ''deposit'', m.description, ''money_entry'', m.id, x);
' || old);
  -- reversing a collection is refused while any of it has been refunded or deducted
  old := '  r := public.fnd_post_reversal(m.apartment_id, ''biz:moneyrev:'' || m.id, m.txn_id, m.reversal_date, m.reversal_reason);';
  perform pg_temp.swap('public.biz_i_money_reverse(uuid)', old, '  if m.kind = ''deposit_received'' and public.biz_i_deposit_held(m.deposit_id, m.id) < 0 then raise exception ''part of this deposit has been refunded or kept; reverse those first'' using errcode = ''55000''; end if;
' || old);
  -- replay compares the deposit too, and it is stored
  perform pg_temp.swap('public.biz_i_money_record(public.biz_money_entries)', '(o.category_code, o.account, o.to_account, o.to_fund_code, o.expense_id, o.payer_flat_id) is not distinct from (m.category_code, m.account, m.to_account, m.to_fund_code, m.expense_id, m.payer_flat_id)',
    '(o.category_code, o.account, o.to_account, o.to_fund_code, o.expense_id, o.payer_flat_id, o.deposit_id) is not distinct from (m.category_code, m.account, m.to_account, m.to_fund_code, m.expense_id, m.payer_flat_id, m.deposit_id)');
  perform pg_temp.swap('public.biz_i_money_record(public.biz_money_entries)', 'policy_mode, recorded_by, idem_key, replaces_entry_id)', 'policy_mode, recorded_by, idem_key, replaces_entry_id, deposit_id)');
  perform pg_temp.swap('public.biz_i_money_record(public.biz_money_entries)', 'auth.uid(), m.idem_key, m.replaces_entry_id) returning id into v;', 'auth.uid(), m.idem_key, m.replaces_entry_id, m.deposit_id) returning id into v;');
  -- receipts: a deposit collected gets one, like a payment
  perform pg_temp.swap('public.biz_i_receipt_write(uuid,uuid,uuid)', 'if m.id is null or m.kind <> ''income'' or m.txn_id is null', 'if m.id is null or m.kind not in (''income'', ''deposit_received'') or m.txn_id is null');
  old := '    x := x || jsonb_build_object(''kind'', ''income'', ''payer_name'', m.payer_name, ''method'', m.method, ''reference'', m.reference, ''lines'', jsonb_build_array(jsonb_build_object(''for'', ''income'', ''category'', m.category_code, ''category_name'', v_cat, ''fund'', v_fund, ''description'', m.description, ''amount'', m.amount)));
  end if;';
  perform pg_temp.swap('public.biz_i_receipt_write(uuid,uuid,uuid)', old, '    if m.kind = ''deposit_received'' then
      select pp.name into v_cat from public.biz_deposits dd join public.biz_deposit_purposes pp on pp.code = dd.purpose_code and (pp.apartment_id = dd.apartment_id or pp.apartment_id is null) where dd.id = m.deposit_id order by pp.apartment_id nulls last limit 1;
      x := x || jsonb_build_object(''kind'', ''deposit'', ''payer_name'', m.payer_name, ''method'', m.method, ''reference'', m.reference, ''refundable'', true, ''lines'', jsonb_build_array(jsonb_build_object(''for'', ''deposit'', ''purpose_name'', v_cat, ''description'', m.description, ''amount'', m.amount)));
    else
      x := x || jsonb_build_object(''kind'', ''income'', ''payer_name'', m.payer_name, ''method'', m.method, ''reference'', m.reference, ''lines'', jsonb_build_array(jsonb_build_object(''for'', ''income'', ''category'', m.category_code, ''category_name'', v_cat, ''fund'', v_fund, ''description'', m.description, ''amount'', m.amount)));
    end if;
  end if;');
  -- the monthly report: deposits held are part of the bridge to cash, and their closing balance is shown
  old := 'd_other := d_cash - ((v_inc - v_exp) - d_rec - d_prep - d_fix + d_vp + d_rp + d_adv + d_eq);';
  perform pg_temp.swap('public.biz_i_period_financial_report(uuid,date)', old, 'd_other := d_cash - ((v_inc - v_exp) - d_rec - d_prep - d_fix + d_vp + d_rp + d_adv + d_eq - (public.biz_i_ledger_balance(p_apartment, ''DEPOSITS_HELD'', null, m1) - public.biz_i_ledger_balance(p_apartment, ''DEPOSITS_HELD'', null, m0)));');
  perform pg_temp.swap('public.biz_i_period_financial_report(uuid,date)', '''plus_increase_in_resident_advances'', d_adv,', '''plus_increase_in_resident_advances'', d_adv, ''plus_increase_in_refundable_deposits'', -(public.biz_i_ledger_balance(p_apartment, ''DEPOSITS_HELD'', null, m1) - public.biz_i_ledger_balance(p_apartment, ''DEPOSITS_HELD'', null, m0)),');
  perform pg_temp.swap('public.biz_i_period_financial_report(uuid,date)', '''resident_advances_closing'', -public.biz_i_ledger_balance(p_apartment, ''RESIDENT_ADVANCE'', null, m1),', '''resident_advances_closing'', -public.biz_i_ledger_balance(p_apartment, ''RESIDENT_ADVANCE'', null, m1), ''refundable_deposits_closing'', -public.biz_i_ledger_balance(p_apartment, ''DEPOSITS_HELD'', null, m1),');
  -- opening balances: a refundable deposit is an item of its own and a question every new preparation asks
  perform pg_temp.swap('public.biz_i_opening_seed(uuid)', '(p_batch, v_apt, ''declaration:other''', '(p_batch, v_apt, ''declaration:deposits'', ''declaration'', ''OPERATING'', ''operating'', ''No other refundable deposits held'', ''unknown''), (p_batch, v_apt, ''declaration:other''');
  perform pg_temp.swap('public.biz_opening_add(uuid,text,text,numeric,text,uuid,text,text,text,jsonb)', 'if p_kind not in (''reimbursement'', ''vendor'', ''bank'', ''cash'', ''prepaid'', ''fixed_asset'', ''recovery'', ''meter_reading'')', 'if p_kind not in (''reimbursement'', ''vendor'', ''bank'', ''cash'', ''prepaid'', ''fixed_asset'', ''recovery'', ''meter_reading'', ''deposit'')');
  perform pg_temp.swap('public.biz_opening_add(uuid,text,text,numeric,text,uuid,text,text,text,jsonb)', 'if p_kind = ''vendor'' and coalesce(length(trim(p_party)), 0) < 2 then', 'if p_kind = ''deposit'' and (coalesce(length(trim(p_party)), 0) < 2 or not exists (select 1 from public.biz_deposit_purposes x where x.code = p_detail->>''purpose'' and (x.apartment_id = b.apartment_id or x.apartment_id is null) and x.active)) then raise exception ''name who paid the deposit and give its purpose'' using errcode = ''22023''; end if;
  if p_kind = ''vendor'' and coalesce(length(trim(p_party)), 0) < 2 then');
  perform pg_temp.swap('public.biz_opening_post(uuid,boolean)', 'when ''fixed_asset'' then ''FIXED_ASSET'' else ''OPENING_BALANCE'' end;', 'when ''fixed_asset'' then ''FIXED_ASSET'' when ''deposit'' then ''DEPOSITS_HELD'' else ''OPENING_BALANCE'' end;');
  perform pg_temp.swap('public.biz_opening_post(uuid,boolean)', '    update public.biz_opening_items set txn_id = (r->>''txn_id'')::uuid, expense_id = v_exp, bill_id = v_bill where id = i.id;', '    if i.kind = ''deposit'' then
      insert into public.biz_deposits (apartment_id, purpose_code, flat_id, payer_name, description, source, opening_item_id, opening_amount, created_by) values (b.apartment_id, i.detail->>''purpose'', i.flat_id, i.party_name, left(''Held at cutover: '' || i.label, 200), ''opening'', i.id, i.amount, auth.uid());
    end if;
    update public.biz_opening_items set txn_id = (r->>''txn_id'')::uuid, expense_id = v_exp, bill_id = v_bill where id = i.id;');
end $$;
drop function pg_temp.swap(regprocedure, text, text);
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.biz_opening_items'::regclass and contype = 'c' and (pg_get_constraintdef(oid) like '%fixed_asset%' or (pg_get_constraintdef(oid) like '%meter_reading%' and pg_get_constraintdef(oid) like '%flat_id IS NOT NULL%')) loop
    execute format('alter table public.biz_opening_items drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.biz_opening_items add constraint biz_opening_items_kind_check check (kind in ('dues', 'advance', 'reimbursement', 'vendor', 'bank', 'cash', 'prepaid', 'fixed_asset', 'recovery', 'meter_reading', 'declaration', 'deposit'));
alter table public.biz_opening_items add constraint biz_opening_items_flat_check check (case when kind in ('dues', 'advance', 'reimbursement', 'meter_reading') then flat_id is not null when kind = 'deposit' then true else flat_id is null end);

create function public.biz_i_trg_receipt_deposit() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.biz_i_receipt_write(null, new.id, coalesce(auth.uid(), new.recorded_by)); return null; end $$;
create constraint trigger biz_receipt_for_deposit after update on public.biz_money_entries deferrable initially deferred for each row when (new.kind = 'deposit_received' and old.status = 'waiting' and new.status = 'posted') execute function public.biz_i_trg_receipt_deposit();

-- ═══ 5. What people do ═══
create function public.biz_add_deposit_purpose(p_apartment uuid, p_code text, p_name text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_code is null or p_code !~ '^[A-Z][A-Z0-9_]{1,40}$' or p_name is null or length(trim(p_name)) not between 2 and 80 then raise exception 'give a short code in capitals and a name' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_deposit_purposes where (apartment_id is null or apartment_id = p_apartment) and code = p_code) then raise exception 'that code is already used' using errcode = '22023'; end if;
  insert into public.biz_deposit_purposes (apartment_id, code, name, created_by) values (p_apartment, p_code, trim(p_name), auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'deposit_purpose_added', 'deposit_purpose', v::text, jsonb_build_object('code', p_code));
  return v;
end $$;
create function public.biz_set_deposit_purpose_active(p_purpose uuid, p_active boolean) returns void language plpgsql security definer set search_path = '' as $$
declare x public.biz_deposit_purposes;
begin
  select * into x from public.biz_deposit_purposes where id = p_purpose and apartment_id is not null;
  if x.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(x.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.biz_deposit_purposes set active = coalesce(p_active, false) where id = x.id;
  perform public.fnd_audit(x.apartment_id, 'deposit_purpose_changed', 'deposit_purpose', x.id::text, jsonb_build_object('active', p_active));
end $$;
-- collect a deposit: the deposit and its collection are recorded together; the collection follows the approval rule
create function public.biz_collect_deposit(p_apartment uuid, p_key text, p_date date, p_purpose text, p_amount numeric, p_account text, p_method text, p_payer_name text, p_flat uuid, p_description text, p_reference text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.biz_deposits; m public.biz_money_entries; v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(trim(p_key)) < 6 or length(p_key) > 140 then raise exception 'an idempotency key of 6 to 140 characters is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select * into d from public.biz_deposits where apartment_id = p_apartment and idem_key = p_key;
  if d.id is null then
    if not exists (select 1 from public.biz_deposit_purposes x where x.code = p_purpose and (x.apartment_id = p_apartment or x.apartment_id is null) and x.active) then raise exception 'choose a purpose for the deposit' using errcode = '22023'; end if;
    if p_flat is not null and not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
    if p_payer_name is null or length(trim(p_payer_name)) < 2 then raise exception 'name who paid the deposit' using errcode = '22023'; end if;
    if p_description is null or length(trim(p_description)) < 3 then raise exception 'say what the deposit is for' using errcode = '22023'; end if;
    insert into public.biz_deposits (apartment_id, purpose_code, flat_id, payer_name, description, source, idem_key, created_by) values (p_apartment, p_purpose, p_flat, trim(p_payer_name), trim(p_description), 'collected', p_key, auth.uid()) returning id into v;
    perform public.fnd_audit(p_apartment, 'deposit_opened', 'deposit', v::text, jsonb_build_object('purpose', p_purpose, 'flat', p_flat, 'amount', p_amount));
  elsif (d.purpose_code, d.payer_name, d.description) is distinct from (p_purpose, trim(p_payer_name), trim(p_description)) or d.flat_id is distinct from p_flat then
    raise exception 'idempotency key was already used with a different request' using errcode = '23505';
  else v := d.id;
  end if;
  m.apartment_id := p_apartment; m.kind := 'deposit_received'; m.amount := p_amount; m.entry_date := p_date; m.account := p_account; m.fund_code := 'OPERATING'; m.method := p_method;
  m.payer_kind := case when p_flat is null then 'outside' else 'resident' end; m.payer_flat_id := p_flat; m.payer_name := p_payer_name; m.reference := p_reference; m.deposit_id := v;
  m.description := left('Deposit: ' || trim(p_description), 200); m.idem_key := 'dep:' || p_key;
  return public.biz_i_money_record(m) || jsonb_build_object('deposit_id', v);
end $$;
create function public.biz_refund_deposit(p_deposit uuid, p_key text, p_date date, p_amount numeric, p_account text, p_method text, p_note text, p_reference text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.biz_deposits; m public.biz_money_entries;
begin
  select * into d from public.biz_deposits where id = p_deposit;
  if d.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  m.apartment_id := d.apartment_id; m.kind := 'deposit_refund'; m.amount := p_amount; m.entry_date := p_date; m.account := p_account; m.fund_code := 'OPERATING'; m.method := p_method; m.reference := p_reference; m.deposit_id := d.id;
  m.description := left('Deposit refund: ' || coalesce(nullif(trim(p_note), ''), d.description), 200); m.idem_key := p_key;
  return public.biz_i_money_record(m);
end $$;
create function public.biz_deduct_deposit(p_deposit uuid, p_key text, p_date date, p_amount numeric, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.biz_deposits; m public.biz_money_entries;
begin
  select * into d from public.biz_deposits where id = p_deposit;
  if d.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if p_reason is null or length(trim(p_reason)) < 10 then raise exception 'say why this is kept (at least 10 characters)' using errcode = '22023'; end if;
  m.apartment_id := d.apartment_id; m.kind := 'deposit_deduction'; m.amount := p_amount; m.entry_date := p_date; m.fund_code := 'OPERATING'; m.category_code := 'DEPOSIT_DEDUCTION'; m.deposit_id := d.id;
  m.description := left(trim(p_reason), 200); m.idem_key := p_key;
  return public.biz_i_money_record(m);
end $$;

-- ═══ 6. Views ═══
-- The deduction category is listed so reports can name it, but it can never be chosen for ordinary income (biz_i_money_check refuses it): forms offer only choosable rows.
create or replace view public.biz_v_income_categories with (security_barrier = true) as
  select c.id as category_id, a.id as apartment_id, c.code, c.name, c.event_only, c.active, (c.apartment_id is null) as standard, (c.active and c.code <> 'DEPOSIT_DEDUCTION') as choosable
    from public.biz_income_categories c join public.living_apartments a on (c.apartment_id is null or c.apartment_id = a.id) where public.fnd_is_member(a.id);
create view public.biz_v_deposit_purposes with (security_barrier = true) as
  select p.id as purpose_id, a.id as apartment_id, p.code, p.name, p.active, (p.apartment_id is null) as standard from public.biz_deposit_purposes p join public.living_apartments a on (p.apartment_id is null or p.apartment_id = a.id)
   where public.fnd_is_member(a.id);
-- managers see every deposit; a resident sees the deposits of their own flat
create view public.biz_v_deposits with (security_barrier = true) as
  select d.id as deposit_id, d.apartment_id, d.purpose_code, (select p.name from public.biz_deposit_purposes p where p.code = d.purpose_code and (p.apartment_id = d.apartment_id or p.apartment_id is null) order by p.apartment_id nulls last limit 1) as purpose_name,
         d.flat_id, f.flat_no, d.payer_name, d.description, d.source, d.created_at,
         coalesce(d.opening_amount, 0) + coalesce(s.received, 0) as received, coalesce(s.refunded, 0) as refunded, coalesce(s.deducted, 0) as deducted, coalesce(s.waiting_out, 0) as waiting_out, coalesce(s.waiting_in, 0) as waiting_in,
         coalesce(d.opening_amount, 0) + coalesce(s.received, 0) - coalesce(s.refunded, 0) - coalesce(s.deducted, 0) as held,
         case when coalesce(d.opening_amount, 0) + coalesce(s.received, 0) = 0 then 'not_collected'
              when coalesce(d.opening_amount, 0) + coalesce(s.received, 0) - coalesce(s.refunded, 0) - coalesce(s.deducted, 0) = 0 then 'closed'
              when coalesce(s.refunded, 0) + coalesce(s.deducted, 0) > 0 then 'partly_returned' else 'held' end as status
    from public.biz_deposits d left join public.living_flats f on f.id = d.flat_id
    left join lateral (select sum(m.amount) filter (where m.kind = 'deposit_received' and m.status in ('posted', 'reversal_waiting')) received, sum(m.amount) filter (where m.kind = 'deposit_refund' and m.status in ('posted', 'reversal_waiting')) refunded,
                              sum(m.amount) filter (where m.kind = 'deposit_deduction' and m.status in ('posted', 'reversal_waiting')) deducted, sum(m.amount) filter (where m.kind in ('deposit_refund', 'deposit_deduction') and m.status = 'waiting') waiting_out,
                              sum(m.amount) filter (where m.kind = 'deposit_received' and m.status = 'waiting') waiting_in
                         from public.biz_money_entries m where m.deposit_id = d.id) s on true
   where public.fnd_is_manager(d.apartment_id) or (d.flat_id is not null and d.flat_id in (select public.fnd_my_flat_ids(d.apartment_id)));
create view public.biz_v_deposit_entries with (security_barrier = true) as
  select m.id as entry_id, m.apartment_id, m.deposit_id, m.kind, m.amount, m.entry_date, m.account, m.method, m.reference, m.description, m.status, m.recorded_by, m.recorded_at, m.reversal_reason, m.reversal_date,
         (select r.receipt_no from public.biz_receipts r where r.entry_id = m.id) as receipt_no
    from public.biz_money_entries m join public.biz_deposits d on d.id = m.deposit_id
   where public.fnd_is_manager(m.apartment_id) or (d.flat_id is not null and d.flat_id in (select public.fnd_my_flat_ids(d.apartment_id)));

-- ═══ 7. Privileges and assertions ═══
do $$
declare t text; f record;
begin
  foreach t in array array['biz_deposit_purposes', 'biz_deposits'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  create policy biz_deposit_purposes_read on public.biz_deposit_purposes for select to authenticated using (apartment_id is null or public.fnd_is_manager(apartment_id));
  create policy biz_deposits_manager_read on public.biz_deposits for select to authenticated using (public.fnd_is_manager(apartment_id));
  foreach t in array array['biz_v_deposit_purposes', 'biz_v_deposits', 'biz_v_deposit_entries'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
      'biz_i_deposit_held', 'biz_i_deposit_check', 'biz_add_deposit_purpose', 'biz_set_deposit_purpose_active', 'biz_collect_deposit', 'biz_refund_deposit', 'biz_deduct_deposit',
      'biz_i_money_check', 'biz_i_money_post', 'biz_i_money_reverse', 'biz_i_money_record', 'biz_i_receipt_write', 'biz_i_period_financial_report', 'biz_i_opening_seed', 'biz_opening_add', 'biz_opening_post', 'biz_i_trg_receipt_deposit') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
