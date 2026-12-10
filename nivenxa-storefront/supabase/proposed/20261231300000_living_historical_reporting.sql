-- NIVENXA Living, package 6s (LOCAL / UNAPPLIED): historical financial reporting for any period (monthly, quarterly, half-yearly, calendar year, configured financial year, custom range) with the previous period, opening and closing
-- balances and drill-down; the reading basis view that keeps ESTIMATED readings apart from PHYSICAL ones; the notification gap view and retry; the apartment profile. Requires 6r (and every earlier package).
-- Everything is read from the authoritative ledger by transaction date. Billed, collected, outstanding, expenditure, cash, liabilities, advances, reimbursements and funds are kept apart and are never netted into one figure. No earlier function is changed.

do $$
begin
  if to_regprocedure('public.biz_bank_signoff(uuid,uuid,date,text,numeric,text,boolean)') is null then raise exception 'package 6r must be applied first'; end if;
  if to_regprocedure('public.biz_financial_report(uuid,text,date,date,boolean)') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Calendar helpers ═══
create function public.biz_i_fy_start(p_apartment uuid, p_date date) returns date language plpgsql stable security definer set search_path = '' as $$
declare s public.fnd_apartment_settings; v date;
begin
  select * into s from public.fnd_apartment_settings where apartment_id = p_apartment and effective_from <= p_date order by effective_from desc limit 1;
  if s.id is null then select * into s from public.fnd_apartment_settings where apartment_id = p_apartment order by effective_from limit 1; end if;
  if s.id is null then raise exception 'no regional configuration is set for this apartment' using errcode = '55000'; end if;
  v := make_date(extract(year from p_date)::int, s.fy_start_month, s.fy_start_day);
  if v > p_date then v := (v - interval '1 year')::date; end if;
  return v;
end $$;

-- the period of a given granularity that contains a date
create function public.biz_i_period_of(p_apartment uuid, p_granularity text, p_date date) returns table (period_from date, period_to date, label text, step_months int)
language plpgsql stable security definer set search_path = '' as $$
declare v_fy date; v_k int; v_step int; v_from date; v_m int;
begin
  if p_granularity = 'monthly' then
    v_from := date_trunc('month', p_date)::date; return query select v_from, (v_from + interval '1 month' - interval '1 day')::date, to_char(v_from, 'Mon YYYY'), 1;
  elsif p_granularity = 'annual' then
    v_from := make_date(extract(year from p_date)::int, 1, 1); return query select v_from, make_date(extract(year from p_date)::int, 12, 31), extract(year from p_date)::int::text, 12;
  elsif p_granularity in ('financial_year', 'quarterly', 'half_yearly') then
    v_fy := public.biz_i_fy_start(p_apartment, p_date);
    if p_granularity = 'financial_year' then
      return query select v_fy, (v_fy + interval '1 year' - interval '1 day')::date,
        case when extract(month from v_fy) = 1 and extract(day from v_fy) = 1 then 'FY ' || extract(year from v_fy)::int else 'FY ' || extract(year from v_fy)::int || '-' || right((extract(year from v_fy)::int + 1)::text, 2) end, 12;
    else
      v_step := case p_granularity when 'quarterly' then 3 else 6 end;
      v_m := (extract(year from p_date)::int - extract(year from v_fy)::int) * 12 + (extract(month from p_date)::int - extract(month from v_fy)::int) - case when extract(day from p_date) < extract(day from v_fy) then 1 else 0 end;
      v_k := v_m / v_step; v_from := (v_fy + make_interval(months => v_k * v_step))::date;
      return query select v_from, (v_from + make_interval(months => v_step) - interval '1 day')::date,
        (case p_granularity when 'quarterly' then 'Q' else 'H' end) || (v_k + 1) || ' ' || case when extract(month from v_fy) = 1 and extract(day from v_fy) = 1 then extract(year from v_fy)::int::text else extract(year from v_fy)::int || '-' || right((extract(year from v_fy)::int + 1)::text, 2) end, v_step;
    end if;
  else raise exception 'the granularity must be monthly, quarterly, half_yearly, annual, financial_year or custom' using errcode = '22023';
  end if;
