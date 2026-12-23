-- LIVING RECOVERY (revision 2): PRE-EXECUTION CHECK. READ-ONLY: one SELECT; catalogue reads and counts only. Run BEFORE the migration (the runner's --pre-verify, expecting PASS).
-- PASS means: the tables and columns the migration needs exist, none of the new objects exists yet (so this is a first run, not a re-run on a changed database), and no foreign overload of the function name exists.
-- Counts of open work are informational. A SQL error is a FAILED check, not a pass.
with checks(seq, name, status, detail) as (
  select 10, 'the Living tables the migration needs exist', case when to_regclass('public.living_maintenance_months') is not null and to_regclass('public.living_expenses') is not null and to_regclass('public.living_memberships') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'living_expenses has the recovery columns', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'living_expenses' and column_name in ('carry_forward_months', 'carry_forward_remaining', 'voided_at', 'created_at', 'amount', 'apartment_id')) = 6 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'living_maintenance_months has the expected columns', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months' and column_name in ('status', 'published_at', 'month', 'created_at', 'apartment_id')) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'none of the new objects exists yet (marker column, publication function, guard functions, triggers)',
         case when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months' and column_name = 'recovery_consumption')
                   and to_regprocedure('public.living_publish_period(uuid)') is null and to_regprocedure('public.living_guard_recovery_consumption()') is null and to_regprocedure('public.living_guard_direct_publication()') is null then 'PASS' else 'FAIL' end,
         'marker=' || exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months' and column_name = 'recovery_consumption') || ' function=' || (to_regprocedure('public.living_publish_period(uuid)') is not null)
  union all
  select 50, 'no other overload of living_publish_period exists', case when (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'living_publish_period') = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'no schema auth.uid() function missing (the function relies on it)', case when to_regprocedure('auth.uid()') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 90, 'open work at the time of the run (informational): draft periods, open recovery schedules', 'INFO',
         'draft_periods=' || (select count(*) from public.living_maintenance_months where status = 'draft') || ' open_recovery_expenses=' || (select count(*) from public.living_expenses where carry_forward_remaining > 0 and voided_at is null)
)
select 0 as seq, 'OVERALL: pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
