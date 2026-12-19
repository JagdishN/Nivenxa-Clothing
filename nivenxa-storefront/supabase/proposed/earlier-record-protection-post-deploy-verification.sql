-- LIVING EARLIER-RECORD PROTECTION (package 7o, 20261231999900, RE-01 to RE-06 and RE-17): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if every check passes.
-- The behaviour is proved by the DB test living-earlier-record-protection-test.
with g(t) as (select unnest(array['living_maintenance_months', 'living_flat_ledger', 'living_advance_transfers', 'living_water_readings', 'living_water_supply_costs', 'living_water_bill_snapshots', 'living_reimbursement_settlements', 'living_financial_statements', 'living_expenses'])),
ops(f) as (select unnest(array['living_start_period(uuid,date,date,jsonb,uuid,jsonb)', 'living_record_expense(uuid,uuid,jsonb,numeric,text,text)', 'living_transfer_advance(uuid,uuid,uuid,numeric)', 'living_undo_advance_transfer(uuid)', 'living_rename_expense_category(uuid,text)'])),
internal(f) as (select unnest(array['living_i_period_closed(uuid)', 'living_i_month_closed(uuid,date)', 'living_i_records_guard()', 'living_i_closed_guard()', 'living_i_expense_guard()'])),
checks(seq, name, status, detail) as (
  select 10, 'the guard is on for the nine earlier-record tables', case when (select count(*) from g join pg_trigger t on t.tgrelid = to_regclass('public.' || g.t) and t.tgname = 'living_records_guard' and t.tgenabled = 'O' and t.tgtype & 2 = 2 and t.tgtype & 1 = 1) = 9 then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(g.t, ', ') from g where not exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.' || g.t) and t.tgname = 'living_records_guard' and t.tgenabled = 'O')), '')
  union all
  select 20, 'it covers insert, update and delete where it must (expenses: delete only)', case when (select bool_and(case when g.t = 'living_expenses' then t.tgtype & 28 = 8 else t.tgtype & 28 = 28 end) from g join pg_trigger t on t.tgrelid = to_regclass('public.' || g.t) and t.tgname = 'living_records_guard') then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the internal functions have the owner''s rights, a fixed search_path, and nobody may call them', case when (select count(*) from internal join pg_proc p on p.oid = to_regprocedure('public.' || internal.f) where p.prosecdef and p.proconfig = array['search_path=""']
    and not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the five operations run with the CALLER''s rights, a fixed search_path, for signed-in people only', case when (select count(*) from ops join pg_proc p on p.oid = to_regprocedure('public.' || ops.f) where not p.prosecdef and p.proconfig = array['search_path=""']
    and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the lifecycle guard still runs first on these tables', case when (select count(*) from g join pg_trigger t on t.tgrelid = to_regclass('public.' || g.t) and t.tgname = 'living_lifecycle_guard' and t.tgenabled = 'O') = 9 then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: earlier-record protection post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
