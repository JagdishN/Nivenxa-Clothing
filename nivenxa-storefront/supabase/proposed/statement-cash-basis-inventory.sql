-- INVENTORY FOR RV-19 (document 58): published statements of the EARLIER screens whose closing balance took expenses paid by residents off twice, and what follows from them. READ-ONLY: one SELECT; not a migration,
-- changes nothing. Ids, dates and amounts only; no names, no flat numbers. Needs package 6u (opening balances); works before and after package 7u. A line is something to decide, not a correction: published
-- statements stay as they are, and nothing here may be corrected automatically.
--   twice                 expenses paid by residents that were recorded when the statement was published. The old rule took them off when recorded and took their repayment off as well.
--   recorded at the time  what the money movements recorded at that moment give (opening cash + payments - expenses the association paid - repayments in cash). A payment removed since then cannot be seen.
--   recorded now          the same with everything recorded since: a late payment for a closed month is normal and is not a fault.
with zone as (select a.id, coalesce((select z.tz from public.fnd_i_zone(a.id, now()) z), (select t.timezone from public.fnd_regional_templates t where t.code = 'IN'), 'UTC') as tz, round(coalesce(a.opening_cash_balance, 0), 2) as cash0 from public.living_apartments a),
rep as (select r.*, coalesce(r.maintenance_month_id, (select m.id from public.living_maintenance_months m where m.apartment_id = r.apartment_id and m.status = 'published' and m.period_end >= (r.created_at at time zone z.tz)::date order by m.month limit 1)) as in_period from public.living_reimbursement_settlements r join zone z on z.id = r.apartment_id),
moves(apartment_id, period_id, at, until, cash, resident) as (
  select p.apartment_id, p.maintenance_month_id, p.created_at, null::timestamptz, p.amount, 0 from public.living_payments p where p.method <> 'advance'
  union all select e.apartment_id, e.maintenance_month_id, e.created_at, e.voided_at, case when e.paid_by = 'resident' then 0 else -e.amount end, case when e.paid_by = 'resident' then e.amount else 0 end from public.living_expenses e
  union all select r.apartment_id, r.in_period, r.created_at, null, case when r.settlement_type = 'cash' then -r.amount else 0 end, 0 from rep r
),
st as (select s.*, m.month, m.period_end, z.cash0, lag(s.closing_balance) over (partition by s.apartment_id order by m.month) as before_closing, lag(s.id) over (partition by s.apartment_id order by m.month) as before_id,
              to_regclass('public.living_statement_details') is not null and coalesce((xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.living_statement_details where statement_id = %L', s.id), false, true, '')))[1]::text, '0') <> '0' as follows_money
         from public.living_financial_statements s join public.living_maintenance_months m on m.id = s.maintenance_month_id join zone z on z.id = s.apartment_id),
calc as (select st.*, round(st.cash0 + coalesce(x.then_cash, 0), 2) as then_cash, round(st.cash0 + coalesce(x.now_cash, 0), 2) as now_cash, round(coalesce(x.twice, 0), 2) as r_twice
           from st cross join lateral (select sum(v.cash) filter (where v.at <= st.published_at and (v.until is null or v.until > st.published_at)) as then_cash, sum(v.cash) filter (where v.until is null) as now_cash,
                                              sum(v.resident) filter (where v.at <= st.published_at and (v.until is null or v.until > st.published_at)) as twice
                                         from moves v join public.living_maintenance_months k on k.id = v.period_id where v.apartment_id = st.apartment_id and k.status = 'published' and k.month <= st.month) x),
flagged as (select c.*, not c.follows_money and c.r_twice > 0 and abs(c.closing_balance - c.then_cash) > 0.01 as affected from calc c),
x(kind, apartment_id, record_id, on_month, stored, recorded_then, recorded_now, twice, detail) as (
  select '01 statement: expenses paid by residents were taken off twice', apartment_id, id, month, closing_balance, then_cash, now_cash, r_twice, 'too low by ' || then_cash - closing_balance || case when abs(then_cash - closing_balance - r_twice) <= 0.01 then ', all of it the double deduction' else ', of which ' || r_twice || ' the double deduction; the rest has another cause' end from flagged where affected
  union all
  select '02 its opening balance carries the difference of the statement before it', f.apartment_id, f.id, f.month, f.opening_balance, null, null, p.r_twice, 'statement before: ' || p.id from flagged f join flagged p on p.id = f.before_id where p.affected and not f.follows_money
  union all
  select '03 expense paid by a resident inside such a statement', e.apartment_id, e.id, m.month, e.amount, null, null, e.amount, 'repaid in cash ' || coalesce((select sum(r.amount) from rep r where r.expense_id = e.id and r.settlement_type = 'cash'), 0) || ', on bills ' || coalesce((select sum(r.amount) from rep r where r.expense_id = e.id and r.settlement_type <> 'cash'), 0) || case when e.voided_at is not null then ', reversed later' else '' end
    from public.living_expenses e join public.living_maintenance_months m on m.id = e.maintenance_month_id where e.paid_by = 'resident'
     and exists (select 1 from flagged f where f.affected and f.apartment_id = e.apartment_id and m.month <= f.month and e.created_at <= f.published_at and (e.voided_at is null or e.voided_at > f.published_at))
  union all
  select '04 repayment inside such a statement', r.apartment_id, r.id, m.month, r.amount, null, null, null, case when r.settlement_type = 'cash' then 'in cash' else 'on a bill' end || ', expense ' || r.expense_id
    from rep r join public.living_maintenance_months m on m.id = r.in_period where exists (select 1 from flagged f where f.affected and f.apartment_id = r.apartment_id and m.month <= f.month and r.created_at <= f.published_at)
  union all
  select '05 statement that differs from the recorded money for another reason (compare with the records)', apartment_id, id, month, closing_balance, then_cash, now_cash, 0, 'difference when published ' || then_cash - closing_balance from flagged where not affected and abs(closing_balance - then_cash) > 0.01
  union all
  select '06 payments, expenses or repayments were recorded or reversed after the statement was published (normal; the next opening balance includes them)', apartment_id, id, month, closing_balance, then_cash, now_cash, 0, 'since then ' || now_cash - then_cash from flagged where abs(now_cash - then_cash) > 0.01
  union all
  select '07 MOVE TO THE NEW SYSTEM: an opening bank balance was prepared from such a statement', i.apartment_id, i.id, f.month, i.proposed_amount, f.then_cash, f.now_cash, f.r_twice, 'decision ' || i.decision || ', batch ' || b.status
    from public.biz_opening_items i join public.biz_opening_batches b on b.id = i.batch_id join flagged f on f.affected and i.source->>'living_financial_statements' = f.id::text
  union all
  select '08 MOVE TO THE NEW SYSTEM: the latest statement is such a statement and must not be used as the opening bank balance', f.apartment_id, f.id, f.month, f.closing_balance, f.then_cash, f.now_cash, f.r_twice, 'use the bank statement of that day' from flagged f where f.affected and not exists (select 1 from flagged g where g.apartment_id = f.apartment_id and g.month > f.month)
  union all
  select '09 more was paid back than the expense', e.apartment_id, e.id, m.month, e.amount, null, null, null, 'paid back ' || s.n from public.living_expenses e join public.living_maintenance_months m on m.id = e.maintenance_month_id join lateral (select sum(r.amount) as n from rep r where r.expense_id = e.id) s on true where e.paid_by = 'resident' and s.n > e.amount + 0.005
  union all
  select '10 paid back for an expense that was reversed', e.apartment_id, e.id, m.month, e.amount, null, null, null, 'paid back ' || s.n from public.living_expenses e join public.living_maintenance_months m on m.id = e.maintenance_month_id join lateral (select sum(r.amount) as n from rep r where r.expense_id = e.id) s on true where e.voided_at is not null and s.n > 0
  union all
  select '11 repayment without a billing period (counted by the day it was recorded)', r.apartment_id, r.id, m.month, r.amount, null, null, null, r.settlement_type from rep r left join public.living_maintenance_months m on m.id = r.in_period where r.maintenance_month_id is null
  union all
  select '12 repayment that does not belong to an expense paid by that flat', r.apartment_id, r.id, null, r.amount, null, null, null, 'expense ' || r.expense_id from rep r join public.living_expenses e on e.id = r.expense_id where e.paid_by is distinct from 'resident' or e.resident_flat_id is distinct from r.flat_id
)
select kind, apartment_id, record_id, on_month, stored, recorded_then, recorded_now, twice, detail from x order by kind, apartment_id, on_month, record_id;
