-- LIVING PAYMENT REVERSAL (package 7p, 20261231999910, CR-13): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
with residue as (select p.apartment_id, p.id as payment_id, p.flat_id, t.id as txn_id, t.txn_date, t.description,
                sum(case when a.code = 'RESIDENT_ADVANCE' then case e.side when 'credit' then e.amount else -e.amount end else 0 end) as advance_left,
                sum(case when a.code = 'MAINT_RECEIVABLE' then case e.side when 'debit' then e.amount else -e.amount end else 0 end) as receivable_left
           from public.biz_resident_payments p join public.fnd_ledger_transactions t on t.source_type = 'payment_reallocation' and t.source_id = p.id and t.apartment_id = p.apartment_id and t.kind <> 'reversal'
           join public.fnd_ledger_entries e on e.txn_id = t.id join public.fnd_ledger_accounts a on a.id = e.account_id
          where p.status = 'reversed' and not exists (select 1 from public.fnd_ledger_transactions r where r.reverses_txn_id = t.id)
          group by p.apartment_id, p.id, p.flat_id, t.id, t.txn_date, t.description),
checks(seq, name, status, detail) as (
  select 10, 'package 7o (earlier-record protection) is installed', case when to_regprocedure('public.living_i_closed_guard()') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7p is not installed yet', case when to_regprocedure('public.biz_i_payment_moves(uuid)') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the stored reconciliation is the reviewed version', case when (select sha256 from public.biz_recon_definitions order by installed_at desc, sha256 limit 1) = 'a9bda2a7989a3b921cf3e12826636f9dc4e45aaff053bd3f42790e9205d7f6d1' then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'payments reversed earlier that left part of a reallocation behind (nothing of them is changed by the package; each needs its own decision: payment-reversal-residue-evidence.sql)', 'INFO', 'reallocations_left=' || (select count(*) from residue)
  union all
  select 50, 'flats whose advance is below zero today (nothing is changed by the package)', 'INFO', 'flats=' || (select count(*) from (select e.flat_id from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where a.code = 'RESIDENT_ADVANCE' and e.flat_id is not null group by e.flat_id having sum(case e.side when 'credit' then e.amount else -e.amount end) < 0) x)
)
select 0 as seq, 'OVERALL: payment reversal pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
