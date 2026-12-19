-- LIVING EARLIER-RECORD PROTECTION (package 7o, RE-01 to RE-06 and RE-17 of the read-error review, 19 Dec 2026). PROPOSED, LOCAL SYNTHETIC ONLY: not installed on staging or
-- production. Installs AFTER 7n (20261231999850) and BEFORE CR-02 Part A. Only the EARLIER system's records (living_*) are concerned.
--
-- The earlier screens decided in the application whether a month is closed, whether an expense is still needed, whether the readings are complete and what a statement says. When
-- one of those reads failed, the answer was "nothing there" and the change went through. The application now refuses on a failed read; this package makes the DATABASE refuse too:
--   A. a month whose financial statement is published cannot be changed (its bill, dues and advances, transfers, readings, water costs, water corrections, bill reimbursements);
--   B. a published financial statement cannot be changed or removed, and a new one must agree with the recorded payments, expenses and cash reimbursements;
--   C. a bill cannot be published while a billed flat's water readings are missing;
--   D. an expense with reimbursements, billed instalments, a generated source or a place in a closed month cannot be deleted; reimbursements cannot be deleted at all;
--   E. five operations that wrote in several steps become one transaction each: start a period, record an expense (and bill it), transfer an advance, undo a transfer, rename a category.
-- No stored record is changed by installing it. New late payments and new expenses in a closed month stay possible, as today. The functions run with the CALLER's rights.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regprocedure('public.fnd_i_known(uuid)') is null then raise exception 'package 7n (payment lines and existence answers) must be installed first'; end if;
  if to_regprocedure('public.living_i_closed_guard()') is not null then raise exception 'this package is already installed'; end if;
  if (select count(*) from pg_trigger where tgname = 'living_lifecycle_guard' and tgenabled = 'O') <> 16 then raise exception 'the earlier-record lifecycle guards (7k) are not in place'; end if;
end $$;

-- ═══ A. closed months ═══
create function public.living_i_period_closed(p_period uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.living_financial_statements s where s.maintenance_month_id = p_period)
$$;
create function public.living_i_month_closed(p_apartment uuid, p_month date) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.living_maintenance_months m join public.living_financial_statements s on s.maintenance_month_id = m.id where m.apartment_id = p_apartment and p_month between m.month and m.period_end)
$$;

