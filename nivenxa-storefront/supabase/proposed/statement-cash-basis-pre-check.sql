-- LIVING STATEMENT CASH BASIS (package 7u, 20261231999960): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Counts only, no names. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
-- The records behind the INFO counts are listed by statement-cash-basis-inventory.sql. None of them is changed by the package.
with checks(seq, name, status, detail) as (
  select 10, 'package 7t (whole months and safe undo) is installed and the database is at level 3', case when to_regclass('public.living_period_extensions') is not null and public.living_database_level() = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7u is not installed yet', case when to_regclass('public.living_statement_details') is null and to_regprocedure('public.living_cash_position(uuid)') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the check of a statement is the reviewed one of 7o and is on', case when (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.living_i_closed_guard()')) = '06d933882afebd21fb32a9933199e247'
    and (select count(*) from pg_trigger t where t.tgname = 'living_records_guard' and t.tgenabled = 'O' and t.tgrelid in ('public.living_financial_statements'::regclass, 'public.living_reimbursement_settlements'::regclass)) = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the pause of 7t is off', case when not exists (select 1 from pg_trigger t where t.tgname = 'living_hold' and t.tgenabled <> 'D') then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'published statements in apartments with expenses paid by residents (they stay as published; the inventory says which took them off twice)', 'INFO', 'statements=' || (select count(*) from public.living_financial_statements s where exists (select 1 from public.living_expenses e where e.apartment_id = s.apartment_id and e.paid_by = 'resident' and e.created_at <= s.published_at))
    || ' of ' || (select count(*) from public.living_financial_statements)
  union all
  select 60, 'expenses for which more was paid back than they cost (they stay)', 'INFO', 'expenses=' || (select count(*) from (select 1 from public.living_expenses e join public.living_reimbursement_settlements r on r.expense_id = e.id group by e.id, e.amount having sum(r.amount) > e.amount + 0.005) d)
)
select 0 as seq, 'OVERALL: package 7u pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
