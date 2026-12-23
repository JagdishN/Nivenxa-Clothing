-- NIVENXA LIVING: OTHER INCOME, TRANSFERS AND PREPAID RELEASE (package 6w, v1). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 6v. It edits no earlier file.
--   1. OTHER INCOME: money the apartment earned that is not a resident's bill (festival contributions, hall hire, sponsorship, bank interest, donations, scrap, other, and the apartment's own categories). It names its category, fund, date, account and payer, and becomes income in the ledger.
--      It is NOT for dues, advances, deposits, reimbursements or money moved between the apartment's own accounts: a payer who owes bills must be confirmed, and a possible duplicate must be confirmed.
--      Money in an event fund is event income; festival contributions may go only to an event fund.
--   2. TRANSFERS between bank and cash, or between funds: never income or spending. A fund cannot give more than it holds.
--   3. PREPAID RELEASE: moves part of a prepaid expense into the month it belongs to, never more than was prepaid.
--   4. APPROVAL is the apartment's expense approval rule: where the person recording may approve their own work it posts at once; otherwise one other person approves. Reversals go through the same rule. Nothing posted is ever deleted.
--   5. Reports: the monthly report counts other income (it ignored it), the statement shows it separately, and its lines can be listed.
do $$
begin
  if to_regclass('public.biz_approval_policy_requests') is null then raise exception 'package 6v must be applied first'; end if;
  if to_regclass('public.biz_money_entries') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Ledger: a kind and an account for other income ═══
alter table public.fnd_ledger_transactions drop constraint fnd_ledger_transactions_kind_check;
alter table public.fnd_ledger_transactions add constraint fnd_ledger_transactions_kind_check check (kind in ('opening', 'expense_recognition', 'expense_payment', 'capital_expenditure', 'prepaid_payment', 'prepaid_release', 'bill_publication', 'recovery_billing', 'resident_payment',
  'advance_application', 'reimbursement', 'transfer', 'adjustment', 'reversal', 'refund', 'other_income'));
insert into public.fnd_ledger_accounts (apartment_id, code, name, type) select apartment_id, 'OTHER_INCOME', 'Other income', 'income' from public.fnd_ledger_accounts where code = 'BANK' on conflict (apartment_id, code) do nothing;
do $$
declare f text := pg_get_functiondef('public.fnd_init_apartment(uuid)'::regprocedure); old text := '(''EVENT_INCOME'', ''Event income'', ''income''),';
begin
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'fnd_init_apartment is not the expected version'; end if;
  execute replace(f, old, old || ' (''OTHER_INCOME'', ''Other income'', ''income''),');
end $$;

-- ═══ 2. Tables ═══
create table public.biz_income_categories (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid references public.living_apartments (id) on delete restrict,   -- null: standard, for every apartment
  code text not null check (code ~ '^[A-Z][A-Z0-9_]{1,40}$'), name text not null check (length(trim(name)) between 2 and 80),
  event_only boolean not null default false, active boolean not null default true,
  created_by uuid, created_at timestamptz not null default now(),
  unique nulls not distinct (apartment_id, code)
);
insert into public.biz_income_categories (apartment_id, code, name, event_only) values (null, 'FESTIVAL', 'Festival or event contribution', true), (null, 'FACILITY', 'Hall or facility hire', false), (null, 'SPONSORSHIP', 'Sponsorship', false),
  (null, 'BANK_INTEREST', 'Bank interest', false), (null, 'DONATION', 'Donation', false), (null, 'SCRAP', 'Scrap sale', false), (null, 'MISC', 'Other', false);
