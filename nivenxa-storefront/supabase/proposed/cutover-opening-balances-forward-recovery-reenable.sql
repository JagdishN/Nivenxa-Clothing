-- LIVING CUTOVER, OPENING BALANCES AND HISTORY (package 6u, 20261231): RE-ENABLE after cutover-opening-balances-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_opening_batches') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_legacy_freeze', 'public.biz_legacy_load_runs', 'public.biz_legacy_records', 'public.biz_opening_batches', 'public.biz_opening_items'] loop
    if not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    execute format('grant select on %s to authenticated', s);
  end loop;
  foreach s in array array['public.biz_v_cutover', 'public.biz_v_earlier_records', 'public.biz_v_opening_batches', 'public.biz_v_opening_items'] loop execute format('grant select on %s to authenticated', s); end loop;
  foreach s in array array['public.biz_earlier_summary(uuid,date,date)', 'public.biz_opening_add(uuid,text,text,numeric,text,uuid,text,text,text,jsonb)', 'public.biz_opening_confirm(uuid,numeric,boolean,text,jsonb)', 'public.biz_opening_decide(uuid,boolean,text,boolean)', 'public.biz_opening_post(uuid,boolean)', 'public.biz_opening_start(uuid,date)', 'public.biz_opening_submit(uuid)', 'public.biz_opening_withdraw(uuid,text,boolean)'] loop execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end loop;
end $$;
commit;
