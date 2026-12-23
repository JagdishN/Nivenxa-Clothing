-- LIVING EXPENSE ENTRY, DOCUMENTS AND CORRECTIONS (package 6b, 20261217): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261217100000_living_expense_entry_documents_corrections.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 7 client function(s) and SELECT on its 3 table(s) and 3 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: expense-entry-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_expense_recovery_plans') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_correct_expense(uuid,text,numeric,text,text,date)', 'public.biz_create_planned_recovery_schedule(uuid,boolean)', 'public.biz_expense_doc_access(text,boolean)', 'public.biz_next_open_cycle(uuid,date)', 'public.biz_plan_expense_recovery(uuid,date,integer,boolean)', 'public.biz_remove_expense_document(uuid,text)', 'public.biz_add_expense_document(uuid,text,text,text,bigint)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_expense_corrections', 'public.biz_expense_document_removals', 'public.biz_expense_recovery_plans', 'public.biz_v_expense_corrections', 'public.biz_v_expense_cycle', 'public.biz_v_expense_documents'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_correct_expense(uuid,text,numeric,text,text,date)', 'public.biz_create_planned_recovery_schedule(uuid,boolean)', 'public.biz_expense_doc_access(text,boolean)', 'public.biz_next_open_cycle(uuid,date)', 'public.biz_plan_expense_recovery(uuid,date,integer,boolean)', 'public.biz_remove_expense_document(uuid,text)', 'public.biz_add_expense_document(uuid,text,text,text,bigint)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