create table public.biz_money_entries (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  kind text not null check (kind in ('income', 'transfer', 'prepaid_release')),
  category_code text, amount numeric(20, 3) not null check (amount > 0), entry_date date not null,
  account text check (account in ('BANK', 'CASH')), fund_code text not null default 'OPERATING',
  to_account text check (to_account in ('BANK', 'CASH')), to_fund_code text,
  expense_id uuid references public.biz_expenses (id) on delete restrict,
  payer_kind text check (payer_kind in ('resident', 'outside', 'bank')), payer_flat_id uuid, payer_name text check (length(payer_name) <= 120),
  method text check (method in ('bank_transfer', 'upi', 'cheque', 'cash', 'other')), reference text check (length(reference) <= 120),
  description text not null check (length(trim(description)) between 3 and 200),
  bank_line_id uuid references public.biz_bank_lines (id) on delete restrict,
  status text not null default 'waiting' check (status in ('waiting', 'posted', 'rejected', 'reversal_waiting', 'reversed')),
  policy_mode text not null, recorded_by uuid not null, recorded_at timestamptz not null default now(), idem_key text not null check (length(idem_key) between 6 and 150),
  txn_id uuid, posted_at timestamptz, reversal_by uuid, reversal_reason text, reversal_date date, reversal_txn_id uuid, reversed_at timestamptz,
  replaces_entry_id uuid references public.biz_money_entries (id) on delete restrict,
  unique (id, apartment_id), unique (apartment_id, idem_key),
  foreign key (payer_flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  foreign key (reversal_txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  check ((status in ('posted', 'reversal_waiting', 'reversed')) = (txn_id is not null)),
  check ((status = 'reversed') = (reversal_txn_id is not null)),
  check (status not in ('reversal_waiting', 'reversed') or reversal_reason is not null),
  check (case kind when 'income' then category_code is not null and account is not null and payer_kind is not null and method is not null and to_account is null and to_fund_code is null and expense_id is null
                   when 'transfer' then category_code is null and account is not null and to_account is not null and to_fund_code is not null and (account <> to_account or fund_code <> to_fund_code) and payer_kind is null and expense_id is null
                   else expense_id is not null and account is null and payer_kind is null end),
  check (payer_kind is distinct from 'resident' or payer_flat_id is not null),
  check ((method = 'cash') is not true or account = 'CASH')
);
create index biz_money_entries_apartment_idx on public.biz_money_entries (apartment_id, kind, entry_date);
create index biz_money_entries_expense_idx on public.biz_money_entries (expense_id) where expense_id is not null;
create index biz_money_entries_flat_idx on public.biz_money_entries (payer_flat_id) where payer_flat_id is not null;
create index biz_money_entries_txn_idx on public.biz_money_entries (txn_id) where txn_id is not null;
create table public.biz_money_entry_decisions (
  id bigint generated always as identity primary key,
  entry_id uuid not null, apartment_id uuid not null,
  action text not null check (action in ('record', 'reverse')), approved boolean not null, note text, decided_by uuid not null, decided_at timestamptz not null default now(),
  foreign key (entry_id, apartment_id) references public.biz_money_entries (id, apartment_id) on delete restrict
);
create index biz_money_entry_decisions_entry_idx on public.biz_money_entry_decisions (entry_id);
create table public.biz_money_entry_documents (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null, apartment_id uuid not null, storage_path text not null unique, sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'), mime_type text not null, bytes bigint not null, added_by uuid not null, added_at timestamptz not null default now(),
  removed_by uuid, removed_at timestamptz, removed_reason text check (removed_reason is null or length(trim(removed_reason)) between 3 and 300),
  check ((removed_at is null) = (removed_by is null) and (removed_at is null) = (removed_reason is null)),
  foreign key (entry_id, apartment_id) references public.biz_money_entries (id, apartment_id) on delete restrict
);
create index biz_money_entry_documents_entry_idx on public.biz_money_entry_documents (entry_id);

-- what was recorded never changes: only its status moves forward
create function public.biz_i_guard_money_entry() returns trigger language plpgsql security invoker set search_path = '' as $$
declare moving text[] := array['status', 'txn_id', 'posted_at', 'reversal_by', 'reversal_reason', 'reversal_date', 'reversal_txn_id', 'reversed_at'];
begin
  if tg_op = 'DELETE' then raise exception 'a recorded entry is never deleted; reverse it instead' using errcode = '55000'; end if;
  if (to_jsonb(new) - moving) <> (to_jsonb(old) - moving) then raise exception 'a recorded entry cannot be changed; reverse it and record it again' using errcode = '55000'; end if;
  if new.status <> old.status and not ((old.status = 'waiting' and new.status in ('posted', 'rejected')) or (old.status = 'posted' and new.status in ('reversal_waiting', 'reversed')) or (old.status = 'reversal_waiting' and new.status in ('posted', 'reversed'))) then
    raise exception 'an entry cannot go from % to %', old.status, new.status using errcode = '55000'; end if;
  if old.txn_id is not null and new.txn_id is distinct from old.txn_id then raise exception 'the ledger record of an entry cannot be replaced' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_money_entries_guard before update or delete on public.biz_money_entries for each row execute function public.biz_i_guard_money_entry();
create trigger biz_money_entry_decisions_immutable before update or delete on public.biz_money_entry_decisions for each row execute function public.biz_i_forbid_change();
create trigger biz_money_entry_documents_no_delete before delete on public.biz_money_entry_documents for each row execute function public.biz_i_forbid_change();

-- ═══ 3. Internal helpers ═══
-- may the person recording approve their own work under the apartment's expense approval rule, for this amount?
create function public.biz_i_money_self_ok(p_apartment uuid, p_amount numeric) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare pol jsonb := public.biz_i_policy_for(p_apartment, p_amount);
begin
  return not (pol->>'mode' = 'maker_checker' or (pol->>'mode' = 'threshold' and (pol->>'required')::int = 2) or (pol->>'mode' = 'legacy' and public.biz_i_posters(p_apartment) > 1));
end $$;
create function public.biz_i_fund_holds(p_apartment uuid, p_fund text, p_account text) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id
   where e.apartment_id = p_apartment and a.code = p_account and f.code = p_fund
$$;
-- rules that must hold when an entry is recorded AND when it is posted (it may have waited)
create function public.biz_i_money_check(p_entry uuid) returns void language plpgsql stable security definer set search_path = '' as $$
declare m public.biz_money_entries; v_kind text; e public.biz_expenses; v_done numeric; v_has numeric; cat public.biz_income_categories;
begin
  select * into m from public.biz_money_entries where id = p_entry;
  if m.entry_date > public.biz_apartment_today(m.apartment_id) then raise exception 'the date cannot be in the future' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_opening_batches b where b.apartment_id = m.apartment_id and b.status = 'posted' and m.entry_date < b.cutover_date) then raise exception 'nothing can be dated before the cutover: that time is covered by the opening balances' using errcode = '55000'; end if;
  if m.kind <> 'prepaid_release' then
    select kind into v_kind from public.fnd_funds where apartment_id = m.apartment_id and code = m.fund_code;
    if v_kind is null then raise exception 'that fund does not exist' using errcode = '22023'; end if;
  end if;
  if m.kind = 'income' then
    select * into cat from public.biz_income_categories where code = m.category_code and (apartment_id = m.apartment_id or apartment_id is null) order by apartment_id nulls last limit 1;
    if cat.id is null or not cat.active then raise exception 'that kind of income is not available' using errcode = '22023'; end if;
    if cat.event_only and v_kind <> 'event' then raise exception 'festival and event money goes into the fund of that event' using errcode = '22023'; end if;
  elsif m.kind = 'transfer' then
    if not exists (select 1 from public.fnd_funds where apartment_id = m.apartment_id and code = m.to_fund_code) then raise exception 'that fund does not exist' using errcode = '22023'; end if;
    v_has := public.biz_i_fund_holds(m.apartment_id, m.fund_code, m.account);
    if m.amount > v_has then raise exception 'that fund holds only %', round(greatest(v_has, 0), public.biz_i_digits(m.apartment_id, m.entry_date)) using errcode = '55000'; end if;
  else
    select * into e from public.biz_expenses where id = m.expense_id;
    if e.status <> 'recognised' or e.treatment <> 'prepaid' then raise exception 'only a recorded prepaid expense can be released' using errcode = '55000'; end if;
    if m.entry_date < e.recognition_date then raise exception 'it cannot be released before it was paid for' using errcode = '22023'; end if;
    select coalesce(sum(amount), 0) into v_done from public.biz_money_entries where expense_id = e.id and kind = 'prepaid_release' and status in ('posted', 'reversal_waiting') and id <> m.id;
    if m.amount > e.amount - v_done then raise exception 'only % of this prepaid expense is left', round(e.amount - v_done, public.biz_i_digits(m.apartment_id, m.entry_date)) using errcode = '55000'; end if;
  end if;
end $$;
create function public.biz_i_money_post(p_entry uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.biz_money_entries; r jsonb; x jsonb; e public.biz_expenses; v_kind text; l public.biz_bank_lines;
begin
  select * into m from public.biz_money_entries where id = p_entry for update;
  perform public.biz_i_money_check(m.id);
  if m.kind = 'income' then
    select kind into v_kind from public.fnd_funds where apartment_id = m.apartment_id and code = m.fund_code;
    r := public.fnd_post_transaction(m.apartment_id, 'biz:money:' || m.id, m.entry_date, 'other_income', m.description, 'money_entry', m.id, jsonb_build_array(
      jsonb_build_object('account', m.account, 'fund', m.fund_code, 'side', 'debit', 'amount', m.amount),
      jsonb_build_object('account', case v_kind when 'event' then 'EVENT_INCOME' else 'OTHER_INCOME' end, 'fund', m.fund_code, 'side', 'credit', 'amount', m.amount, 'category', m.category_code)));
  elsif m.kind = 'transfer' then
    x := jsonb_build_array(jsonb_build_object('account', m.to_account, 'fund', m.to_fund_code, 'side', 'debit', 'amount', m.amount), jsonb_build_object('account', m.account, 'fund', m.fund_code, 'side', 'credit', 'amount', m.amount));
    if m.fund_code <> m.to_fund_code then x := x || jsonb_build_array(jsonb_build_object('account', 'INTERFUND', 'fund', m.fund_code, 'side', 'debit', 'amount', m.amount), jsonb_build_object('account', 'INTERFUND', 'fund', m.to_fund_code, 'side', 'credit', 'amount', m.amount)); end if;
    r := public.fnd_post_transaction(m.apartment_id, 'biz:money:' || m.id, m.entry_date, 'transfer', m.description, 'money_entry', m.id, x);
  else
    select * into e from public.biz_expenses where id = m.expense_id;
    r := public.fnd_post_transaction(m.apartment_id, 'biz:money:' || m.id, m.entry_date, 'prepaid_release', m.description, 'money_entry', m.id, jsonb_build_array(
      jsonb_build_object('account', 'EXPENSE', 'fund', e.fund_code, 'side', 'debit', 'amount', m.amount, 'category', e.category_code), jsonb_build_object('account', 'PREPAID_EXPENSE', 'fund', e.fund_code, 'side', 'credit', 'amount', m.amount)));
  end if;
  update public.biz_money_entries set status = 'posted', txn_id = (r->>'txn_id')::uuid, posted_at = now() where id = m.id;
  perform public.fnd_audit(m.apartment_id, 'money_entry_posted', 'money_entry', m.id::text, jsonb_build_object('kind', m.kind, 'amount', m.amount, 'txn', r->>'txn_id'));
  if m.bank_line_id is not null then   -- recorded from a statement line: match it, unless somebody matched that line to something else while this waited
    select * into l from public.biz_bank_lines where id = m.bank_line_id;
    if l.state = 'active' and l.amount - public.biz_i_bank_line_matched(l.id) >= m.amount then perform public.biz_i_bank_match_write(l.id, (r->>'txn_id')::uuid, m.amount, 'recorded_from_line', 'money:' || m.id, null); end if;
  end if;
  return (r->>'txn_id')::uuid;
end $$;
create function public.biz_i_money_reverse(p_entry uuid) returns void language plpgsql security definer set search_path = '' as $$
declare m public.biz_money_entries; r jsonb;
begin
  select * into m from public.biz_money_entries where id = p_entry for update;
  if public.biz_i_bank_txn_matched(m.txn_id) <> 0 then raise exception 'this is matched to a bank statement line; undo that match first' using errcode = '55000'; end if;
  if m.kind = 'transfer' and public.biz_i_fund_holds(m.apartment_id, m.to_fund_code, m.to_account) < m.amount then raise exception 'that fund no longer holds the money to send back' using errcode = '55000'; end if;
  r := public.fnd_post_reversal(m.apartment_id, 'biz:moneyrev:' || m.id, m.txn_id, m.reversal_date, m.reversal_reason);
  update public.biz_money_entries set status = 'reversed', reversal_txn_id = (r->>'txn_id')::uuid, reversed_at = now() where id = m.id;
  perform public.fnd_audit(m.apartment_id, 'money_entry_reversed', 'money_entry', m.id::text, jsonb_build_object('reason', m.reversal_reason, 'txn', r->>'txn_id'));
end $$;
-- shared by the three "record" functions: replay, insert, check, then post now or wait
create function public.biz_i_money_record(m public.biz_money_entries) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.biz_money_entries; v uuid; v_self boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if m.apartment_id is null or not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.idem_key is null or length(trim(m.idem_key)) < 6 or length(m.idem_key) > 150 then raise exception 'an idempotency key of 6 to 150 characters is required' using errcode = '22023'; end if;
  if m.entry_date is null then raise exception 'a date is required' using errcode = '22023'; end if;
  if m.amount is null or m.amount <= 0 or m.amount <> round(m.amount, public.biz_i_digits(m.apartment_id, m.entry_date)) then raise exception 'enter an amount above zero' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || m.apartment_id::text, 0));
  select * into o from public.biz_money_entries where apartment_id = m.apartment_id and idem_key = m.idem_key;
  if o.id is not null then
    if (o.kind, o.amount, o.entry_date, o.fund_code, o.description) = (m.kind, m.amount, m.entry_date, m.fund_code, trim(m.description)) and (o.category_code, o.account, o.to_account, o.to_fund_code, o.expense_id, o.payer_flat_id) is not distinct from (m.category_code, m.account, m.to_account, m.to_fund_code, m.expense_id, m.payer_flat_id) then
      return jsonb_build_object('entry_id', o.id, 'status', o.status, 'replayed', true); end if;
    raise exception 'idempotency key was already used with a different request' using errcode = '23505';
  end if;
  v_self := public.biz_i_money_self_ok(m.apartment_id, m.amount);
  insert into public.biz_money_entries (apartment_id, kind, category_code, amount, entry_date, account, fund_code, to_account, to_fund_code, expense_id, payer_kind, payer_flat_id, payer_name, method, reference, description, bank_line_id, policy_mode, recorded_by, idem_key, replaces_entry_id)
  values (m.apartment_id, m.kind, m.category_code, m.amount, m.entry_date, m.account, m.fund_code, m.to_account, m.to_fund_code, m.expense_id, m.payer_kind, m.payer_flat_id, nullif(trim(m.payer_name), ''), m.method, nullif(trim(m.reference), ''), trim(m.description), m.bank_line_id,
    public.biz_i_policy_for(m.apartment_id, m.amount)->>'mode', auth.uid(), m.idem_key, m.replaces_entry_id) returning id into v;
  perform public.fnd_audit(m.apartment_id, 'money_entry_recorded', 'money_entry', v::text, jsonb_build_object('kind', m.kind, 'amount', m.amount, 'waits', not v_self));
  if v_self then perform public.biz_i_money_post(v); else perform public.biz_i_money_check(v); end if;
  return jsonb_build_object('entry_id', v, 'status', case when v_self then 'posted' else 'waiting' end, 'replayed', false);
