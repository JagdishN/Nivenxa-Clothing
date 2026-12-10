-- LIVING BANK STATEMENT IMPORT, MATCHING AND RECONCILIATION (package 6r, 20261231): RE-ENABLE after bank-reconciliation-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_bank_lines') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_bank_lines', 'public.biz_bank_matches', 'public.biz_bank_reconciliations', 'public.biz_bank_stage_rows', 'public.biz_bank_statements'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and false then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_bank_book_items', 'public.biz_v_bank_lines', 'public.biz_v_bank_matches', 'public.biz_v_bank_reconciliations', 'public.biz_v_bank_stage_rows', 'public.biz_v_bank_statements', 'public.biz_v_money_accounts'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_bank_import_confirm(uuid,text)', 'public.biz_bank_import_discard(uuid,text)', 'public.biz_bank_match(uuid,jsonb,text,text)', 'public.biz_bank_reconciliation(uuid,uuid,date,numeric)', 'public.biz_bank_record_from_line(uuid,jsonb,text,text,boolean)', 'public.biz_bank_signoff(uuid,uuid,date,text,numeric,text,boolean)', 'public.biz_bank_stage(uuid,uuid,jsonb,text,numeric,numeric)', 'public.biz_bank_suggest(uuid)', 'public.biz_bank_unmatch(uuid,text)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
