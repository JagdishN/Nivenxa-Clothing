-- LIVING OTHER INCOME AND TRANSFERS (package 6w, 20261231700000): RE-ENABLE after other-income-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted to signed-in users.
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_money_entries') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_income_categories', 'public.biz_money_entries', 'public.biz_money_entry_decisions', 'public.biz_money_entry_documents'] loop
    if not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    execute format('grant select on %s to authenticated', s);
  end loop;
  foreach s in array array['public.biz_v_income_categories', 'public.biz_v_funds', 'public.biz_v_money_entries', 'public.biz_v_money_documents', 'public.biz_v_other_income'] loop execute format('grant select on %s to authenticated', s); end loop;
  foreach s in array array['public.biz_add_income_category(uuid,text,text)', 'public.biz_set_income_category_active(uuid,boolean)', 'public.biz_add_event_fund(uuid,text)', 'public.biz_record_income(uuid,text,date,text,numeric,text,text,text,text,text,uuid,text,text,boolean,uuid,uuid)', 'public.biz_record_transfer(uuid,text,date,numeric,text,text,text,text,text)', 'public.biz_release_prepaid(uuid,text,date,numeric)', 'public.biz_decide_money_entry(uuid,boolean,text)', 'public.biz_reverse_money_entry(uuid,text,date)', 'public.biz_add_money_document(uuid,text,text,text,bigint)', 'public.biz_remove_money_document(uuid,text)'] loop execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end loop;
end $$;
commit;