end $$;

-- ═══ 2. One statement for one date range ═══
create function public.biz_i_statement(p_apartment uuid, p_from date, p_to date) returns jsonb language sql stable security definer set search_path = '' as $$
  with x as (
    select t.txn_date, t.kind, a.code, a.type, e.fund_id, case e.side when 'debit' then e.amount else -e.amount end as sd, e.side, e.amount,
           (select r.kind from public.fnd_ledger_transactions r where r.id = t.reverses_txn_id) as rk,
           (select p.period_kind from public.biz_maint_periods p where t.source_type = 'maintenance_period' and p.id = t.source_id) as pk
      from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id
     where e.apartment_id = p_apartment and t.txn_date <= p_to),
  g as (
    select
      coalesce(sum(sd) filter (where code = 'MAINT_RECEIVABLE' and txn_date < p_from), 0) as rec_open,
      coalesce(sum(sd) filter (where code = 'MAINT_RECEIVABLE'), 0) as rec_close,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'debit' and txn_date >= p_from and kind = 'bill_publication' and coalesce(pk, 'maintenance') <> 'water'), 0) as billed_maintenance,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'debit' and txn_date >= p_from and kind = 'bill_publication' and pk = 'water'), 0) as billed_water,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'debit' and txn_date >= p_from and kind = 'recovery_billing'), 0) as billed_recovery,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'debit' and txn_date >= p_from and kind = 'opening'), 0) as opening_entered,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'debit' and txn_date >= p_from and kind = 'reversal' and rk = 'resident_payment'), 0) as payments_reversed,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'debit' and txn_date >= p_from and kind not in ('bill_publication', 'recovery_billing', 'opening') and not (kind = 'reversal' and rk = 'resident_payment')), 0) as other_debits,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'credit' and txn_date >= p_from and kind = 'resident_payment'), 0) as payments_applied,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'credit' and txn_date >= p_from and kind = 'advance_application'), 0) as advance_applied,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'credit' and txn_date >= p_from and kind = 'reimbursement'), 0) as reimbursement_applied,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'credit' and txn_date >= p_from and kind = 'reversal' and rk in ('bill_publication', 'recovery_billing')), 0) as billing_reversed,
      coalesce(sum(amount) filter (where code = 'MAINT_RECEIVABLE' and side = 'credit' and txn_date >= p_from and kind not in ('resident_payment', 'advance_application', 'reimbursement') and not (kind = 'reversal' and rk in ('bill_publication', 'recovery_billing'))), 0) as other_credits,
      coalesce(sum(amount) filter (where code in ('BANK', 'CASH') and side = 'debit' and txn_date >= p_from and kind = 'resident_payment'), 0) as collections_received,
      coalesce(sum(amount) filter (where code in ('BANK', 'CASH') and side = 'credit' and txn_date >= p_from and kind = 'reversal' and rk = 'resident_payment'), 0) as collections_reversed,
      coalesce(sum(sd) filter (where type = 'expense' and txn_date >= p_from), 0) as expenditure_operating,
      coalesce(sum(sd) filter (where code = 'FIXED_ASSET' and txn_date >= p_from), 0) as expenditure_capital,
      coalesce(sum(amount) filter (where code in ('BANK', 'CASH') and side = 'credit' and txn_date >= p_from and kind in ('expense_payment', 'prepaid_payment', 'capital_expenditure')), 0) as expenditure_paid_in_cash,
      coalesce(sum(-sd) filter (where type = 'income' and txn_date >= p_from), 0) as income_recognised,
      coalesce(sum(sd) filter (where code = 'BANK' and txn_date < p_from), 0) as bank_open, coalesce(sum(sd) filter (where code = 'BANK'), 0) as bank_close,
      coalesce(sum(amount) filter (where code = 'BANK' and side = 'debit' and txn_date >= p_from), 0) as bank_in, coalesce(sum(amount) filter (where code = 'BANK' and side = 'credit' and txn_date >= p_from), 0) as bank_out,
      coalesce(sum(sd) filter (where code = 'CASH' and txn_date < p_from), 0) as cash_open, coalesce(sum(sd) filter (where code = 'CASH'), 0) as cash_close,
      coalesce(sum(amount) filter (where code = 'CASH' and side = 'debit' and txn_date >= p_from), 0) as cash_in, coalesce(sum(amount) filter (where code = 'CASH' and side = 'credit' and txn_date >= p_from), 0) as cash_out,
      coalesce(sum(-sd) filter (where code = 'VENDOR_PAYABLE' and txn_date < p_from), 0) as vendor_open, coalesce(sum(-sd) filter (where code = 'VENDOR_PAYABLE'), 0) as vendor_close,
      coalesce(sum(-sd) filter (where code = 'REIMBURSEMENT_PAYABLE' and txn_date < p_from), 0) as reimb_open, coalesce(sum(-sd) filter (where code = 'REIMBURSEMENT_PAYABLE'), 0) as reimb_close,
      coalesce(sum(-sd) filter (where code = 'RESIDENT_ADVANCE' and txn_date < p_from), 0) as adv_open, coalesce(sum(-sd) filter (where code = 'RESIDENT_ADVANCE'), 0) as adv_close,
      coalesce(sum(amount) filter (where code = 'RESIDENT_ADVANCE' and side = 'credit' and txn_date >= p_from), 0) as adv_received, coalesce(sum(amount) filter (where code = 'RESIDENT_ADVANCE' and side = 'debit' and txn_date >= p_from), 0) as adv_used
    from x),
  f as (
    select coalesce(jsonb_object_agg(fu.code, jsonb_build_object('opening', fb.o, 'closing', fb.c)), '{}') as funds
      from public.fnd_funds fu
      join lateral (select coalesce(sum(sd) filter (where txn_date < p_from), 0) as o, coalesce(sum(sd), 0) as c from x where x.fund_id = fu.id and x.code in ('BANK', 'CASH')) fb on true
     where fu.apartment_id = p_apartment)
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'billing', jsonb_build_object('maintenance', g.billed_maintenance, 'water', g.billed_water, 'recovery', g.billed_recovery, 'reversed', g.billing_reversed,
                'billed_total', g.billed_maintenance + g.billed_water + g.billed_recovery - g.billing_reversed),
    'collections', jsonb_build_object('received', g.collections_received, 'reversed', g.collections_reversed, 'net', g.collections_received - g.collections_reversed),
    'outstanding', jsonb_build_object('opening', g.rec_open, 'closing', g.rec_close,
                'movement', jsonb_build_object('opening_balances_entered', g.opening_entered, 'payments_reversed', g.payments_reversed, 'other_debits', g.other_debits, 'payments_applied', g.payments_applied,
                  'advance_applied', g.advance_applied, 'reimbursement_applied', g.reimbursement_applied, 'billing_reversed', g.billing_reversed, 'other_credits', g.other_credits)),
    'expenditure', jsonb_build_object('operating', g.expenditure_operating, 'capital', g.expenditure_capital, 'paid_in_cash', g.expenditure_paid_in_cash),
    'income', jsonb_build_object('recognised', g.income_recognised),
    'cash', jsonb_build_object('bank', jsonb_build_object('opening', g.bank_open, 'receipts', g.bank_in, 'payments', g.bank_out, 'closing', g.bank_close),
                'cash_in_hand', jsonb_build_object('opening', g.cash_open, 'receipts', g.cash_in, 'payments', g.cash_out, 'closing', g.cash_close),
                'total_closing', g.bank_close + g.cash_close),
    'liabilities', jsonb_build_object('vendors', jsonb_build_object('opening', g.vendor_open, 'closing', g.vendor_close), 'reimbursements_payable', jsonb_build_object('opening', g.reimb_open, 'closing', g.reimb_close)),
    'advances', jsonb_build_object('opening', g.adv_open, 'received', g.adv_received, 'used', g.adv_used, 'closing', g.adv_close),
    'funds', f.funds)
  from g, f
