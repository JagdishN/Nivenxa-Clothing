-- NIVENXA LIVING: COMBINED FINANCIAL PERIOD REPORT (package 6e, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261215 (package 6, water extensions) because the report reads the water billing snapshots. It is READ-ONLY: it creates no
-- table, changes no existing object and posts nothing; it only adds functions and one view that read the ledger and the billing, expense, collection and water records. Independent of packages 6a, 6b, 6c and 6d (it reads the recovery and expense tables of the
-- earlier packages and, when 6d is installed, nothing from it).
-- ONE MONTH, SEVEN SEPARATE STATEMENTS (nothing is netted into another):
--   1. CASH AND BANK: opening and closing balances, money in and money out, by account (bank / cash) and by fund (operating / reserve / event).
--   2. BILLED: maintenance billed (regular charges, the common-water component and recovery instalments are separate lines), water billed and adjustments, for the billing periods of the month that are published.
--   3. COLLECTED AND OUTSTANDING: payments received in the month (cash methods only), the outstanding maintenance receivable at month end and, as of today, the outstanding dues split into the CURRENT and the PREVIOUS billing months; resident advances (received and utilised in the month, and the balance), vendor payables and resident reimbursements payable.
--   4. EXPENSES: recognised in the month (operating, capital, prepaid), and what was actually paid out of bank and cash in the month by kind of payment.
--   5. OPERATING RESULT: income minus expenses of the month per fund. THE SURPLUS OR DEFICIT IS NOT CASH. A bridge from the operating result to the movement in cash (receivable, payables, advances, capital and prepaid purchases, fund transfers) is part of the report and must close.
--   6. PENDING RECOVERIES: instalments still to be billed (this month, delayed, future) and recognised expenses decided "recover" that have no recovery path yet.
--   7. COMMON WATER: cost, individual charges, common-area value, recovered, funded by the association, the gap and what was carried forward. Water billed to residents is the individual metered charges; the common-area water recovered appears in the MAINTENANCE bills
--      as the read-only Common Water Consumption component, and the report checks that the two agree once the maintenance period is published.
-- biz_period_financial_report(apartment, month) returns it all as one jsonb document with a "checks" section (billing equals the ledger, collections equal the ledger, the bridge closes, the water gap identity holds). The view lists every month with
-- ledger activity with the headline figures and the checks. Managers only (administrator, treasurer, secretary, auditor).
do $$
begin
  if to_regclass('public.biz_water_gap_carryforwards') is null or to_regprocedure('public.biz_water_prepare_period(uuid)') is null then raise exception 'the water extensions migration (20261215, package 6) must be applied first'; end if;
  if to_regprocedure('public.biz_period_financial_report(uuid,date)') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Internal ledger helpers ═══
-- the balance (debits minus credits) of one account, optionally of one fund kind, of every entry dated BEFORE p_before
create function public.biz_i_ledger_balance(p_apartment uuid, p_account text, p_fund_kind text, p_before date) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0)
    from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id
   where e.apartment_id = p_apartment and a.code = p_account and (p_fund_kind is null or f.kind = p_fund_kind) and t.txn_date < p_before
$$;
-- the debits (or credits) of one account for entries dated in [p_from, p_to), optionally of one fund kind and one transaction kind
create function public.biz_i_ledger_movement(p_apartment uuid, p_account text, p_side text, p_fund_kind text, p_from date, p_to date, p_txn_kind text default null) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(e.amount), 0)
    from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id
   where e.apartment_id = p_apartment and a.code = p_account and e.side = p_side and (p_fund_kind is null or f.kind = p_fund_kind) and t.txn_date >= p_from and t.txn_date < p_to and (p_txn_kind is null or t.kind = p_txn_kind)
$$;

-- the apartment's local calendar day (its time zone setting), for the as-of-today figures
create function public.biz_i_report_today(p_apartment uuid) returns date language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select s.timezone from public.fnd_apartment_settings s where s.apartment_id = p_apartment and s.effective_from <= current_date order by s.effective_from desc limit 1), 'UTC'))::date
$$;

