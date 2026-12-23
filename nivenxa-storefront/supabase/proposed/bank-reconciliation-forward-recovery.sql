-- LIVING BANK STATEMENT IMPORT, MATCHING AND RECONCILIATION (package 6r, 20261231): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231200000_living_bank_reconciliation.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 9 client function(s) and SELECT on its 5 table(s) and 7 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: bank-reconciliation-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_bank_lines') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_bank_import_confirm(uuid,text)', 'public.biz_bank_import_discard(uuid,text)', 'public.biz_bank_match(uuid,jsonb,text,text)', 'public.biz_bank_reconciliation(uuid,uuid,date,numeric)', 'public.biz_bank_record_from_line(uuid,jsonb,text,text,boolean)', 'public.biz_bank_signoff(uuid,uuid,date,text,numeric,text,boolean)', 'public.biz_bank_stage(uuid,uuid,jsonb,text,numeric,numeric)', 'public.biz_bank_suggest(uuid)', 'public.biz_bank_unmatch(uuid,text)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_bank_lines', 'public.biz_bank_matches', 'public.biz_bank_reconciliations', 'public.biz_bank_stage_rows', 'public.biz_bank_statements', 'public.biz_v_bank_book_items', 'public.biz_v_bank_lines', 'public.biz_v_bank_matches', 'public.biz_v_bank_reconciliations', 'public.biz_v_bank_stage_rows', 'public.biz_v_bank_statements', 'public.biz_v_money_accounts'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_bank_import_confirm(uuid,text)', 'public.biz_bank_import_discard(uuid,text)', 'public.biz_bank_match(uuid,jsonb,text,text)', 'public.biz_bank_reconciliation(uuid,uuid,date,numeric)', 'public.biz_bank_record_from_line(uuid,jsonb,text,text,boolean)', 'public.biz_bank_signoff(uuid,uuid,date,text,numeric,text,boolean)', 'public.biz_bank_stage(uuid,uuid,jsonb,text,numeric,numeric)', 'public.biz_bank_suggest(uuid)', 'public.biz_bank_unmatch(uuid,text)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