$$;

-- ═══ 3. The report: any granularity, previous period, chart-ready series ═══
create function public.biz_financial_report(p_apartment uuid, p_granularity text, p_from date, p_to date, p_compare boolean default true) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r record; v_cur record; v_prev record; v_periods jsonb := '[]'; v_series jsonb := '[]'; st jsonb; pv jsonb; v_len int; n int := 0; v_next date; v_change jsonb;
        m text; v_cm numeric; v_pm numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'the start date must be on or before the end date' using errcode = '22023'; end if;
  if p_to - p_from > 3660 then raise exception 'a report covers at most ten years' using errcode = '22023'; end if;
  if p_granularity not in ('monthly', 'quarterly', 'half_yearly', 'annual', 'financial_year', 'custom') then raise exception 'the granularity must be monthly, quarterly, half_yearly, annual, financial_year or custom' using errcode = '22023'; end if;
  if p_granularity = 'custom' then
    v_len := p_to - p_from + 1;
    select p_from as period_from, p_to as period_to, to_char(p_from, 'DD Mon YYYY') || ' to ' || to_char(p_to, 'DD Mon YYYY') as label, 0 as step_months into v_cur;
    v_periods := jsonb_build_array(jsonb_build_object('label', v_cur.label, 'from', v_cur.period_from, 'to', v_cur.period_to, 'partial', v_cur.period_to > current_date, 'statement', public.biz_i_statement(p_apartment, v_cur.period_from, v_cur.period_to),
       'previous', case when p_compare then jsonb_build_object('label', to_char(p_from - v_len, 'DD Mon YYYY') || ' to ' || to_char(p_from - 1, 'DD Mon YYYY'), 'from', p_from - v_len, 'to', p_from - 1, 'statement', public.biz_i_statement(p_apartment, p_from - v_len, p_from - 1)) end));
  else
    select * into v_cur from public.biz_i_period_of(p_apartment, p_granularity, p_from);
    loop
      n := n + 1; if n > 60 then raise exception 'a report covers at most 60 periods; choose a longer granularity' using errcode = '22023'; end if;
      st := public.biz_i_statement(p_apartment, v_cur.period_from, v_cur.period_to); pv := null;
      if p_compare then
        select * into v_prev from public.biz_i_period_of(p_apartment, p_granularity, v_cur.period_from - 1);
        pv := jsonb_build_object('label', v_prev.label, 'from', v_prev.period_from, 'to', v_prev.period_to, 'statement', public.biz_i_statement(p_apartment, v_prev.period_from, v_prev.period_to));
      end if;
      v_periods := v_periods || jsonb_build_object('label', v_cur.label, 'from', v_cur.period_from, 'to', v_cur.period_to, 'partial', v_cur.period_to > current_date, 'statement', st, 'previous', pv);
      v_next := v_cur.period_to + 1; exit when v_next > p_to;
      select * into v_cur from public.biz_i_period_of(p_apartment, p_granularity, v_next);
    end loop;
  end if;
  -- changes against the previous period and a flat series for charts
  declare e jsonb; i int := 0;
  begin
    for e in select value from jsonb_array_elements(v_periods) loop
      v_change := null;
      if e->'previous' is not null and e->'previous' <> 'null'::jsonb then
        v_change := '{}';
        foreach m in array array['billed_total', 'collections_net', 'outstanding_closing', 'expenditure_operating', 'cash_closing', 'advances_closing'] loop
          v_cm := case m when 'billed_total' then (e#>>'{statement,billing,billed_total}')::numeric when 'collections_net' then (e#>>'{statement,collections,net}')::numeric when 'outstanding_closing' then (e#>>'{statement,outstanding,closing}')::numeric
                         when 'expenditure_operating' then (e#>>'{statement,expenditure,operating}')::numeric when 'cash_closing' then (e#>>'{statement,cash,total_closing}')::numeric else (e#>>'{statement,advances,closing}')::numeric end;
          v_pm := case m when 'billed_total' then (e#>>'{previous,statement,billing,billed_total}')::numeric when 'collections_net' then (e#>>'{previous,statement,collections,net}')::numeric when 'outstanding_closing' then (e#>>'{previous,statement,outstanding,closing}')::numeric
                         when 'expenditure_operating' then (e#>>'{previous,statement,expenditure,operating}')::numeric when 'cash_closing' then (e#>>'{previous,statement,cash,total_closing}')::numeric else (e#>>'{previous,statement,advances,closing}')::numeric end;
          v_change := v_change || jsonb_build_object(m, jsonb_build_object('current', v_cm, 'previous', v_pm, 'change', v_cm - v_pm, 'change_percent', case when v_pm = 0 then null else round((v_cm - v_pm) / abs(v_pm) * 100, 2) end));
        end loop;
      end if;
      v_periods := jsonb_set(v_periods, array[i::text, 'change'], coalesce(v_change, 'null'::jsonb));
      v_series := v_series || jsonb_build_object('label', e->>'label', 'from', e->>'from', 'to', e->>'to', 'partial', e->'partial',
        'billed', (e#>>'{statement,billing,billed_total}')::numeric, 'collected', (e#>>'{statement,collections,net}')::numeric, 'outstanding', (e#>>'{statement,outstanding,closing}')::numeric,
        'expenditure', (e#>>'{statement,expenditure,operating}')::numeric, 'cash', (e#>>'{statement,cash,total_closing}')::numeric, 'vendors_payable', (e#>>'{statement,liabilities,vendors,closing}')::numeric,
        'reimbursements_payable', (e#>>'{statement,liabilities,reimbursements_payable,closing}')::numeric, 'advances', (e#>>'{statement,advances,closing}')::numeric);
      i := i + 1;
    end loop;
  end;
  return jsonb_build_object('granularity', p_granularity, 'compare', p_compare, 'periods', v_periods, 'series', v_series);
end $$;

-- ═══ 4. Drill-down: the ledger lines behind one figure ═══
create function public.biz_financial_report_lines(p_apartment uuid, p_metric text, p_from date, p_to date, p_limit int default 200, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_total int; v_amount numeric; v_lines jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_metric not in ('billed', 'collections', 'expenditure', 'cash_receipts', 'cash_payments', 'advances_received') then raise exception 'unknown figure %', p_metric using errcode = '22023'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'the start date must be on or before the end date' using errcode = '22023'; end if;
  p_limit := least(greatest(coalesce(p_limit, 200), 1), 500); p_offset := greatest(coalesce(p_offset, 0), 0);
  with d as (
    select t.id as txn_id, t.txn_date, t.kind, t.description, f.flat_no, a.code as account, e.side, e.amount, e.memo
      from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id left join public.living_flats f on f.id = e.flat_id
     where e.apartment_id = p_apartment and t.txn_date between p_from and p_to
       and case p_metric
             when 'billed' then a.code = 'MAINT_RECEIVABLE' and e.side = 'debit' and t.kind in ('bill_publication', 'recovery_billing')
             when 'collections' then a.code in ('BANK', 'CASH') and e.side = 'debit' and t.kind = 'resident_payment'
             when 'expenditure' then a.type = 'expense' or a.code = 'FIXED_ASSET'
             when 'cash_receipts' then a.code in ('BANK', 'CASH') and e.side = 'debit'
             when 'cash_payments' then a.code in ('BANK', 'CASH') and e.side = 'credit'
             when 'advances_received' then a.code = 'RESIDENT_ADVANCE' and e.side = 'credit' end),
  pg as (select * from d order by txn_date, txn_id limit p_limit offset p_offset)
  select (select count(*) from d), (select coalesce(sum(case when side = 'debit' then amount else -amount end), 0) from d),
         (select coalesce(jsonb_agg(jsonb_build_object('txn_id', pg.txn_id, 'date', pg.txn_date, 'kind', pg.kind, 'description', pg.description, 'flat_no', pg.flat_no, 'account', pg.account, 'side', pg.side, 'amount', pg.amount, 'memo', pg.memo) order by pg.txn_date, pg.txn_id), '[]') from pg)
    into v_total, v_amount, v_lines;
  return jsonb_build_object('metric', p_metric, 'from', p_from, 'to', p_to, 'total_lines', v_total, 'total_amount', v_amount, 'lines', v_lines);
end $$;

-- ═══ 5. Estimated and physical readings are never confused ═══
-- For every reading: whether it is a physical dial reading or an estimate, the last PHYSICAL reading at or before it, and how many estimated months have been billed since. An estimate is a billing convenience; the physical baseline is only ever a physical reading.
create view public.biz_v_meter_reading_basis with (security_barrier = true) as
  select r.apartment_id, r.meter_id, m.serial, m.scope, r.month, r.opening, r.closing, r.closing - r.opening as units, r.estimated, not r.estimated as is_physical_baseline,
         p.month as last_physical_month, p.closing as last_physical_closing,
         (select count(*) from public.biz_water_readings q where q.meter_id = r.meter_id and q.estimated and q.month <= r.month and (p.month is null or q.month > p.month)) as estimated_months_since_physical,
         (select coalesce(sum(q.closing - q.opening), 0) from public.biz_water_readings q where q.meter_id = r.meter_id and q.estimated and q.month <= r.month and (p.month is null or q.month > p.month)) as estimated_units_since_physical
    from public.biz_water_readings r join public.biz_water_meters m on m.id = r.meter_id
    left join lateral (select x.month, x.closing from public.biz_water_readings x where x.meter_id = r.meter_id and not x.estimated and x.month <= r.month order by x.month desc limit 1) p on true
   where public.fnd_is_manager(r.apartment_id);

-- ═══ 6. Notices that publication did not manage to create ═══
-- Publication never writes notices; they are created afterwards by an idempotent function. This view says, per published month, how many bills have no notice yet, and the retry creates exactly those (never a duplicate, never a second publication).
create view public.biz_v_notification_gaps with (security_barrier = true) as
  select d.apartment_id, p.month, p.period_kind, count(*) as bills, count(n.id) as notices, count(*) - count(n.id) as missing
    from public.biz_v_bill_dues d join public.biz_maint_periods p on p.id = d.period_id
    left join public.biz_notifications n on n.apartment_id = d.apartment_id and n.kind = 'bill_published' and n.ref_type = 'bill' and n.ref_id = d.bill_id
   where public.fnd_is_manager(d.apartment_id) group by d.apartment_id, p.month, p.period_kind;

create function public.biz_notifications_retry(p_apartment uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_before int; v_after int; r jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select coalesce(sum(missing), 0) into v_before from public.biz_v_notification_gaps where apartment_id = p_apartment;
  r := public.biz_notifications_generate(p_apartment);
  select coalesce(sum(missing), 0) into v_after from public.biz_v_notification_gaps where apartment_id = p_apartment;
  perform public.fnd_audit(p_apartment, 'notifications_retried', 'apartment', p_apartment::text, jsonb_build_object('missing_before', v_before, 'missing_after', v_after));
  return jsonb_build_object('bill_notices_missing_before', v_before, 'bill_notices_missing_after', v_after, 'created', r);
end $$;

-- ═══ 7. The apartment profile (configuration in force) ═══
create view public.biz_v_apartment_profile with (security_barrier = true) as
  select a.id as apartment_id, a.name, s.effective_from as settings_effective_from, s.country_code, s.currency_code, s.timezone, s.fy_start_month, s.fy_start_day, s.default_language, s.display_locale, s.area_unit, s.water_unit, s.payment_methods,
         (select count(*) from public.fnd_blocks b where b.apartment_id = a.id) as blocks,
         (select coalesce(jsonb_agg(jsonb_build_object('name', f.name, 'kind', f.kind, 'standard', f.catalog_code is not null) order by f.kind, f.name), '[]') from public.biz_facilities f where f.apartment_id = a.id and f.enabled) as facilities
    from public.living_apartments a left join lateral (select * from public.fnd_apartment_settings x where x.apartment_id = a.id and x.effective_from <= current_date order by x.effective_from desc limit 1) s on true
   where public.fnd_is_manager(a.id);

-- ═══ 8. Privileges ═══
do $$
declare v text; f record;
begin
  foreach v in array array['biz_v_meter_reading_basis', 'biz_v_notification_gaps', 'biz_v_apartment_profile'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('biz_i_fy_start', 'biz_i_period_of', 'biz_i_statement', 'biz_financial_report', 'biz_financial_report_lines', 'biz_notifications_retry') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname !~ '^biz_i_' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