end $$;
-- totals from the ledger, by category, for reports (p_before is the day after the last day)
create function public.biz_i_other_income(p_apartment uuid, p_from date, p_before date) returns jsonb language sql stable security definer set search_path = '' as $$
  with x as (select coalesce(e.category_code, 'MISC') c, sum(case e.side when 'credit' then e.amount else -e.amount end) s from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id
              where e.apartment_id = p_apartment and a.code in ('OTHER_INCOME', 'EVENT_INCOME') and t.txn_date >= p_from and t.txn_date < p_before group by 1)
  select jsonb_build_object('total', coalesce(sum(s), 0), 'by_category', coalesce(jsonb_object_agg(c, s) filter (where s <> 0), '{}'::jsonb)) from x
$$;

-- ═══ 4. What people do ═══
create function public.biz_add_income_category(p_apartment uuid, p_code text, p_name text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.biz_income_categories where apartment_id is null and code = p_code) then raise exception 'that name is already used' using errcode = '22023'; end if;
  insert into public.biz_income_categories (apartment_id, code, name, created_by) values (p_apartment, p_code, trim(p_name), auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'income_category_added', 'income_category', v::text, jsonb_build_object('code', p_code));
  return v;
end $$;
create function public.biz_set_income_category_active(p_category uuid, p_active boolean) returns void language plpgsql security definer set search_path = '' as $$
declare x public.biz_income_categories;
begin
  select * into x from public.biz_income_categories where id = p_category and apartment_id is not null;
  if x.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(x.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.biz_income_categories set active = coalesce(p_active, false) where id = x.id;
  perform public.fnd_audit(x.apartment_id, 'income_category_changed', 'income_category', x.id::text, jsonb_build_object('active', p_active));
end $$;
create function public.biz_add_event_fund(p_apartment uuid, p_name text) returns text language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_name is null or length(trim(p_name)) not between 3 and 60 then raise exception 'name the event (3 to 60 characters)' using errcode = '22023'; end if;
  if exists (select 1 from public.fnd_funds where apartment_id = p_apartment and lower(name) = lower(trim(p_name))) then raise exception 'a fund with that name already exists' using errcode = '55000'; end if;
  v := 'EVENT_' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.fnd_funds (apartment_id, code, name, kind) values (p_apartment, v, trim(p_name), 'event');
  perform public.fnd_audit(p_apartment, 'event_fund_added', 'fund', v, jsonb_build_object('name', trim(p_name)));
  return v;
end $$;
create function public.biz_record_income(p_apartment uuid, p_key text, p_date date, p_category text, p_amount numeric, p_account text, p_fund text, p_payer_kind text, p_method text, p_description text, p_flat uuid default null, p_payer_name text default null, p_reference text default null, p_confirm boolean default false, p_replaces uuid default null, p_bank_line uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.biz_money_entries; v_due numeric; l public.biz_bank_lines; v_new boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_replaces is not null and not exists (select 1 from public.biz_money_entries where id = p_replaces and apartment_id = p_apartment and kind = 'income' and status in ('reversed', 'rejected')) then raise exception 'reverse the wrong entry first, then record the right one' using errcode = '55000'; end if;
  if p_flat is not null and not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));   -- two people (or two clicks) recording the same money queue here, so the duplicate check sees the first
  v_new := not exists (select 1 from public.biz_money_entries where apartment_id = p_apartment and idem_key = p_key);
  if p_bank_line is not null then
    select * into l from public.biz_bank_lines where id = p_bank_line and apartment_id = p_apartment;
    if l.id is null or l.state <> 'active' then raise exception 'not found' using errcode = 'PT404'; end if;
    if l.direction <> 'credit' or p_account <> 'BANK' or l.txn_date <> p_date then raise exception 'the entry must match the statement line: money received in the bank on that date' using errcode = '22023'; end if;
    if v_new and p_amount > l.amount - public.biz_i_bank_line_matched(l.id) then raise exception 'the amount is more than the unmatched part of the statement line' using errcode = '55000'; end if;
  end if;
  if v_new and coalesce(p_confirm, false) is false then
    if p_flat is not null then
      v_due := public.biz_i_balance(p_apartment, p_flat, 'MAINT_RECEIVABLE');
      if v_due > 0 then raise exception 'this flat owes % on its bills. If this money is for the bills, record it as a payment. If it is not, confirm to continue', round(v_due, public.biz_i_digits(p_apartment, p_date)) using errcode = '55000'; end if;
    end if;
    if exists (select 1 from public.biz_money_entries where apartment_id = p_apartment and kind = 'income' and status not in ('rejected', 'reversed') and category_code = p_category and amount = p_amount and account = p_account and entry_date = p_date and payer_flat_id is not distinct from p_flat
                 and lower(coalesce(payer_name, '')) = lower(coalesce(trim(p_payer_name), '')) and coalesce(reference, '') = coalesce(trim(p_reference), '')) then
      raise exception 'the same amount was already recorded for that day. Confirm only if this is different money' using errcode = '55000'; end if;
  end if;
  m.apartment_id := p_apartment; m.kind := 'income'; m.category_code := p_category; m.amount := p_amount; m.entry_date := p_date; m.account := p_account; m.fund_code := coalesce(p_fund, 'OPERATING'); m.payer_kind := p_payer_kind; m.payer_flat_id := p_flat;
  m.payer_name := p_payer_name; m.method := p_method; m.reference := p_reference; m.description := p_description; m.idem_key := p_key; m.replaces_entry_id := p_replaces; m.bank_line_id := p_bank_line;
  return public.biz_i_money_record(m);
