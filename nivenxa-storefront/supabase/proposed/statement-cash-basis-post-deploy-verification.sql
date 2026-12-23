-- LIVING STATEMENT CASH BASIS (package 7u, 20261231999960): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. Counts only, no names. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only
-- if OVERALL is PASS. The behaviour is proved by the DB test living-statement-cash-basis.
with inn(s) as (select unnest(array['public.living_i_repayments(uuid,timestamptz)', 'public.living_i_owed_to_residents(uuid,date,timestamptz)', 'public.living_i_cash_lines(uuid,timestamptz)', 'public.living_i_cash_walk(uuid,timestamptz)', 'public.living_i_statements_in_review(uuid)', 'public.living_i_statement_details()', 'public.living_i_repayment_limit()', 'public.living_i_closed_guard()', 'public.living_i_opening_cash_hold()'])),
checks(seq, name, status, detail) as (
  select 10, 'the check of a statement, its details and the limit of a repayment are on', case when (select count(*) from pg_trigger t where t.tgenabled = 'O' and not t.tgisinternal and (t.tgname, t.tgrelid) in (('living_records_guard', 'public.living_financial_statements'::regclass), ('living_statement_details', 'public.living_financial_statements'::regclass),
    ('living_records_guard', 'public.living_reimbursement_settlements'::regclass), ('living_repayment_limit', 'public.living_reimbursement_settlements'::regclass), ('living_opening_cash_hold', 'public.living_apartments'::regclass))) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the hold of the recovery is there and off', case when (select count(*) from pg_trigger t where t.tgname = 'living_hold_money' and t.tgenabled = 'D') = 3 and not exists (select 1 from pg_trigger t where t.tgname = 'living_hold_money' and t.tgenabled <> 'D') then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'a statement is checked by the same calculation the screens read, and refused while an earlier one is in review', case when (select prosrc from pg_proc where oid = 'public.living_i_closed_guard()'::regprocedure) like '%public.living_i_cash_walk(%' and (select prosrc from pg_proc where oid = 'public.living_i_closed_guard()'::regprocedure) like '%public.living_i_statements_in_review(%'
    and (select prosrc from pg_proc where oid = 'public.living_cash_position(uuid)'::regprocedure) like '%public.living_i_cash_walk(%' then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the screens'' function is for signed-in people and checks who is asking; the internal functions cannot be called', case when (select count(*) from pg_proc p where p.oid = 'public.living_cash_position(uuid)'::regprocedure and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%living_memberships%' and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE') and not has_function_privilege('service_role', p.oid, 'EXECUTE')) = 1
    and (select count(*) from inn join pg_proc p on p.oid = to_regprocedure(inn.s) where p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE') and not has_function_privilege('service_role', p.oid, 'EXECUTE')) = 9 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the details of statements: row-level security, nothing for visitors, written by nobody directly', case when (select relrowsecurity from pg_class where oid = 'public.living_statement_details'::regclass) and not has_table_privilege('anon', 'public.living_statement_details', 'SELECT')
    and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p where has_table_privilege(r, 'public.living_statement_details', p)) then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'every statement with details adds up: closing = opening + collections - paid from the account - repaid in cash, and its expenses are counted once', case when not exists (select 1 from public.living_statement_details d join public.living_financial_statements s on s.id = d.statement_id
    where s.closing_balance <> s.opening_balance + s.collections - d.paid_from_account - d.repaid_in_cash or s.expenses <> d.paid_from_account + d.paid_by_residents) then 'PASS' else 'FAIL' end, 'with details=' || (select count(*) from public.living_statement_details)
  union all
  select 70, 'the application can see the new level of this database', case when public.living_database_level() >= 4 and has_function_privilege('authenticated', 'public.living_database_level()', 'EXECUTE') and not has_function_privilege('anon', 'public.living_database_level()', 'EXECUTE') then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'earlier statements that took resident-paid expenses off twice (they stay; the next statement of these apartments waits for the owner''s decision)', 'INFO', 'statements=' || (select count(*) from public.living_apartments a cross join lateral public.living_i_statements_in_review(a.id))
)
select 0 as seq, 'OVERALL: package 7u post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
