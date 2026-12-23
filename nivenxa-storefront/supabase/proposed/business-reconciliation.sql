-- LIVING FINANCIAL BUSINESS MODULE: RECONCILIATION. READ-ONLY: one SELECT. Run AFTER the business migration (and periodically). Never changes data; a FAIL names the check and the count of offending records, nothing is corrected automatically.
-- It answers: is each expense recognised exactly once, are payments and recovery consistent with the ledger, and do published bills and payment allocations add up?
with checks(seq, name, status, detail) as (
  select 10, 'an expense has a recognition transaction if and only if it is recognised or voided',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || n
    from (select count(*) n from public.biz_expenses e where (e.status in ('recognised', 'voided')) <> (e.recognised_txn_id is not null)) q
  union all
  select 20, 'every recognised expense points to an existing ledger transaction of the same apartment, and no transaction is the recognition of two expenses',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'missing_or_foreign=' || a.n || ' shared=' || b.n
    from (select count(*) n from public.biz_expenses e where e.recognised_txn_id is not null and not exists (select 1 from public.fnd_ledger_transactions t where t.id = e.recognised_txn_id and t.apartment_id = e.apartment_id)) a,
         (select count(*) n from (select recognised_txn_id from public.biz_expenses where recognised_txn_id is not null group by 1 having count(*) > 1) x) b
  union all
  select 30, 'posted payments of an expense never exceed the expense amount',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || n
    from (select count(*) n from (select e.id from public.biz_expenses e join public.biz_expense_payments p on p.expense_id = e.id and p.status = 'posted' group by e.id, e.amount having sum(p.amount) > e.amount) x) q
  union all
  select 40, 'every posted expense payment has a ledger transaction; every reversed one also has a reversal transaction',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || n
    from (select count(*) n from public.biz_expense_payments p where p.txn_id is null or (p.status = 'reversed' and p.reversal_txn_id is null)) q
  union all
  select 50, 'a recovery schedule never recovers more than its expense, and an active schedule equals the sum of its live instalments',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'over_recovering=' || a.n || ' unequal_active=' || b.n
    from (select count(*) n from public.biz_recovery_schedules s join public.biz_expenses e on e.id = s.expense_id where s.status in ('active', 'completed') and s.total_amount > e.amount) a,
         (select count(*) n from public.biz_recovery_schedules s where s.status in ('active', 'completed') and s.total_amount <> (select coalesce(sum(i.amount), 0) from public.biz_recovery_instalments i where i.schedule_id = s.id and i.status <> 'cancelled')) b
  union all
  select 60, 'draft calculation consumes nothing: an instalment is published if and only if it has a billing period and a ledger transaction',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || n
    from (select count(*) n from public.biz_recovery_instalments i where (i.status = 'published') <> (i.published_period_id is not null and i.published_txn_id is not null)) q
  union all
  select 70, 'every published bill equals the sum of its line items; a draft period has no published bill',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'bill_total_mismatch=' || a.n || ' bills_in_unpublished_period=' || b.n
    from (select count(*) n from public.biz_maint_bills b where b.status <> 'draft' and b.total <> (select coalesce(sum(i.amount), 0) from public.biz_maint_bill_items i where i.bill_id = b.id)) a,
         (select count(*) n from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where p.status in ('draft', 'calculated') and b.status = 'published') b
  union all
  select 80, 'automatic allocations never exceed a payment, and no bill holds more allocation than it is worth (the complete figure including explicit allocations is in payments-water-reconciliation.sql)',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'over_allocated_payments=' || a.n || ' over_allocated_bills=' || b.n
    from (select count(*) n from public.biz_resident_payments p where (select coalesce(sum(a.amount), 0) from public.biz_payment_allocations a where a.payment_id = p.id) > p.amount) a,
         (select count(*) n from public.biz_maint_bills bl where (select coalesce(sum(a.amount), 0) from public.biz_payment_allocations a where a.bill_id = bl.id) > bl.total) b
  union all
  select 90, 'a voided expense has no live payment and no published recovery (references are preserved, nothing is orphaned)',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || n
    from (select count(*) n from public.biz_expenses e where e.status = 'voided' and (exists (select 1 from public.biz_expense_payments p where p.expense_id = e.id and p.status = 'posted') or exists (select 1 from public.biz_recovery_instalments i join public.biz_recovery_schedules s on s.id = i.schedule_id where s.expense_id = e.id and i.status = 'published'))) q
  union all
  select 100, 'every approved, recognised or voided expense has an explicit recovery treatment (none or recover)',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || n
    from (select count(*) n from public.biz_expenses e where e.status in ('approved', 'recognised', 'voided') and e.recovery_decision = 'undecided') q
  union all
  select 110, 'recognised expenses decided "recover" that have no schedule yet (informational work list, not an error)', 'INFO',
         (select count(*) from public.biz_expenses e where e.status = 'recognised' and e.recovery_decision = 'recover' and not exists (select 1 from public.biz_recovery_schedules s where s.expense_id = e.id and s.status in ('active', 'completed')))::text
)
select 0 as seq, 'OVERALL: business module reconciliation' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
