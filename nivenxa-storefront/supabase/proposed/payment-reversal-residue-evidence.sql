-- LIVING PAYMENT REVERSAL (package 7p, 20261231999910, CR-13): EVIDENCE. READ-ONLY: one SELECT. Lists every payment that was reversed BEFORE package 7p while a reallocation of it stayed in the ledger: the payment, the reallocation entry, and what it still leaves in the
-- flat's advance and dues. Nothing is posted or proposed automatically. A correction is a linked reversal of the listed entry, and needs an authorised decision for each one.
select a.name as apartment, f.flat_no, x.payment_id, x.txn_id as reallocation_entry, x.txn_date as reallocated_on, x.description, x.advance_left, x.receivable_left
  from (select p.apartment_id, p.id as payment_id, p.flat_id, t.id as txn_id, t.txn_date, t.description,
                sum(case when a.code = 'RESIDENT_ADVANCE' then case e.side when 'credit' then e.amount else -e.amount end else 0 end) as advance_left,
                sum(case when a.code = 'MAINT_RECEIVABLE' then case e.side when 'debit' then e.amount else -e.amount end else 0 end) as receivable_left
           from public.biz_resident_payments p join public.fnd_ledger_transactions t on t.source_type = 'payment_reallocation' and t.source_id = p.id and t.apartment_id = p.apartment_id and t.kind <> 'reversal'
           join public.fnd_ledger_entries e on e.txn_id = t.id join public.fnd_ledger_accounts a on a.id = e.account_id
          where p.status = 'reversed' and not exists (select 1 from public.fnd_ledger_transactions r where r.reverses_txn_id = t.id)
          group by p.apartment_id, p.id, p.flat_id, t.id, t.txn_date, t.description) x join public.living_apartments a on a.id = x.apartment_id join public.living_flats f on f.id = x.flat_id
 order by a.name, f.flat_no, x.txn_date;
