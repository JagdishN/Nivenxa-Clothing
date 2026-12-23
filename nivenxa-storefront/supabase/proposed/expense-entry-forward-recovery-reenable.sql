-- LIVING EXPENSE ENTRY, DOCUMENTS AND CORRECTIONS (package 6b, 20261217): RE-ENABLE after expense-entry-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_expense_recovery_plans') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_expense_corrections', 'public.biz_expense_document_removals', 'public.biz_expense_recovery_plans'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_expense_corrections', 'public.biz_v_expense_cycle', 'public.biz_v_expense_documents'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_correct_expense(uuid,text,numeric,text,text,date)', 'public.biz_create_planned_recovery_schedule(uuid,boolean)', 'public.biz_expense_doc_access(text,boolean)', 'public.biz_next_open_cycle(uuid,date)', 'public.biz_plan_expense_recovery(uuid,date,integer,boolean)', 'public.biz_remove_expense_document(uuid,text)', 'public.biz_add_expense_document(uuid,text,text,text,bigint)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
