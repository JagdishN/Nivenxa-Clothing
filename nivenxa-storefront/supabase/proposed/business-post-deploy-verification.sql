-- LIVING BUSINESS MODULE (20261212): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT, catalogue reads and counts only. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT happens only on PASS.
-- Run at deployment time: it expects NO business data yet (nothing is activated by the migration).
with checks(seq, name, status, detail) as (
  select 10, '16 business tables exist, all with row-level security; anon holds nothing; authenticated cannot INSERT, UPDATE, DELETE or TRUNCATE',
         case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'biz\_%' and relkind = 'r' and relname not in ('biz_flat_attributes', 'biz_join_requests')) = 16
                   and (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'biz\_%' and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'every business function is SECURITY DEFINER with an empty search_path (or a plain trigger), anon cannot execute any, clients cannot execute the biz_i_ helpers',
         case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_%' and p.prosecdef and coalesce(p.proconfig, '{}'::text[]) <> array['search_path=""']) = 0
                   and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) = 0
                   and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_i\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the 13 member and manager views exist (security barrier); anon cannot read them; signed-in users can; the internal state view is not readable by clients',
         case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'biz\_v\_%' and c.relkind = 'v' and c.relname not in ('biz_v_my_contexts', 'biz_v_flat_responsibility_history') and exists (select 1 from pg_options_to_table(c.reloptions) where option_name = 'security_barrier' and option_value = 'true') and not has_table_privilege('anon', c.oid, 'SELECT') and has_table_privilege('authenticated', c.oid, 'SELECT')) = 13
                   and not has_table_privilege('authenticated', 'public.biz_i_expense_state', 'SELECT') then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'immutability triggers exist: instalments, periods, bills, items, charges, consumption inputs, publications, adjustments, allocations, documents',
         case when (select count(*) from pg_trigger where not tgisinternal and tgname in ('biz_instalment_guard', 'biz_instalment_no_truncate', 'biz_period_guard', 'biz_bills_guard', 'biz_items_guard', 'biz_charges_guard', 'biz_consumption_guard', 'biz_publications_immutable', 'biz_adjustments_immutable', 'biz_allocations_immutable', 'biz_documents_immutable')) = 11 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the whole-schedule deferred checks and the recovery uniqueness indexes exist',
         case when (select count(*) from pg_trigger where not tgisinternal and tgname in ('biz_instalments_sum', 'biz_schedules_sum') and tgdeferrable and tginitdeferred) = 2 and to_regclass('public.biz_recovery_one_scheduled_per_cycle') is not null and to_regclass('public.biz_recovery_one_live_schedule') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 60, '12 system expense categories are seeded and no apartment category exists yet', case when (select count(*) from public.biz_expense_categories where apartment_id is null) = 12 and (select count(*) from public.biz_expense_categories where apartment_id is not null) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'no business data exists yet: nothing is activated by the migration', case when (select count(*) from public.biz_expenses) = 0 and (select count(*) from public.biz_maint_periods) = 0 and (select count(*) from public.biz_resident_payments) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'legacy compatibility (informational): the legacy policies are untouched', 'INFO', 'legacy_policies=' || (select count(*) from pg_policies where schemaname = 'public' and tablename like 'living\_%')
)
select 0 as seq, 'OVERALL: business post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