-- ═══ 2. The report ═══
create function public.biz_i_period_financial_report(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  m0 date := date_trunc('month', p_month)::date; m1 date; zero jsonb := '{"opening":0,"in":0,"out":0,"closing":0}'::jsonb;
  by_acct jsonb; by_fund jsonb; cash_total jsonb; billed jsonb; coll jsonb; exp jsonb; paid_out jsonb; res jsonb; bridge jsonb; pend jsonb; wat jsonb; chk jsonb;
  v_reg numeric; v_cw numeric; v_rec numeric; v_water numeric; v_items numeric; v_adj numeric; v_led_bill numeric; v_led_rec numeric;
  v_coll numeric; v_coll_led numeric; v_adv_app numeric; v_reimb_adj numeric;
  v_inc numeric; v_exp numeric; d_cash numeric; d_rec numeric; d_prep numeric; d_fix numeric; d_vp numeric; d_rp numeric; d_adv numeric; d_eq numeric; d_other numeric;
  v_unplanned numeric; v_inbasis numeric := 0; v_today date; v_bm text; v_live boolean; v_sub_rec numeric; v_sub_vp numeric; v_sub_rp numeric; v_sub_adv numeric; v_cur_out numeric; v_prev_out numeric; v_adv_in numeric; v_adv_out numeric; rw record; k text; inc_f jsonb := '{}'::jsonb;
begin
  if p_month is null then raise exception 'a month is required' using errcode = '22023'; end if;
  m1 := (m0 + interval '1 month')::date;

  -- 1. cash and bank, by account and by fund kind
  select coalesce(jsonb_object_agg(x.code, jsonb_build_object('opening', x.o, 'in', x.i, 'out', x.u, 'closing', x.c)), '{}'::jsonb) into by_acct from (
    select a.code, coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end) filter (where t.txn_date < m0), 0) o, coalesce(sum(e.amount) filter (where e.side = 'debit' and t.txn_date >= m0 and t.txn_date < m1), 0) i,
           coalesce(sum(e.amount) filter (where e.side = 'credit' and t.txn_date >= m0 and t.txn_date < m1), 0) u, coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end) filter (where t.txn_date < m1), 0) c
      from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id
     where e.apartment_id = p_apartment and a.code in ('BANK', 'CASH') group by a.code) x;
  select coalesce(jsonb_object_agg(x.kind, jsonb_build_object('opening', x.o, 'in', x.i, 'out', x.u, 'closing', x.c)), '{}'::jsonb) into by_fund from (
    select f.kind, coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end) filter (where t.txn_date < m0), 0) o, coalesce(sum(e.amount) filter (where e.side = 'debit' and t.txn_date >= m0 and t.txn_date < m1), 0) i,
           coalesce(sum(e.amount) filter (where e.side = 'credit' and t.txn_date >= m0 and t.txn_date < m1), 0) u, coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end) filter (where t.txn_date < m1), 0) c
      from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id
     where e.apartment_id = p_apartment and a.code in ('BANK', 'CASH') group by f.kind) x;
  by_acct := jsonb_build_object('BANK', coalesce(by_acct->'BANK', zero), 'CASH', coalesce(by_acct->'CASH', zero));
  by_fund := jsonb_build_object('operating', coalesce(by_fund->'operating', zero), 'reserve', coalesce(by_fund->'reserve', zero), 'event', coalesce(by_fund->'event', zero));
  cash_total := jsonb_build_object('opening', (by_acct->'BANK'->>'opening')::numeric + (by_acct->'CASH'->>'opening')::numeric, 'in', (by_acct->'BANK'->>'in')::numeric + (by_acct->'CASH'->>'in')::numeric,
                                   'out', (by_acct->'BANK'->>'out')::numeric + (by_acct->'CASH'->>'out')::numeric, 'closing', (by_acct->'BANK'->>'closing')::numeric + (by_acct->'CASH'->>'closing')::numeric);

  -- 2. billed: the published billing periods of the month
  select coalesce(sum(i.amount) filter (where p.period_kind = 'maintenance' and i.kind = 'regular' and coalesce(i.inputs->>'method', '') <> 'common_water'), 0),
         coalesce(sum(i.amount) filter (where p.period_kind = 'maintenance' and i.kind = 'regular' and i.inputs->>'method' = 'common_water'), 0),
         coalesce(sum(i.amount) filter (where p.period_kind = 'maintenance' and i.kind = 'recovery'), 0),
         coalesce(sum(i.amount) filter (where p.period_kind = 'water'), 0)
    into v_reg, v_cw, v_rec, v_water
    from public.biz_maint_periods p join public.biz_maint_bills b on b.period_id = p.id join public.biz_maint_bill_items i on i.bill_id = b.id
   where p.apartment_id = p_apartment and p.month = m0 and p.status in ('published', 'collection', 'closed');
  v_items := v_reg + v_cw + v_rec + v_water;
  v_led_bill := public.biz_i_ledger_movement(p_apartment, 'MAINT_INCOME', 'credit', null, m0, m1, 'bill_publication');
  v_led_rec := public.biz_i_ledger_movement(p_apartment, 'RECOVERY_BILLED', 'credit', null, m0, m1, 'recovery_billing');
  select coalesce(sum(case a.direction when 'charge' then a.amount else -a.amount end), 0) into v_adj from public.biz_maint_adjustments a join public.biz_maint_periods p on p.id = a.period_id where a.apartment_id = p_apartment and p.month = m0;
  billed := jsonb_build_object('maintenance_regular', v_reg, 'common_water_component', v_cw, 'recovery_instalments', v_rec, 'maintenance_total', v_reg + v_cw + v_rec, 'water', v_water, 'total', v_items, 'adjustments_net', v_adj,
                               'ledger_billed', v_led_bill + v_led_rec);

  -- 3. collected and outstanding
  select coalesce(sum(rp.amount) filter (where rp.method not in ('advance', 'reimbursement_adjustment')), 0), coalesce(sum(rp.amount) filter (where rp.method = 'advance'), 0), coalesce(sum(rp.amount) filter (where rp.method = 'reimbursement_adjustment'), 0)
    into v_coll, v_adv_app, v_reimb_adj from public.biz_resident_payments rp where rp.apartment_id = p_apartment and rp.status = 'posted' and rp.paid_date >= m0 and rp.paid_date < m1;
  select coalesce(sum(e.amount), 0) into v_coll_led from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id
   where e.apartment_id = p_apartment and a.code in ('BANK', 'CASH') and e.side = 'debit' and e.txn_id in (select rp.txn_id from public.biz_resident_payments rp where rp.apartment_id = p_apartment and rp.status = 'posted' and rp.paid_date >= m0 and rp.paid_date < m1 and rp.method not in ('advance', 'reimbursement_adjustment'));
  coll := jsonb_build_object('collected_cash', v_coll, 'advance_applied', v_adv_app, 'reimbursement_adjusted', v_reimb_adj, 'ledger_collected', v_coll_led,
    'receivable_opening', public.biz_i_ledger_balance(p_apartment, 'MAINT_RECEIVABLE', null, m0), 'receivable_closing', public.biz_i_ledger_balance(p_apartment, 'MAINT_RECEIVABLE', null, m1),
    'resident_advances_closing', -public.biz_i_ledger_balance(p_apartment, 'RESIDENT_ADVANCE', null, m1), 'vendor_payables_closing', -public.biz_i_ledger_balance(p_apartment, 'VENDOR_PAYABLE', null, m1),
    'reimbursements_payable_closing', -public.biz_i_ledger_balance(p_apartment, 'REIMBURSEMENT_PAYABLE', null, m1));

  -- advances: received (credited) and utilised (debited) in the month, from the ledger
  v_adv_in := public.biz_i_ledger_movement(p_apartment, 'RESIDENT_ADVANCE', 'credit', null, m0, m1); v_adv_out := public.biz_i_ledger_movement(p_apartment, 'RESIDENT_ADVANCE', 'debit', null, m0, m1);
  -- outstanding dues, current and previous billing months, AS OF TODAY from the bills and their allocations (the ledger closing above is as of the month end)
  v_today := public.biz_i_report_today(p_apartment); v_live := m1 > v_today and not exists (select 1 from public.fnd_ledger_transactions t where t.apartment_id = p_apartment and t.txn_date >= m1);   -- the sub-ledgers are as of today: they equal the ledger closing only while nothing is dated after this month
  -- the billing month is the stated one when package 6g (billing timing) is installed, otherwise the period month: the report works with or without 6g
  v_bm := case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'biz_maint_periods' and column_name = 'billing_month') then 'coalesce(p.billing_month, p.month)' else 'p.month' end;
  execute format('select coalesce(sum(b.total - public.biz_i_bill_paid(b.id)) filter (where %1$s = $2), 0), coalesce(sum(b.total - public.biz_i_bill_paid(b.id)) filter (where %1$s < $2), 0) from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where b.apartment_id = $1 and b.status = ''published''', v_bm)
    into v_cur_out, v_prev_out using p_apartment, m0;
  coll := coll || jsonb_build_object('advances_received', v_adv_in, 'advances_utilised', v_adv_out, 'dues_as_of_today', jsonb_build_object('as_of', v_today, 'current_billing_month', v_cur_out, 'previous_billing_months', v_prev_out, 'total', v_cur_out + v_prev_out));
  -- sub-ledger balances for the reconciliation (as of today; compared with the ledger only while the month is not yet over)
  select coalesce(sum(s.amount - s.paid_amount) filter (where s.funding = 'payable'), 0), coalesce(sum(s.amount - s.paid_amount) filter (where s.funding = 'resident'), 0) into v_sub_vp, v_sub_rp from public.biz_i_expense_state s where s.apartment_id = p_apartment and s.status = 'recognised';
  v_sub_rec := v_cur_out + v_prev_out + coalesce((select sum(case a.direction when 'charge' then a.amount else -a.amount end) from public.biz_maint_adjustments a where a.apartment_id = p_apartment), 0);
  select coalesce(sum(rp.unallocated), 0) into v_sub_adv from public.biz_resident_payments rp where rp.apartment_id = p_apartment and rp.status = 'posted';

  -- 4. expenses recognised in the month and what was actually paid out
  select coalesce(jsonb_object_agg(x.treatment, x.s), '{}'::jsonb) into exp from (select e.treatment, sum(e.amount) s from public.biz_expenses e where e.apartment_id = p_apartment and e.status = 'recognised' and e.recognition_date >= m0 and e.recognition_date < m1 group by e.treatment) x;
  exp := jsonb_build_object('operating', coalesce((exp->>'operating')::numeric, 0), 'capital', coalesce((exp->>'capital')::numeric, 0), 'prepaid', coalesce((exp->>'prepaid')::numeric, 0));
  paid_out := '{}'::jsonb;
  for rw in select t.kind, sum(e.amount) amt from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id
            where e.apartment_id = p_apartment and a.code in ('BANK', 'CASH') and e.side = 'credit' and t.txn_date >= m0 and t.txn_date < m1 group by t.kind order by t.kind loop paid_out := paid_out || jsonb_build_object(rw.kind, rw.amt); end loop;

  -- 5. operating result per fund kind (income minus expense of the month): NOT cash
  for k in select unnest(array['operating', 'reserve', 'event']) loop
    v_inc := public.biz_i_ledger_movement(p_apartment, 'MAINT_INCOME', 'credit', k, m0, m1) - public.biz_i_ledger_movement(p_apartment, 'MAINT_INCOME', 'debit', k, m0, m1)
           + public.biz_i_ledger_movement(p_apartment, 'RECOVERY_BILLED', 'credit', k, m0, m1) - public.biz_i_ledger_movement(p_apartment, 'RECOVERY_BILLED', 'debit', k, m0, m1)
           + public.biz_i_ledger_movement(p_apartment, 'EVENT_INCOME', 'credit', k, m0, m1) - public.biz_i_ledger_movement(p_apartment, 'EVENT_INCOME', 'debit', k, m0, m1);
    v_exp := public.biz_i_ledger_movement(p_apartment, 'EXPENSE', 'debit', k, m0, m1) - public.biz_i_ledger_movement(p_apartment, 'EXPENSE', 'credit', k, m0, m1);
    inc_f := inc_f || jsonb_build_object(k, jsonb_build_object('income', v_inc, 'expense', v_exp, 'surplus', v_inc - v_exp, 'closing_cash', (by_fund->k->>'closing')::numeric));
  end loop;
  v_inc := (inc_f->'operating'->>'income')::numeric + (inc_f->'reserve'->>'income')::numeric + (inc_f->'event'->>'income')::numeric;
  v_exp := (inc_f->'operating'->>'expense')::numeric + (inc_f->'reserve'->>'expense')::numeric + (inc_f->'event'->>'expense')::numeric;
  -- the bridge from the result of the month to the movement in cash: every account of the chart is a part, so it must close
  d_cash := (cash_total->>'closing')::numeric - (cash_total->>'opening')::numeric;
  d_rec := public.biz_i_ledger_balance(p_apartment, 'MAINT_RECEIVABLE', null, m1) - public.biz_i_ledger_balance(p_apartment, 'MAINT_RECEIVABLE', null, m0);
  d_prep := public.biz_i_ledger_balance(p_apartment, 'PREPAID_EXPENSE', null, m1) - public.biz_i_ledger_balance(p_apartment, 'PREPAID_EXPENSE', null, m0);
  d_fix := public.biz_i_ledger_balance(p_apartment, 'FIXED_ASSET', null, m1) - public.biz_i_ledger_balance(p_apartment, 'FIXED_ASSET', null, m0);
  d_vp := -(public.biz_i_ledger_balance(p_apartment, 'VENDOR_PAYABLE', null, m1) - public.biz_i_ledger_balance(p_apartment, 'VENDOR_PAYABLE', null, m0));
  d_rp := -(public.biz_i_ledger_balance(p_apartment, 'REIMBURSEMENT_PAYABLE', null, m1) - public.biz_i_ledger_balance(p_apartment, 'REIMBURSEMENT_PAYABLE', null, m0));
  d_adv := -(public.biz_i_ledger_balance(p_apartment, 'RESIDENT_ADVANCE', null, m1) - public.biz_i_ledger_balance(p_apartment, 'RESIDENT_ADVANCE', null, m0));
  d_eq := -(public.biz_i_ledger_balance(p_apartment, 'INTERFUND', null, m1) - public.biz_i_ledger_balance(p_apartment, 'INTERFUND', null, m0)) - (public.biz_i_ledger_balance(p_apartment, 'OPENING_BALANCE', null, m1) - public.biz_i_ledger_balance(p_apartment, 'OPENING_BALANCE', null, m0));
  d_other := d_cash - ((v_inc - v_exp) - d_rec - d_prep - d_fix + d_vp + d_rp + d_adv + d_eq);
  bridge := jsonb_build_object('operating_result', v_inc - v_exp, 'less_increase_in_receivable', -d_rec, 'less_capital_asset_purchases', -d_fix, 'less_increase_in_prepaid', -d_prep, 'plus_increase_in_vendor_payables', d_vp, 'plus_increase_in_reimbursements_payable', d_rp,
                               'plus_increase_in_resident_advances', d_adv, 'plus_fund_transfers_and_opening_balances', d_eq, 'unexplained', d_other, 'movement_in_cash', d_cash);
  res := jsonb_build_object('by_fund', inc_f, 'income', v_inc, 'expense', v_exp, 'surplus', v_inc - v_exp, 'surplus_is_not_cash', true, 'bridge_to_cash', bridge,
                            'operating_cash_less_payables', (by_fund->'operating'->>'closing')::numeric - (coll->>'vendor_payables_closing')::numeric - (coll->>'reimbursements_payable_closing')::numeric);

  -- 6. pending and future recoveries
  select jsonb_build_object('instalments_due_this_month', coalesce(sum(i.amount) filter (where i.cycle_month = m0), 0), 'instalments_delayed', coalesce(sum(i.amount) filter (where i.cycle_month < m0), 0), 'instalments_future', coalesce(sum(i.amount) filter (where i.cycle_month > m0), 0))
    into pend from public.biz_recovery_instalments i join public.biz_recovery_schedules s on s.id = i.schedule_id where i.apartment_id = p_apartment and i.status = 'scheduled' and s.status = 'active';
  -- recognised expenses decided "recover" that have no recovery path: no schedule, no water link and (when package 6d is installed) no policy basis row. The 6d table is read only if it exists, so the report works without that package.
  v_unplanned := (select coalesce(sum(e.amount), 0) from public.biz_expenses e where e.apartment_id = p_apartment and e.status = 'recognised' and e.recovery_decision = 'recover'
       and not exists (select 1 from public.biz_recovery_schedules sc where sc.expense_id = e.id and sc.status in ('active', 'completed')) and not exists (select 1 from public.biz_water_expense_links l where l.expense_id = e.id));
  if to_regclass('public.biz_policy_expense_basis') is not null then
    execute 'select coalesce(sum(e.amount), 0) from public.biz_expenses e join public.biz_policy_expense_basis b on b.expense_id = e.id where e.apartment_id = $1 and e.status = ''recognised'' and e.recovery_decision = ''recover''
       and not exists (select 1 from public.biz_recovery_schedules sc where sc.expense_id = e.id and sc.status in (''active'', ''completed'')) and not exists (select 1 from public.biz_water_expense_links l where l.expense_id = e.id)' into v_inbasis using p_apartment;
    v_unplanned := v_unplanned - v_inbasis;
  end if;
  pend := pend || jsonb_build_object('recover_decided_without_a_recovery_path', v_unplanned);

  -- 7. common water
  select jsonb_build_object('present', true, 'cost', w.total_cost, 'individual_charges', w.individual_charges, 'common_value', w.common_value, 'common_recovered', w.common_recovered, 'association_funded', w.association_funded, 'gap', w.gap, 'carried_in', w.carried_in, 'estimated', w.common_estimated,
           'carried_forward', coalesce((select sum(g.amount) from public.biz_water_gap_carryforwards g where g.apartment_id = p_apartment and g.source_month = m0 and g.status in ('proposed', 'approved')), 0))
    into wat from public.biz_water_period_snapshots w join public.biz_maint_periods p on p.id = w.period_id where w.apartment_id = p_apartment and w.month = m0 and p.period_kind = 'water' order by p.seq desc limit 1;
  wat := coalesce(wat, '{"present": false}'::jsonb);

  chk := jsonb_build_object(
    'billing_equals_ledger', abs(v_items - (v_led_bill + v_led_rec)) <= 0.001, 'billing_difference', v_items - (v_led_bill + v_led_rec),
    'collections_equal_ledger', abs(v_coll - v_coll_led) <= 0.001, 'collections_difference', v_coll - v_coll_led,
    'bridge_closes', abs(d_other) <= 0.001, 'bridge_difference', d_other,
    'vendor_payables_match_subledger', case when v_live then abs((coll->>'vendor_payables_closing')::numeric - v_sub_vp) <= 0.001 else null end,
    'reimbursements_match_subledger', case when v_live then abs((coll->>'reimbursements_payable_closing')::numeric - v_sub_rp) <= 0.001 else null end,
    'informational_receivable_subledger_difference', case when v_live then (coll->>'receivable_closing')::numeric - v_sub_rec else null end,
    'informational_advances_subledger_difference', case when v_live then (coll->>'resident_advances_closing')::numeric - v_sub_adv else null end,
    'water_gap_identity', case when (wat->>'present')::boolean then abs((wat->>'gap')::numeric - ((wat->>'cost')::numeric - (wat->>'individual_charges')::numeric - (wat->>'common_recovered')::numeric - (wat->>'association_funded')::numeric)) <= 0.001 else null end,
    'common_water_component_matches', case when (wat->>'present')::boolean and exists (select 1 from public.biz_maint_periods mp where mp.apartment_id = p_apartment and mp.period_kind = 'maintenance' and mp.seq = 1 and mp.month = m0 and mp.status in ('published', 'collection', 'closed')) then abs((wat->>'common_recovered')::numeric - v_cw) <= 0.001 else null end);
  return jsonb_build_object('apartment', p_apartment, 'month', m0, 'cash', jsonb_build_object('total', cash_total, 'by_account', by_acct, 'by_fund', by_fund), 'billed', billed, 'collections_and_balances', coll,
    'expenses', jsonb_build_object('recognised', exp, 'paid_out_by_kind', paid_out), 'operating_result', res, 'pending_recoveries', pend, 'common_water', wat, 'checks', chk,
    'all_checks_pass', (chk->>'billing_equals_ledger')::boolean and (chk->>'collections_equal_ledger')::boolean and (chk->>'bridge_closes')::boolean and coalesce((chk->>'vendor_payables_match_subledger')::boolean, true) and coalesce((chk->>'reimbursements_match_subledger')::boolean, true) and coalesce((chk->>'water_gap_identity')::boolean, true) and coalesce((chk->>'common_water_component_matches')::boolean, true));