-- Runs after living_lifecycle_guard (triggers of one event fire in name order), which already holds the apartment's lock to the end of the transaction: a statement being
-- published at the same moment is either visible here or waits for this change.
create function public.living_i_records_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; v_apt uuid := coalesce(n, o)->>'apartment_id'; r jsonb; v_closed boolean := false; v_missing text; v_month date;
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.living_apartments a where a.id = v_apt) then return old; end if;   -- the whole apartment is being removed

  -- changes that do not touch the closed figures
  if tg_op = 'UPDATE' then
    if o = n then return new; end if;
    if tg_table_name = 'living_water_readings' and (o - array['dispute', 'owner_note', 'flagged_note', 'source_image', 'extraction_confidence', 'updated_at']) = (n - array['dispute', 'owner_note', 'flagged_note', 'source_image', 'extraction_confidence', 'updated_at']) then return new; end if;
    -- the carried water cost of a past month is worked out once, after the month: it may be filled in, never replaced, once the month is closed
    if tg_table_name = 'living_water_supply_costs' and o->>'carried_gap' is null and (o - array['carried_gap', 'updated_at']) = (n - array['carried_gap', 'updated_at']) then return new; end if;
  end if;
  -- the stored copy of a past month's water charge is written when the month is first read again; a correction is something else
  if tg_table_name = 'living_water_bill_snapshots' and tg_op = 'INSERT' and coalesce((n->>'manual_adjustment')::numeric, 0) = 0 then return new; end if;
  if tg_table_name = 'living_reimbursement_settlements' then
    if tg_op = 'DELETE' then raise exception 'a recorded reimbursement cannot be deleted' using errcode = '55000'; end if;
    if tg_op = 'UPDATE' and not ((o - 'amount') = (n - 'amount') and coalesce(btrim(o->>'note'), '') like '[auto-net]%') then raise exception 'a recorded reimbursement cannot be changed' using errcode = '55000'; end if;
    if n->>'settlement_type' <> 'bill_adjustment' then return new; end if;   -- cash paid after the month was closed is recorded like any late payment
  end if;

  foreach r in array array[o, n] loop
    continue when r is null;
    v_closed := v_closed or case
      when tg_table_name = 'living_maintenance_months' then public.living_i_period_closed((r->>'id')::uuid)
      when tg_table_name in ('living_flat_ledger', 'living_advance_transfers', 'living_reimbursement_settlements') then public.living_i_period_closed((r->>'maintenance_month_id')::uuid)
      else public.living_i_month_closed((r->>'apartment_id')::uuid, (r->>'month')::date) end;
  end loop;
  if v_closed then raise exception 'this month is closed: its financial statement has been published' using errcode = '55000'; end if;

  -- ═══ C. a bill is published only with every billed flat's readings ═══ (the month rule is the application's getRelevantWaterMonth)
  if tg_table_name = 'living_maintenance_months' and n->>'status' = 'published' and o->>'status' is distinct from 'published' then
    v_month := case when (n->>'period_end')::date >= (now() at time zone 'utc')::date then date_trunc('month', now() at time zone 'utc')::date else (n->>'month')::date end;
    select string_agg(f.flat_no, ', ' order by f.flat_no) into v_missing from public.living_flats f
     where f.apartment_id = v_apt and not f.excluded_from_billing and f.merged_into_flat_id is null
       and not exists (select 1 from public.living_water_readings w where w.flat_id = f.id and w.month = v_month and w.previous_reading is not null and w.current_reading is not null);
    if v_missing is not null then raise exception 'water readings are missing or incomplete for: %', v_missing using errcode = '55000'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- ═══ B. statements ═══
create function public.living_i_closed_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare m public.living_maintenance_months; v_coll numeric; v_exp numeric; v_open numeric; v_cash numeric; v_tol numeric;
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.living_apartments a where a.id = old.apartment_id) then return old; end if;
    raise exception 'a published financial statement cannot be changed or removed' using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' then raise exception 'a published financial statement cannot be changed or removed' using errcode = '55000'; end if;
  select * into m from public.living_maintenance_months where id = new.maintenance_month_id;
  if m.id is null or m.apartment_id <> new.apartment_id or m.status <> 'published' then raise exception 'a statement needs a published month of the same apartment' using errcode = '55000'; end if;
  if exists (select 1 from public.living_financial_statements s where s.maintenance_month_id = m.id) then raise exception 'this month is closed: its financial statement has been published' using errcode = '55000'; end if;
  select coalesce(sum(p.amount) filter (where p.maintenance_month_id = m.id), 0), coalesce(sum(p.amount) filter (where x.month < m.month), 0) into v_coll, v_open
    from public.living_payments p join public.living_maintenance_months x on x.id = p.maintenance_month_id where x.apartment_id = m.apartment_id and x.status = 'published' and x.month <= m.month and p.method <> 'advance';
  select coalesce(sum(e.amount) filter (where e.maintenance_month_id = m.id), 0), v_open - coalesce(sum(e.amount) filter (where x.month < m.month), 0) into v_exp, v_open
    from public.living_expenses e join public.living_maintenance_months x on x.id = e.maintenance_month_id where x.apartment_id = m.apartment_id and x.status = 'published' and x.month <= m.month and e.voided_at is null;
  select coalesce(sum(r.amount) filter (where r.maintenance_month_id = m.id), 0), v_open - coalesce(sum(r.amount) filter (where x.month < m.month), 0) into v_cash, v_open
    from public.living_reimbursement_settlements r join public.living_maintenance_months x on x.id = r.maintenance_month_id where x.apartment_id = m.apartment_id and x.status = 'published' and x.month <= m.month and r.settlement_type = 'cash';
  v_open := v_open + coalesce((select a.opening_cash_balance from public.living_apartments a where a.id = m.apartment_id), 0);
  v_tol := 0.01 * (1 + (select count(*) from public.living_maintenance_months x where x.apartment_id = m.apartment_id and x.month <= m.month));   -- the application rounds each month
  if abs(new.collections - v_coll) > v_tol or abs(new.expenses - v_exp) > v_tol or abs(new.opening_balance - v_open) > v_tol or abs(new.closing_balance - (v_open + v_coll - v_exp - v_cash)) > v_tol then
    raise exception 'the statement does not agree with the recorded payments and expenses; nothing was published' using errcode = '55000';
  end if;
  return new;