end $$;
create function public.biz_record_transfer(p_apartment uuid, p_key text, p_date date, p_amount numeric, p_from_account text, p_from_fund text, p_to_account text, p_to_fund text, p_description text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.biz_money_entries;
begin
  m.apartment_id := p_apartment; m.kind := 'transfer'; m.amount := p_amount; m.entry_date := p_date; m.account := p_from_account; m.fund_code := coalesce(p_from_fund, 'OPERATING'); m.to_account := p_to_account; m.to_fund_code := coalesce(p_to_fund, 'OPERATING'); m.description := p_description; m.idem_key := p_key;
  return public.biz_i_money_record(m);
end $$;
create function public.biz_release_prepaid(p_expense uuid, p_key text, p_date date, p_amount numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.biz_money_entries; e public.biz_expenses;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  m.apartment_id := e.apartment_id; m.kind := 'prepaid_release'; m.amount := p_amount; m.entry_date := p_date; m.fund_code := e.fund_code; m.expense_id := e.id; m.description := left('Prepaid: ' || e.description, 200); m.idem_key := p_key;
  return public.biz_i_money_record(m);
end $$;
create function public.biz_decide_money_entry(p_entry uuid, p_approve boolean, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.biz_money_entries; v_by uuid; v_act text; v_st text;
begin
  select * into m from public.biz_money_entries where id = p_entry;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'say whether you approve' using errcode = '22023'; end if;
  if not p_approve and (p_note is null or length(trim(p_note)) < 3) then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || m.apartment_id::text, 0));
  select * into m from public.biz_money_entries where id = p_entry for update;
  if m.status not in ('waiting', 'reversal_waiting') then raise exception 'this is already %', m.status using errcode = '55000'; end if;
  v_act := case m.status when 'waiting' then 'record' else 'reverse' end; v_by := case m.status when 'waiting' then m.recorded_by else m.reversal_by end;
  -- what waited for a second person still needs one, even if the rule was relaxed since; saying no to one's own request withdraws it
  if p_approve and v_by = auth.uid() and not (public.biz_i_posters(m.apartment_id) = 1 and public.biz_i_money_self_ok(m.apartment_id, m.amount)) then raise exception 'a different person must approve this' using errcode = '42501'; end if;
  insert into public.biz_money_entry_decisions (entry_id, apartment_id, action, approved, note, decided_by) values (m.id, m.apartment_id, v_act, p_approve, nullif(trim(p_note), ''), auth.uid());
  if v_act = 'record' then
    if p_approve then perform public.biz_i_money_post(m.id); v_st := 'posted'; else update public.biz_money_entries set status = 'rejected' where id = m.id; v_st := 'rejected'; end if;
  else
    if p_approve then perform public.biz_i_money_reverse(m.id); v_st := 'reversed'; else update public.biz_money_entries set status = 'posted' where id = m.id; v_st := 'posted'; end if;
  end if;
  perform public.fnd_audit(m.apartment_id, 'money_entry_decided', 'money_entry', m.id::text, jsonb_build_object('action', v_act, 'approved', p_approve));
  return jsonb_build_object('entry_id', m.id, 'status', v_st);
end $$;
create function public.biz_reverse_money_entry(p_entry uuid, p_reason text, p_date date default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.biz_money_entries; v_on date;
begin
  select * into m from public.biz_money_entries where id = p_entry;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) not between 3 and 300 then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || m.apartment_id::text, 0));
  select * into m from public.biz_money_entries where id = p_entry for update;
  if m.status in ('reversed', 'reversal_waiting') then return jsonb_build_object('entry_id', m.id, 'status', m.status, 'replayed', true); end if;
  if m.status <> 'posted' then raise exception 'only a recorded entry can be reversed' using errcode = '55000'; end if;
  v_on := coalesce(p_date, public.biz_apartment_today(m.apartment_id));
  if v_on < m.entry_date or v_on > public.biz_apartment_today(m.apartment_id) then raise exception 'the reversal date must be between the entry date and today' using errcode = '22023'; end if;
  update public.biz_money_entries set status = 'reversal_waiting', reversal_by = auth.uid(), reversal_reason = trim(p_reason), reversal_date = v_on where id = m.id;
  perform public.fnd_audit(m.apartment_id, 'money_entry_reversal_asked', 'money_entry', m.id::text, jsonb_build_object('reason', trim(p_reason)));
  if public.biz_i_money_self_ok(m.apartment_id, m.amount) then perform public.biz_i_money_reverse(m.id); return jsonb_build_object('entry_id', m.id, 'status', 'reversed', 'replayed', false); end if;
  return jsonb_build_object('entry_id', m.id, 'status', 'reversal_waiting', 'replayed', false);
