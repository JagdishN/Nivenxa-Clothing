-- LIVING PAYMENT ALLOCATION AND WATER (20261213): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. Runs inside the migration's transaction (--post-verify); COMMIT happens only on PASS.
with checks(seq, name, status, detail) as (
  select 10, '8 new tables exist (allocation events and 7 water tables), all with row-level security; anon holds nothing; clients cannot write',
         case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (relname = 'biz_allocation_events' or relname like 'biz\_water\_%') and relrowsecurity) = 8
                   and (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'biz\_%' and (not c.relrowsecurity or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'every SECURITY DEFINER biz function has an empty search_path; anon executes none; clients execute no biz_i_ helper',
         case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_%' and p.prosecdef and coalesce(p.proconfig, '{}'::text[]) <> array['search_path=""']) = 0
                   and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) = 0
                   and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_i\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the 5 new views are security-barrier views readable by signed-in users and not by anon',
         case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('biz_v_payment_allocation_history', 'biz_v_resident_payments', 'biz_v_water_readings', 'biz_v_water_consumption_recovery', 'biz_v_water_sources') and exists (select 1 from pg_options_to_table(c.reloptions) where option_name = 'security_barrier' and option_value = 'true') and has_table_privilege('authenticated', c.oid, 'SELECT') and not has_table_privilege('anon', c.oid, 'SELECT')) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'immutability and publication guards exist (allocation events, water snapshot, water publication)',
         case when (select count(*) from pg_trigger where not tgisinternal and tgname in ('biz_allocation_events_immutable', 'biz_allocation_events_no_truncate', 'biz_water_snapshot_guard', 'biz_water_publication_guard')) = 4 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'period kind column, the replacement uniqueness and the single-live-meter index exist',
         case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'biz_maint_periods' and column_name = 'period_kind') and exists (select 1 from pg_constraint where conname = 'biz_maint_periods_kind_month_seq_key') and not exists (select 1 from pg_constraint where conname = 'biz_maint_periods_apartment_id_month_seq_key') and to_regclass('public.biz_water_one_live_flat_meter') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'existing periods all have kind maintenance and no water or allocation data exists yet (nothing is activated)',
         case when (select count(*) from public.biz_maint_periods where period_kind <> 'maintenance') = 0 and (select count(*) from public.biz_allocation_events) = 0 and (select count(*) from public.biz_water_meters) = 0 then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: payments and water post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
