-- LIVING EARLIER-RECORD PROTECTION (package 7o, 20261231999900, RE-01 to RE-06 and RE-17): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
with checks(seq, name, status, detail) as (
  select 10, 'package 7n (payment lines and existence answers) is installed', case when to_regprocedure('public.fnd_i_known(uuid)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7o is not installed yet', case when to_regprocedure('public.living_i_closed_guard()') is null and not exists (select 1 from pg_trigger where tgname = 'living_records_guard') then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the 16 earlier-record lifecycle guards (7k), which take the apartment lock first, are in place', case when (select count(*) from pg_trigger where tgname = 'living_lifecycle_guard' and tgenabled = 'O') = 16 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'row-level security is on for every table the five operations write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relrowsecurity and c.relname in ('living_maintenance_months', 'living_flat_ledger', 'living_advance_transfers', 'living_expenses', 'living_expense_categories')) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'informational: months / closed months / expenses with reimbursements (nothing of them is changed; from now on the closed ones are protected)', 'INFO',
    (select count(*) from public.living_maintenance_months) || ' / ' || (select count(*) from public.living_financial_statements) || ' / ' || (select count(distinct expense_id) from public.living_reimbursement_settlements)
)
select 0 as seq, 'OVERALL: earlier-record protection pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