end $$;

-- documents use the same private store, limits and path shape as expense documents: <apartment>/<entry>/<uuid>-<name>
create function public.biz_add_money_document(p_entry uuid, p_path text, p_sha256 text, p_mime text, p_bytes bigint) returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.biz_money_entries; v uuid;
begin
  select * into m from public.biz_money_entries where id = p_entry for update;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.status = 'rejected' then raise exception 'documents cannot be added to a refused entry' using errcode = '55000'; end if;
  if p_mime is null or p_mime not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'only PDF, JPEG or PNG documents are accepted' using errcode = '22023'; end if;
  if p_bytes is null or p_bytes < 1 or p_bytes > 5242880 then raise exception 'a document must be between 1 byte and 5 MB' using errcode = '22023'; end if;
  if p_path is null or p_path !~ ('^' || m.apartment_id::text || '/' || m.id::text || '/[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$') then raise exception 'the storage path is not valid for this entry' using errcode = '22023'; end if;
  if (select count(*) from public.biz_money_entry_documents where entry_id = m.id and removed_at is null) >= 10 then raise exception 'at most 10 documents' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_money_entry_documents where entry_id = m.id and sha256 = p_sha256 and removed_at is null) then raise exception 'that document is already attached' using errcode = '23505'; end if;
  insert into public.biz_money_entry_documents (entry_id, apartment_id, storage_path, sha256, mime_type, bytes, added_by) values (m.id, m.apartment_id, p_path, p_sha256, p_mime, p_bytes, auth.uid()) returning id into v;
  perform public.fnd_audit(m.apartment_id, 'money_document_added', 'money_entry', m.id::text, jsonb_build_object('sha256', p_sha256));
  return v;
