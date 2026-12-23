-- LIVING FOUNDATION: FORWARD RECOVERY (an emergency switch, NOT a migration, NOT an undo). Use ONLY if a defect is found AFTER the foundation migration was applied and clients must be stopped from calling it while a corrected
-- version is prepared. It REVOKES EXECUTE on every state-changing foundation function from signed-in users and revokes SELECT on the foundation tables and views from signed-in users. It deletes nothing, drops nothing and changes no row;
-- the ledger, audit trail and all history stay exactly as they are. The legacy Living application does not use any foundation object, so it is unaffected.
-- To resume: run foundation-forward-recovery-reenable.sql (restores exactly the grants the migration made, after confirming the function bodies are unchanged is the owner's review step).
-- This script is idempotent, runs in one transaction, and touches only objects whose names start with fnd_ or biz_.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare f record; t record; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.fnd_ledger_transactions') is null then raise exception 'the foundation is not installed: nothing to switch off'; end if;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig); n_f := n_f + 1;
  end loop;
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind in ('r', 'v') loop
    execute format('revoke all on public.%I from public, anon, authenticated', t.relname); n_t := n_t + 1;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  -- verify: nothing is left for clients
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))) then raise exception 'a function is still executable by clients'; end if;
  if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind in ('r', 'v') and (has_table_privilege('authenticated', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'SELECT'))) then raise exception 'a table or view is still readable by clients'; end if;
end $$;
commit;
