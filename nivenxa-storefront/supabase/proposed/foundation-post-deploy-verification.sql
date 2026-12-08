-- LIVING FOUNDATION (20261210100000): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT, catalogue reads and counts only. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT happens only on PASS.
-- It also may be run afterwards on its own. It checks structure and security, not business data (no ledger data exists after this migration).
with checks(seq, name, status, detail) as (
  select 10, '19 foundation tables exist, all with row-level security enabled',
         case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\_%' and relkind = 'r') = 19 and (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\_%' and relkind = 'r' and not relrowsecurity) = 0 then 'PASS' else 'FAIL' end,
         'tables=' || (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\_%' and relkind = 'r')
  union all
  select 20, 'anon holds no privilege on any foundation table or view; authenticated cannot INSERT, UPDATE, DELETE or TRUNCATE any table',
         case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'fnd\_%' and c.relkind in ('r', 'v') and has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')) = 0
                   and (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'fnd\_%' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'every SECURITY DEFINER foundation function has an empty search_path and anon cannot execute any foundation function',
         case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fnd\_%' and p.prosecdef and coalesce(p.proconfig, '{}'::text[]) <> array['search_path=""']) = 0
                   and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fnd\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'internal helper functions are not executable by signed-in users (period_for, audit, trigger functions)',
         case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('fnd_period_for', 'fnd_audit', 'fnd_forbid_change', 'fnd_txn_period_guard', 'fnd_check_txn_balance', 'fnd_trg_entries_balance', 'fnd_trg_txn_has_entries', 'fnd_settings_guard') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'all 5 views exist and are SECURITY INVOKER (the caller''s row-level security applies)',
         case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'fnd\_v\_%' and c.relkind = 'v') = 5
                   and (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'fnd\_v\_%' and c.relkind = 'v' and coalesce((select option_value = 'true' from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'), false)) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the ledger is append-only and balance-enforced: immutability triggers, no-truncate triggers and the two deferred balance triggers exist',
         case when (select count(*) from pg_trigger where not tgisinternal and tgname in ('fnd_txn_immutable', 'fnd_entries_immutable', 'fnd_audit_immutable', 'fnd_settings_immutable', 'fnd_txn_no_truncate', 'fnd_entries_no_truncate', 'fnd_audit_no_truncate', 'fnd_txn_period_guard', 'fnd_settings_guard')) = 9
                   and (select count(*) from pg_trigger where not tgisinternal and tgname in ('fnd_entries_balance', 'fnd_txn_has_entries') and tgdeferrable and tginitdeferred) = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'btree_gist is installed and the effective-dating exclusion constraints exist (memberships, roles, relationships, responsibility)',
         case when exists (select 1 from pg_extension where extname = 'btree_gist') and (select count(*) from pg_constraint where contype = 'x' and conrelid::regclass::text in ('fnd_memberships', 'fnd_management_roles', 'fnd_flat_relationships', 'fnd_flat_responsibility', 'public.fnd_memberships', 'public.fnd_management_roles', 'public.fnd_flat_relationships', 'public.fnd_flat_responsibility')) = 4 then 'PASS' else 'FAIL' end,
         'extension_schema=' || coalesce((select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'btree_gist'), 'none')
  union all
  select 80, 'the additive unique constraint on living_flats exists', case when exists (select 1 from pg_constraint where conname = 'living_flats_id_apartment_uk' and contype = 'u') then 'PASS' else 'FAIL' end, ''
  union all
  select 90, 'reference data: the India regional template and the currencies are present; no ledger data and no apartment configuration exist yet (nothing is activated by the migration)',
         case when (select count(*) from public.fnd_regional_templates where country_code = 'IN') = 1 and (select count(*) from public.fnd_currencies) >= 1 and (select count(*) from public.fnd_ledger_transactions) = 0 and (select count(*) from public.fnd_apartment_settings) = 0 then 'PASS' else 'FAIL' end,
         'currencies=' || (select count(*) from public.fnd_currencies) || ' templates=' || (select count(*) from public.fnd_regional_templates)
  union all
  select 100, 'legacy compatibility (informational): the legacy tables still have their row-level security and policies; counts only', 'INFO',
         'legacy_policies=' || (select count(*) from pg_policies where schemaname = 'public' and tablename like 'living\_%') || ' legacy_rls_tables=' || (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'living\_%' and relkind = 'r' and relrowsecurity)
)
select 0 as seq, 'OVERALL: foundation post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