end $$;

-- ═══ D. expenses ═══
create function public.living_i_expense_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.living_apartments a where a.id = old.apartment_id) then return old; end if;
  if exists (select 1 from public.living_reimbursement_settlements s where s.expense_id = old.id) then raise exception 'this expense has reimbursements: reverse it instead of deleting it' using errcode = '55000'; end if;
  if old.source <> 'manual' or (old.carry_forward_months is not null and coalesce(old.carry_forward_remaining, 0) < old.carry_forward_months) then raise exception 'this expense is already part of a bill: reverse it instead of deleting it' using errcode = '55000'; end if;
  if exists (select 1 from public.living_financial_statements s where s.maintenance_month_id = old.maintenance_month_id and s.published_at >= old.created_at) then
    raise exception 'this expense is part of a published financial statement: reverse it instead of deleting it' using errcode = '55000'; end if;
  return old;
end $$;

do $$
declare t text;
begin
  foreach t in array array['living_maintenance_months', 'living_flat_ledger', 'living_advance_transfers', 'living_water_readings', 'living_water_supply_costs', 'living_water_bill_snapshots', 'living_reimbursement_settlements'] loop
    execute format('create trigger living_records_guard before insert or update or delete on public.%I for each row execute function public.living_i_records_guard()', t);
  end loop;
end $$;
create trigger living_records_guard before insert or update or delete on public.living_financial_statements for each row execute function public.living_i_closed_guard();
create trigger living_records_guard before delete on public.living_expenses for each row execute function public.living_i_expense_guard();

-- ═══ E. one transaction each, with the caller's rights (row-level security decides who may do it) ═══
-- Starts a billing period together with every billed flat's carried-forward dues and advances. p_ledger must name EVERY billed flat (zeros included): an incomplete list is refused.
create function public.living_start_period(p_apartment uuid, p_start date, p_end date, p_lines jsonb, p_prior uuid, p_ledger jsonb) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare m public.living_maintenance_months; v_latest uuid; v_missing text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'the period needs a start and an end date in order' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select x.id into v_latest from public.living_maintenance_months x where x.apartment_id = p_apartment order by x.month desc limit 1;
  if v_latest is distinct from p_prior then raise exception 'another billing period was started in the meantime; open the page again' using errcode = '55000'; end if;
  insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, created_by, recovery_consumption) values (p_apartment, p_start, p_end, p_lines, auth.uid(), 'at_publication') returning * into m;
  if p_prior is not null then
    select string_agg(f.flat_no, ', ' order by f.flat_no) into v_missing from public.living_flats f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null
       and (select count(*) from jsonb_array_elements(coalesce(p_ledger, '[]'::jsonb)) l where (l->>'flat')::uuid = f.id and (l->>'previous_due')::numeric >= 0 and (l->>'advance')::numeric >= 0) <> 1;
    if v_missing is not null then raise exception 'the amounts to carry forward are incomplete for: %', v_missing using errcode = '22023'; end if;
    if exists (select 1 from jsonb_array_elements(p_ledger) l where not exists (select 1 from public.living_flats f where f.id = (l->>'flat')::uuid and f.apartment_id = p_apartment)) then raise exception 'a flat is not in this apartment' using errcode = '22023'; end if;
    insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, previous_due, advance_payment)
      select p_apartment, m.id, (l->>'flat')::uuid, (l->>'previous_due')::numeric, (l->>'advance')::numeric from jsonb_array_elements(p_ledger) l where (l->>'previous_due')::numeric > 0 or (l->>'advance')::numeric > 0;
  end if;
  return to_jsonb(m);
