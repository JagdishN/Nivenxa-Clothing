-- LIVING HISTORICAL REALLOCATION EVIDENCE. READ-ONLY: one SELECT. Lists every payment reallocation batch made BEFORE package 6k (it released or allocated payment money against bills but posted nothing to the ledger), with the evidence needed to authorise a correction SEPARATELY:
-- the payment, flat, reason, who and when, what was released and reallocated, the net movement between the maintenance receivable and the resident advance that the ledger is missing, and the exact posting that would correct it (NOT posted by this script, and never posted automatically).
-- A correction, once authorised, is posted under the idempotency key shown (biz:realloc:<batch>:<payment>) so the strict reconciliation recognises the batch as corrected. A batch whose net movement is zero needs no correction and is not listed.
with b as (
  select e.apartment_id, e.payment_id, e.batch_key, min(e.reason) as reason, min(e.created_by::text) as created_by, min(e.created_at) as created_at,
         sum(e.amount) filter (where e.kind = 'release') as released, coalesce(sum(e.amount) filter (where e.kind = 'allocate'), 0) as reallocated,
         sum(case e.kind when 'release' then e.amount else -e.amount end) as net
    from public.biz_allocation_events e where e.mode in ('release', 'reallocation') group by e.apartment_id, e.payment_id, e.batch_key)
select a.name as apartment, f.flat_no, p.id as payment_id, p.paid_date, p.amount as payment_amount, b.batch_key, b.reason, b.created_by, b.created_at, coalesce(b.released, 0) as released, b.reallocated, b.net as net_movement,
       case when b.net > 0 then 'missing posting: debit MAINT_RECEIVABLE, credit RESIDENT_ADVANCE (released to advance)' else 'missing posting: debit RESIDENT_ADVANCE, credit MAINT_RECEIVABLE (advance allocated to bills)' end as proposed_posting,
       abs(b.net) as posting_amount, 'biz:realloc:' || b.batch_key || ':' || b.payment_id::text as idempotency_key,
       coalesce((select -sum(case l.side when 'debit' then l.amount else -l.amount end) from public.fnd_ledger_entries l join public.fnd_ledger_accounts ac on ac.id = l.account_id where l.flat_id = p.flat_id and ac.code = 'RESIDENT_ADVANCE'), 0) as current_advance_in_ledger
  from b join public.biz_resident_payments p on p.id = b.payment_id join public.living_flats f on f.id = p.flat_id join public.living_apartments a on a.id = b.apartment_id
 where b.net <> 0 and p.status = 'posted' /* a reversed payment needs no correction: posting one would leave money behind (CR-13) */ and not exists (select 1 from public.fnd_ledger_transactions t where t.apartment_id = b.apartment_id and t.idempotency_key = 'biz:realloc:' || b.batch_key || ':' || b.payment_id::text)
 order by a.name, f.flat_no, b.created_at;
