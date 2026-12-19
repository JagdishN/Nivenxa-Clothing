-- LIVING PAYMENT LINES AND EXISTENCE ANSWERS (package 7n, 20261231999850, CR-11 and CS-03): RE-ENABLE after payment-lines-forward-recovery.sql, once the defect is understood. Puts back the view and the rule of the package.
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
    union all select m.payment_id, 'unapplied', null, case m.kind when 'hold' then m.amount else -m.amount end, m.kind, m.batch_key, m.created_at from public.biz_payment_remainders m
    -- CR-11: the part kept as the flat's advance, read from the ledger entries the payment itself posted (never worked out from balances):
    --   its own transaction (a payment taken FROM an advance debits the account there: that is where its money came from, not a part of it, so only credits count)
    union all select p.id, 'advance', null, l.amount, case when exists (select 1 from public.biz_payment_requests k where k.payment_id = p.id) then 'explicit' else 'automatic' end, null, t.posted_at
      from public.biz_resident_payments p join public.fnd_ledger_transactions t on t.id = p.txn_id join public.fnd_ledger_entries l on l.txn_id = t.id and l.side = 'credit'
      join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE'
    --   held-back money later kept as an advance
    union all select m.payment_id, 'advance', null, l.amount, 'to_advance', m.batch_key, m.created_at
      from public.biz_payment_remainders m join public.fnd_ledger_entries l on l.txn_id = m.txn_id and l.side = 'credit' join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE'
     where m.kind = 'to_advance'
    --   a reallocation: what it released went to the advance (+), what it allocated came out of the advance (-)
    union all select t.source_id, 'advance', null, case l.side when 'credit' then l.amount else -l.amount end, case l.side when 'credit' then 'release' else 'reallocation' end, t.idempotency_key, t.posted_at
      from public.fnd_ledger_transactions t join public.fnd_ledger_entries l on l.txn_id = t.id join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE'
     where t.source_type = 'payment_reallocation')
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
  if auth.uid() is null then return; end if;   -- not a signed-in person (an internal run): the function's own checks decide
  if public.fnd_is_member(p_apartment) or exists (select 1 from public.living_memberships m where m.user_id = auth.uid() and m.apartment_id = p_apartment)
     or exists (select 1 from public.biz_opening_reviewers r where r.user_id = auth.uid() and r.apartment_id = p_apartment and r.status = 'active' and r.expires_at > now()) then return; end if;
  raise exception 'not found' using errcode = 'PT404';
end $$;
commit;