end $$;

-- Records an expense and, when asked, adds its amount to the current bill: both or neither.
create function public.living_record_expense(p_apartment uuid, p_period uuid, p_expense jsonb, p_bill_amount numeric default null, p_bill_label text default null, p_bill_note text default null) returns uuid language plpgsql security invoker set search_path = '' as $$
declare m public.living_maintenance_months; v_id uuid; v_lines jsonb; v_at integer; v_n integer; v_paid_by text := coalesce(p_expense->>'paid_by', 'association');
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into m from public.living_maintenance_months where id = p_period and apartment_id = p_apartment;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, category, description, amount, paid_to, method, reference_note, expense_notes, paid_by, resident_flat_id, receipt_path, approved_by, approved_at, source, is_recurring,
      carry_forward_months, carry_forward_remaining, recorded_by)
    values (p_apartment, p_period, (p_expense->>'expense_date')::date, p_expense->>'category', p_expense->>'description', (p_expense->>'amount')::numeric, p_expense->>'paid_to', p_expense->>'method', p_expense->>'reference_note', p_expense->>'expense_notes', v_paid_by,
      case when v_paid_by = 'resident' then (p_expense->>'resident_flat_id')::uuid end, p_expense->>'receipt_path', auth.uid(), now(), 'manual', (p_expense->>'is_recurring')::boolean, (p_expense->>'carry_forward_months')::integer,
      (p_expense->>'carry_forward_remaining')::integer, auth.uid()) returning id into v_id;
  if coalesce(p_bill_amount, 0) > 0 then
    select line_items into v_lines from public.living_maintenance_months where id = p_period for update;   -- the lines as they are now, not as the page last showed them
    select min(i.ord) - 1 into v_at from jsonb_array_elements(v_lines) with ordinality i(item, ord) where lower(btrim(i.item->>'description')) = lower(btrim(p_bill_label));
    if v_at is null then v_lines := v_lines || jsonb_build_array(jsonb_build_object('description', btrim(p_bill_label), 'amount', round(p_bill_amount, 2), 'comment', coalesce(p_bill_note, ''), 'category', ''));
    else v_lines := jsonb_set(jsonb_set(v_lines, array[v_at::text, 'amount'], to_jsonb(round(coalesce((v_lines->v_at->>'amount')::numeric, 0) + p_bill_amount, 2))), array[v_at::text, 'comment'],
      to_jsonb(concat_ws(' ', nullif(btrim(v_lines->v_at->>'comment'), ''), nullif(btrim(p_bill_note), '')))); end if;
    update public.living_maintenance_months set line_items = v_lines where id = p_period;
    get diagnostics v_n = row_count;
    if v_n <> 1 then raise exception 'not allowed' using errcode = '42501'; end if;
  end if;
  return v_id;
end $$;

-- Moves part of a flat's advance to another flat and logs it.
create function public.living_transfer_advance(p_period uuid, p_from uuid, p_to uuid, p_amount numeric) returns uuid language plpgsql security invoker set search_path = '' as $$
declare m public.living_maintenance_months; v_have numeric; v_id uuid; v_n integer;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_from is null or p_to is null or p_from = p_to or p_amount is null or p_amount <= 0 then raise exception 'choose two different flats and an amount above zero' using errcode = '22023'; end if;
  select * into m from public.living_maintenance_months where id = p_period;
  if m.id is null or (select count(*) from public.living_flats f where f.id in (p_from, p_to) and f.apartment_id = m.apartment_id) <> 2 then raise exception 'not found' using errcode = 'PT404'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || m.apartment_id::text, 0));
  select l.advance_payment into v_have from public.living_flat_ledger l where l.maintenance_month_id = p_period and l.flat_id = p_from;
  if coalesce(v_have, 0) < p_amount then raise exception 'the flat has an advance of only %', coalesce(v_have, 0) using errcode = '23514'; end if;
  update public.living_flat_ledger set advance_payment = round(advance_payment - p_amount, 2), updated_at = now() where maintenance_month_id = p_period and flat_id = p_from;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.living_flat_ledger as l (apartment_id, maintenance_month_id, flat_id, advance_payment) values (m.apartment_id, p_period, p_to, round(p_amount, 2))
    on conflict (maintenance_month_id, flat_id) do update set advance_payment = round(l.advance_payment + excluded.advance_payment, 2), updated_at = now();
  insert into public.living_advance_transfers (apartment_id, maintenance_month_id, from_flat_id, to_flat_id, amount, transferred_by) values (m.apartment_id, p_period, p_from, p_to, p_amount, auth.uid()) returning id into v_id;
  return v_id;
