-- LIVING PAYMENT LINES AND EXISTENCE ANSWERS (package 7n, 20261231999850, CR-11 and CS-03): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- It (1) puts back the payment list exactly as package 7g defined it and (2) makes the new existence rule do nothing, so every function answers as it did before 7n.
-- It changes no record and loses none: 7n wrote nothing, so this is a complete functional undo at any time, whatever was recorded since. To resume: payment-lines-forward-recovery-reenable.sql.
-- Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$ begin if to_regprocedure('public.fnd_i_known(uuid)') is null then raise exception 'the package is not installed'; end if; end $$;
create or replace view public.biz_v_payment_settlements with (security_barrier = true) as
  with s as (
    select a.payment_id, 'bill'::text as target_kind, a.bill_id as target_id, a.amount, 'automatic'::text as mode, null::text as batch_key, null::timestamptz as at from public.biz_payment_allocations a
    union all select e.payment_id, 'bill', e.bill_id, case e.kind when 'allocate' then e.amount else -e.amount end, e.mode, e.batch_key, e.created_at from public.biz_allocation_events e
    union all select a.payment_id, 'adjustment', a.adjustment_id, case a.kind when 'allocate' then a.amount else -a.amount end, a.mode, a.batch_key, a.created_at from public.biz_adjustment_allocations a
    union all select a.payment_id, 'late_charge', a.charge_id, a.amount, 'automatic', null, a.created_at from public.biz_late_charge_allocations a
    union all select m.payment_id, 'unapplied', null, case m.kind when 'hold' then m.amount else -m.amount end, m.kind, m.batch_key, m.created_at from public.biz_payment_remainders m)
  select rp.id as payment_id, rp.apartment_id, rp.flat_id, (select f.flat_no from public.living_flats f where f.id = rp.flat_id) as flat_no, rp.paid_date, rp.amount as payment_amount, rp.status as payment_status,
         (select r.receipt_no from public.biz_receipts r where r.payment_id = rp.id) as receipt_no,
         s.target_kind, s.target_id, s.amount, s.mode, s.batch_key, s.at,
         case s.target_kind when 'bill' then (select coalesce(pp.billing_month, pp.month) from public.biz_maint_bills b join public.biz_maint_periods pp on pp.id = b.period_id where b.id = s.target_id)
                            when 'adjustment' then (select coalesce(pp.billing_month, pp.month) from public.biz_maint_adjustments x join public.biz_maint_periods pp on pp.id = x.period_id where x.id = s.target_id)
                            when 'late_charge' then (select c.original_month from public.biz_late_charges c where c.id = s.target_id) end as target_month,
         case s.target_kind when 'bill' then (select b.total - (select coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = b.id and rp.status = 'posted'), 0) + coalesce((select sum(case e.kind when 'allocate' then e.amount else -e.amount end) from public.biz_allocation_events e join public.biz_resident_payments rp on rp.id = e.payment_id where e.bill_id = b.id and rp.status = 'posted'), 0)) from public.biz_maint_bills b where b.id = s.target_id)
                            when 'adjustment' then (select x.amount - (select coalesce(sum(case a.kind when 'allocate' then a.amount else -a.amount end), 0) from public.biz_adjustment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.adjustment_id = x.id and rp.status = 'posted') from public.biz_maint_adjustments x where x.id = s.target_id)
                            when 'late_charge' then (select c.amount - coalesce((select sum(a.amount) from public.biz_late_charge_adjustments a where a.charge_id = c.id), 0) - coalesce((select sum(a.amount) from public.biz_late_charge_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.charge_id = c.id and rp.status = 'posted'), 0) from public.biz_late_charges c where c.id = s.target_id) end as target_outstanding_now
    from s join public.biz_resident_payments rp on rp.id = s.payment_id
   where public.fnd_is_manager(rp.apartment_id) or rp.flat_id in (select public.fnd_my_flat_ids(rp.apartment_id));
create or replace function public.fnd_i_known(p_apartment uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  return;   -- switched off by payment-lines-forward-recovery.sql
end $$;
commit;
