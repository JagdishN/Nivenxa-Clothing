-- LIVING FOUNDATION: RE-ENABLE after foundation-forward-recovery.sql. NOT a migration. Restores exactly what the migrations granted: SELECT on foundation and business tables and views to signed-in users (row-level security still
-- decides what each person sees), and EXECUTE on the client-callable functions (never on internal helpers, never to anon or PUBLIC). It first refuses to run unless row-level security is still enabled on every table and no client holds a
-- write privilege on any table, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare f record; t record;
begin
  if to_regclass('public.fnd_ledger_transactions') is null then raise exception 'the foundation is not installed'; end if;
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t.relname)::regclass) then raise exception 'row-level security is disabled on %: do not re-enable', t.relname; end if;
    if has_table_privilege('authenticated', ('public.' || t.relname)::regclass, 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'authenticated holds a write privilege on %: do not re-enable', t.relname; end if;
  end loop;
  for t in select c.relname, c.relkind from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind in ('r', 'v') and c.relname <> 'biz_i_expense_state' loop
    execute format('grant select on public.%I to authenticated', t.relname);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') loop
    if f.proname in ('fnd_period_for', 'fnd_audit', 'fnd_forbid_change', 'fnd_txn_period_guard', 'fnd_check_txn_balance', 'fnd_trg_entries_balance', 'fnd_trg_txn_has_entries', 'fnd_settings_guard') or f.proname like 'biz\_i\_%' then continue; end if;
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
commit;