end $$;

-- Undoes a logged transfer and removes its log line. Returns the period and the two flats.
create function public.living_undo_advance_transfer(p_transfer uuid) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare t public.living_advance_transfers; v_n integer;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into t from public.living_advance_transfers where id = p_transfer;
  if t.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || t.apartment_id::text, 0));
  delete from public.living_advance_transfers where id = p_transfer;   -- first: of two people undoing it at once, one finds nothing left to undo
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'not found' using errcode = 'PT404'; end if;
  insert into public.living_flat_ledger as l (apartment_id, maintenance_month_id, flat_id, advance_payment) values (t.apartment_id, t.maintenance_month_id, t.from_flat_id, t.amount)
    on conflict (maintenance_month_id, flat_id) do update set advance_payment = round(l.advance_payment + excluded.advance_payment, 2), updated_at = now();
  insert into public.living_flat_ledger as l (apartment_id, maintenance_month_id, flat_id, advance_payment) values (t.apartment_id, t.maintenance_month_id, t.to_flat_id, -t.amount)
    on conflict (maintenance_month_id, flat_id) do update set advance_payment = round(l.advance_payment + excluded.advance_payment, 2), updated_at = now();
  return jsonb_build_object('period_id', t.maintenance_month_id, 'from_flat_id', t.from_flat_id, 'to_flat_id', t.to_flat_id, 'amount', t.amount);
end $$;

-- Renames one of the apartment's own expense categories together with the expenses filed under it. Returns how many moved.
create function public.living_rename_expense_category(p_category uuid, p_name text) returns integer language plpgsql security invoker set search_path = '' as $$
declare k public.living_expense_categories; v_n integer; v_all integer;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'a name is required' using errcode = '22023'; end if;
  select * into k from public.living_expense_categories where id = p_category and apartment_id is not null;
  if k.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  update public.living_expense_categories set name = btrim(p_name) where id = k.id;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'not allowed' using errcode = '42501'; end if;
  select count(*) into v_all from public.living_expenses where apartment_id = k.apartment_id and category = k.name;
  update public.living_expenses set category = btrim(p_name) where apartment_id = k.apartment_id and category = k.name;
  get diagnostics v_n = row_count;
  if v_n <> v_all then raise exception 'not allowed' using errcode = '42501'; end if;
  return v_n;
end $$;

revoke all on function public.living_i_period_closed(uuid), public.living_i_month_closed(uuid, date), public.living_i_records_guard(), public.living_i_closed_guard(), public.living_i_expense_guard() from public, anon, authenticated;
revoke all on function public.living_start_period(uuid, date, date, jsonb, uuid, jsonb), public.living_record_expense(uuid, uuid, jsonb, numeric, text, text), public.living_transfer_advance(uuid, uuid, uuid, numeric),
  public.living_undo_advance_transfer(uuid), public.living_rename_expense_category(uuid, text) from public, anon;
grant execute on function public.living_start_period(uuid, date, date, jsonb, uuid, jsonb), public.living_record_expense(uuid, uuid, jsonb, numeric, text, text), public.living_transfer_advance(uuid, uuid, uuid, numeric),
  public.living_undo_advance_transfer(uuid), public.living_rename_expense_category(uuid, text) to authenticated;
commit;