end $$;
create function public.biz_remove_money_document(p_document uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare d public.biz_money_entry_documents;
begin
  select * into d from public.biz_money_entry_documents where id = p_document for update;
  if d.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(d.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if d.removed_at is not null then raise exception 'that document was already removed' using errcode = '55000'; end if;
  update public.biz_money_entry_documents set removed_by = auth.uid(), removed_at = now(), removed_reason = trim(p_reason) where id = d.id;
  perform public.fnd_audit(d.apartment_id, 'money_document_removed', 'money_entry', d.entry_id::text, jsonb_build_object('document', d.id));
end $$;

-- ═══ 5. Corrections to released functions (each is the released body with the marked change only) ═══
create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare f text := pg_get_functiondef(p_fn);
begin
  if (length(f) - length(replace(f, p_old, ''))) <> length(p_old) then raise exception '% is not the expected version', p_fn; end if;
  execute replace(f, p_old, p_new);
end $$;
do $$
declare old text;
begin
  -- the document store also accepts a money entry's documents
  perform pg_temp.swap('public.biz_expense_doc_access(text,boolean)', 'if e.id is null then return false; end if;', 'if e.id is null then
    if not exists (select 1 from public.biz_money_entries m where m.id = v_ex and m.apartment_id = v_ap and m.status <> ''rejected'') or not public.fnd_can_post(v_ap) then return false; end if;
    if p_write then return parts[3] ~ ''^[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$''; end if;
    return exists (select 1 from public.biz_money_entry_documents d where d.storage_path = p_path and d.removed_at is null);
  end if;');
  -- an expense that has been partly released to a month cannot be voided as if it had not
  old := 'if exists (select 1 from public.biz_expense_payments where expense_id = e.id and status = ''posted'')';
  perform pg_temp.swap('public.biz_void_expense(uuid,text,date)', old, 'if exists (select 1 from public.biz_money_entries where expense_id = e.id and status in (''waiting'', ''posted'', ''reversal_waiting'')) then raise exception ''reverse the months already released from this prepaid expense first'' using errcode = ''55000''; end if;
  ' || old);
  -- the monthly report: other income is income, so the bridge to cash closes
  perform pg_temp.swap('public.biz_i_period_financial_report(uuid,date)', '- public.biz_i_ledger_movement(p_apartment, ''EVENT_INCOME'', ''debit'', k, m0, m1);', '- public.biz_i_ledger_movement(p_apartment, ''EVENT_INCOME'', ''debit'', k, m0, m1)
           + public.biz_i_ledger_movement(p_apartment, ''OTHER_INCOME'', ''credit'', k, m0, m1) - public.biz_i_ledger_movement(p_apartment, ''OTHER_INCOME'', ''debit'', k, m0, m1);');
  perform pg_temp.swap('public.biz_i_period_financial_report(uuid,date)', '''operating_result'', res,', '''other_income'', public.biz_i_other_income(p_apartment, m0, m1), ''operating_result'', res,');
  -- the statement shows it separately (it was already inside "recognised")
  perform pg_temp.swap('public.biz_i_statement(uuid,date,date)', '''income'', jsonb_build_object(''recognised'', g.income_recognised),', '''income'', jsonb_build_object(''recognised'', g.income_recognised, ''other'', public.biz_i_other_income(p_apartment, p_from, p_to + 1)),');
  -- the lines behind the figure
  perform pg_temp.swap('public.biz_financial_report_lines(uuid,text,date,date,integer,integer)', '''cash_payments'', ''advances_received'')', '''cash_payments'', ''advances_received'', ''other_income'')');
  perform pg_temp.swap('public.biz_financial_report_lines(uuid,text,date,date,integer,integer)', 'when ''advances_received'' then a.code = ''RESIDENT_ADVANCE'' and e.side = ''credit'' end', 'when ''advances_received'' then a.code = ''RESIDENT_ADVANCE'' and e.side = ''credit'' when ''other_income'' then a.code in (''OTHER_INCOME'', ''EVENT_INCOME'') end');
  perform pg_temp.swap('public.biz_financial_report_lines(uuid,text,date,date,integer,integer)', 'sum(case when side = ''debit'' then amount else -amount end), 0) from d)', 'sum(case when side = ''debit'' then amount else -amount end), 0) * case when p_metric = ''other_income'' then -1 else 1 end from d)');
end $$;
drop function pg_temp.swap(regprocedure, text, text);

-- ═══ 6. Views ═══
create view public.biz_v_income_categories with (security_barrier = true) as
  select c.id as category_id, a.id as apartment_id, c.code, c.name, c.event_only, c.active, (c.apartment_id is null) as standard from public.biz_income_categories c join public.living_apartments a on (c.apartment_id is null or c.apartment_id = a.id) where public.fnd_is_member(a.id);
create view public.biz_v_funds with (security_barrier = true) as
  select f.apartment_id, f.code, f.name, f.kind, coalesce((select sum(x.b) from (select case e.side when 'debit' then e.amount else -e.amount end b, a.code from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.fund_id = f.id) x where x.code = 'BANK'), 0) as in_bank,
         coalesce((select sum(x.b) from (select case e.side when 'debit' then e.amount else -e.amount end b, a.code from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.fund_id = f.id) x where x.code = 'CASH'), 0) as in_cash
    from public.fnd_funds f where public.fnd_is_manager(f.apartment_id);
create view public.biz_v_money_entries with (security_barrier = true) as
  select m.id as entry_id, m.apartment_id, m.kind, m.category_code, c.name as category_name, m.amount, m.entry_date, m.account, m.fund_code, f.name as fund_name, m.to_account, m.to_fund_code, tf.name as to_fund_name, m.expense_id, m.payer_kind, m.payer_flat_id, fl.flat_no, m.payer_name, m.method, m.reference, m.description,
         m.status, m.recorded_by, m.recorded_at, (case m.status when 'reversal_waiting' then m.reversal_by else m.recorded_by end = auth.uid()) as mine, m.txn_id, m.posted_at, m.reversal_by, m.reversal_reason, m.reversal_date, m.reversal_txn_id, m.replaces_entry_id, m.bank_line_id,
         (select count(*) from public.biz_money_entry_documents d where d.entry_id = m.id and d.removed_at is null) as documents
    from public.biz_money_entries m left join lateral (select x.name from public.biz_income_categories x where x.code = m.category_code and (x.apartment_id = m.apartment_id or x.apartment_id is null) order by x.apartment_id nulls last limit 1) c on true
    left join public.fnd_funds f on f.apartment_id = m.apartment_id and f.code = m.fund_code left join public.fnd_funds tf on tf.apartment_id = m.apartment_id and tf.code = m.to_fund_code left join public.living_flats fl on fl.id = m.payer_flat_id
   where public.fnd_is_manager(m.apartment_id);
create view public.biz_v_money_documents with (security_barrier = true) as
  select d.id as document_id, d.apartment_id, d.entry_id, d.storage_path, d.mime_type, d.bytes, d.sha256, d.added_by, d.added_at from public.biz_money_entry_documents d where d.removed_at is null and public.fnd_is_manager(d.apartment_id);
-- every member sees what the apartment earned, by month and kind, without who paid
create view public.biz_v_other_income with (security_barrier = true) as
  select e.apartment_id, date_trunc('month', t.txn_date)::date as month, coalesce(e.category_code, 'MISC') as category_code, f.name as fund_name, sum(case e.side when 'credit' then e.amount else -e.amount end) as amount
    from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id and a.code in ('OTHER_INCOME', 'EVENT_INCOME') join public.fnd_funds f on f.id = e.fund_id
   where public.fnd_is_member(e.apartment_id) group by e.apartment_id, date_trunc('month', t.txn_date)::date, coalesce(e.category_code, 'MISC'), f.name;

-- ═══ 7. Privileges and assertions ═══
do $$
declare t text; v text; f record;
begin
  foreach t in array array['biz_income_categories', 'biz_money_entries', 'biz_money_entry_decisions', 'biz_money_entry_documents'] loop
    execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from public, anon, authenticated', t); execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_income_categories', 'biz_v_funds', 'biz_v_money_entries', 'biz_v_money_documents', 'biz_v_other_income'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_i_guard_money_entry', 'biz_i_money_self_ok', 'biz_i_fund_holds', 'biz_i_money_check', 'biz_i_money_post', 'biz_i_money_reverse', 'biz_i_money_record', 'biz_i_other_income',
      'biz_add_income_category', 'biz_set_income_category_active', 'biz_add_event_fund', 'biz_record_income', 'biz_record_transfer', 'biz_release_prepaid', 'biz_decide_money_entry', 'biz_reverse_money_entry', 'biz_add_money_document', 'biz_remove_money_document') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if has_table_privilege('authenticated', 'public.biz_money_entries', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_money_post(uuid)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
