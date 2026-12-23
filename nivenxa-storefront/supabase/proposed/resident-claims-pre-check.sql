-- LIVING RESIDENT EXPENSE CLAIMS (package 7l, 20261231999700): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261231999700_living_resident_expense_claims.sql (runner --pre-verify, expecting OVERALL PASS).
-- The package replaces six expense functions: it is installed only over exactly the reviewed versions (MD5 of their bodies), so nothing installed since is silently overwritten.
with fx(sig, body_md5) as (values ('public.biz_submit_expense(uuid)', 'c9ca2a4452bd3c16a21bbf4980a344e2'), ('public.biz_approve_expense(uuid)', '6ea1c07a3578f61a37a69e5bf9a09f99'), ('public.biz_reject_expense(uuid,text)', 'c559dc8dc900f36ee57f6ba0a78695ed'),
  ('public.biz_add_expense_document(uuid,text,text,text,bigint)', '110e1f9fba4d3bb7f43873351987ab1d'), ('public.biz_expense_doc_access(text,boolean)', '8112242aca4e31d5c90598ac4a4424a5'), ('public.biz_remove_expense_document(uuid,text)', '566f97427b8872334ab6c6e566dc0592')),
checks(seq, name, status, detail) as (
  select 10, 'package 7k (initial settings, lifecycle and activation) is installed', case when to_regclass('public.biz_apartment_activations') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7l is not installed yet', case when to_regclass('public.biz_expense_events') is null and to_regprocedure('public.biz_return_expense(uuid,text)') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the six expense functions this package replaces are exactly the reviewed versions', case when (select count(*) from fx join pg_proc p on p.oid = to_regprocedure(fx.sig) where md5(p.prosrc) = fx.body_md5) = 6 then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(fx.sig, ', ') from fx left join pg_proc p on p.oid = to_regprocedure(fx.sig) where p.oid is null or md5(p.prosrc) <> fx.body_md5), '')
  union all
  select 40, 'the constraints it changes exist under their expected names', case when (select count(*) from pg_constraint where conrelid = 'public.biz_expenses'::regclass and conname = 'biz_expenses_status_check') = 1
    and (select count(*) from pg_constraint where conrelid = 'public.biz_expense_approvals'::regclass and conname = 'biz_expense_approvals_expense_id_approver_decision_key') = 1 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'none of the new columns exists already', case when not exists (select 1 from information_schema.columns where table_schema = 'public' and ((table_name = 'biz_expenses' and column_name in ('claim_round', 'suspected_duplicate', 'previous_claim_id', 'returned_by', 'returned_at', 'returned_reason'))
    or (table_name = 'biz_expense_approvals' and column_name = 'round'))) then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'every expense has one of the six known states', case when not exists (select 1 from public.biz_expenses where status not in ('draft', 'submitted', 'approved', 'rejected', 'recognised', 'voided')) then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'informational: expenses by state, to compare afterwards', 'INFO', (select coalesce(string_agg(status || '=' || n, ' ' order by status), 'none') from (select status, count(*) n from public.biz_expenses group by 1) x)
  union all
  select 80, 'informational: approval decisions recorded', 'INFO', (select count(*) from public.biz_expense_approvals)::text
  union all
  select 90, 'informational: size of the ledger (unchanged by this package)', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: resident-claims pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