end $$;

-- the public entry point: managers only (the internal function above has no caller check and is for the read-only reconciliation script and this wrapper)
create function public.biz_period_financial_report(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  return public.biz_i_period_financial_report(p_apartment, p_month);
end $$;

-- ═══ 3. The view: every month with ledger activity, headline figures and the checks ═══
create view public.biz_v_period_financial_report with (security_barrier = true) as
  select m.apartment_id, m.month, r.report,
         (r.report->'cash'->'total'->>'opening')::numeric as cash_opening, (r.report->'cash'->'total'->>'closing')::numeric as cash_closing,
         (r.report->'billed'->>'maintenance_total')::numeric as maintenance_billed, (r.report->'billed'->>'water')::numeric as water_billed,
         (r.report->'collections_and_balances'->>'collected_cash')::numeric as collected, (r.report->'collections_and_balances'->>'receivable_closing')::numeric as outstanding,
         (r.report->'operating_result'->>'surplus')::numeric as operating_surplus, (r.report->>'all_checks_pass')::boolean as checks_pass
    from (select distinct t.apartment_id, date_trunc('month', t.txn_date)::date as month from public.fnd_ledger_transactions t where public.fnd_is_manager(t.apartment_id)) m
   cross join lateral (select public.biz_period_financial_report(m.apartment_id, m.month) as report) r;

-- ═══ 4. Privileges ═══
revoke all on function public.biz_i_ledger_balance(uuid, text, text, date) from public, anon, authenticated;
revoke all on function public.biz_i_ledger_movement(uuid, text, text, text, date, date, text) from public, anon, authenticated;
revoke all on function public.biz_i_period_financial_report(uuid, date) from public, anon, authenticated;
revoke all on function public.biz_i_report_today(uuid) from public, anon, authenticated;
revoke all on function public.biz_period_financial_report(uuid, date) from public, anon; grant execute on function public.biz_period_financial_report(uuid, date) to authenticated;
revoke all on public.biz_v_period_financial_report from public, anon, authenticated; grant select on public.biz_v_period_financial_report to authenticated;
do $$
begin
  if has_function_privilege('authenticated', 'public.biz_i_ledger_balance(uuid,text,text,date)', 'EXECUTE') or has_function_privilege('authenticated', 'public.biz_i_ledger_movement(uuid,text,text,text,date,date,text)', 'EXECUTE') or has_function_privilege('authenticated', 'public.biz_i_period_financial_report(uuid,date)', 'EXECUTE') then raise exception 'internal helpers must not be callable by clients'; end if;
  if has_function_privilege('anon', 'public.biz_period_financial_report(uuid,date)', 'EXECUTE') or not has_function_privilege('authenticated', 'public.biz_period_financial_report(uuid,date)', 'EXECUTE') then raise exception 'unexpected privileges on the report'; end if;
end $$;
