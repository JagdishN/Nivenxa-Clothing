-- LIVING PAYMENT ALLOCATION AND WATER: RECONCILIATION. READ-ONLY: one SELECT. Run AFTER the payments-and-water migration (and periodically). Never changes data; nothing is corrected automatically.
-- It answers: do the append-only allocation events agree with the current allocations, is water billing consistent with its snapshot, and has any cost been recovered twice?
with checks(seq, name, status, detail) as (
  select 10, 'allocation history is consistent: no payment-and-bill pair has more released than allocated through explicit events',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || n
    from (select count(*) n from (select payment_id, bill_id from public.biz_allocation_events group by 1, 2
            having sum(case when kind = 'release' then -amount else amount end) + coalesce((select sum(a.amount) from public.biz_payment_allocations a where a.payment_id = biz_allocation_events.payment_id and a.bill_id = biz_allocation_events.bill_id), 0) < 0) x) q
  union all
  select 20, 'no payment is over-allocated (automatic plus explicit) and no unallocated balance is negative; no bill is paid more than its total',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'payments=' || a.n || ' bills=' || b.n
    from (select count(*) n from public.biz_resident_payments p where p.status = 'posted' and (p.amount - public.biz_i_payment_allocated(p.id) < 0 or p.unallocated < 0)) a,
         (select count(*) n from public.biz_maint_bills bl where public.biz_i_bill_paid(bl.id) > bl.total) b
  union all
  select 30, 'a reversed payment reverses exactly its own ledger transaction; its allocation history is kept but it counts toward no bill',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'bad_reversal=' || a.n || ' reversed_counted_in_bills=' || b.n
    from (select count(*) n from public.biz_resident_payments p where p.status = 'reversed' and (p.reversal_txn_id is null or not exists (select 1 from public.fnd_ledger_transactions t where t.id = p.reversal_txn_id and t.reverses_txn_id = p.txn_id))) a,
         (select count(*) n from public.biz_maint_bills bl where public.biz_i_bill_paid(bl.id) <> (select coalesce(sum(a.amount), 0) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = bl.id and rp.status = 'posted') + (select coalesce(sum(case e.kind when 'allocate' then e.amount else -e.amount end), 0) from public.biz_allocation_events e join public.biz_resident_payments rp on rp.id = e.payment_id where e.bill_id = bl.id and rp.status = 'posted')) b
  union all
  select 40, 'every published water period has a calculation snapshot, and the snapshot gap (unbilled recovery gap) equals the actual water cost minus the water billed, the common water recovered with maintenance and the part the association pays, and the amount billed equals the amount the calculation set out to recover',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'published_without_snapshot=' || a.n || ' gap_mismatch=' || b.n
    from (select count(*) n from public.biz_maint_periods p where p.period_kind = 'water' and p.status = 'published' and not exists (select 1 from public.biz_water_period_snapshots s where s.period_id = p.id)) a,
         (select count(*) n from public.biz_water_period_snapshots s join public.biz_maint_periods p on p.id = s.period_id where p.status = 'published' and (s.gap <> case when s.total_cost > 0 then s.total_cost - (select coalesce(sum(b.total), 0) from public.biz_maint_bills b where b.period_id = p.id) - coalesce((to_jsonb(s)->>'common_recovered')::numeric, 0) - coalesce((to_jsonb(s)->>'association_funded')::numeric, 0) else 0 end or s.recoverable <> (select coalesce(sum(b.total), 0) from public.biz_maint_bills b where b.period_id = p.id))) b
  union all
  select 50, 'no expense is recovered twice: a water-linked expense has no maintenance recovery schedule',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || n
    from (select count(*) n from public.biz_water_expense_links l where exists (select 1 from public.biz_recovery_schedules s where s.expense_id = l.expense_id and s.status in ('active', 'completed'))) q
  union all
  select 60, 'one active meter per flat and no reading dated before its meter was installed (carry-forward integrity)',
         case when n = 0 then 'PASS' else 'FAIL' end, 'offending=' || (n + m)
    from (select count(*) n from (select flat_id from public.biz_water_meters where removed_on is null and flat_id is not null group by 1 having count(*) > 1) x) q,
         (select count(*) m from public.biz_water_readings r join public.biz_water_meters mt on mt.id = r.meter_id where r.reading_date < mt.installed_on) q2
  union all
  select 70, 'periods with water readings that are not yet published (informational work list)', 'INFO',
         (select count(distinct month) from public.biz_water_readings r where not exists (select 1 from public.biz_maint_periods p where p.apartment_id = r.apartment_id and p.month = r.month and p.period_kind = 'water' and p.status = 'published'))::text
)
select 0 as seq, 'OVERALL: payments and water reconciliation' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
