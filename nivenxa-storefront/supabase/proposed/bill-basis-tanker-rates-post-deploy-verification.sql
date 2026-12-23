-- LIVING BILL BASIS AND TANKER RATES (package 7s, 20261231999940): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. Counts only, no names. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if OVERALL is PASS.
-- The behaviour is proved by the DB test living-bill-basis-tanker-rates-test.
with checks(seq, name, status, detail) as (
  select 10, 'every published month that is past or closed has its split settings kept', case when not exists (select 1 from public.living_maintenance_months m where m.status = 'published' and (exists (select 1 from public.living_financial_statements s where s.maintenance_month_id = m.id) or exists (select 1 from public.living_maintenance_months n where n.apartment_id = m.apartment_id and n.month > m.month))
    and not exists (select 1 from public.living_period_bill_basis b where b.maintenance_month_id = m.id and b.apartment_id = m.apartment_id)) then 'PASS' else 'FAIL' end, 'months=' || (select count(*) from public.living_period_bill_basis)
  union all
  select 20, 'the five guards of this package are on', case when (select count(*) from pg_trigger t where t.tgenabled = 'O' and not t.tgisinternal and (t.tgname, t.tgrelid) in (('living_bill_basis', 'public.living_maintenance_months'::regclass), ('living_bill_basis', 'public.living_financial_statements'::regclass), ('living_records_rates', 'public.living_maintenance_months'::regclass),
    ('living_records_guard', 'public.living_tanker_rates'::regclass), ('living_tanker_rates_by_function', 'public.living_tanker_rates'::regclass))) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'both new tables: row-level security, read by the members of the apartment, written by nobody directly, nothing for visitors', case when (select count(*) from pg_class c where c.oid in ('public.living_period_bill_basis'::regclass, 'public.living_tanker_rate_states'::regclass) and c.relrowsecurity) = 2
    and (select count(*) from pg_policies where schemaname = 'public' and tablename in ('living_period_bill_basis', 'living_tanker_rate_states')) = 2
    and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['public.living_period_bill_basis', 'public.living_tanker_rate_states']) t, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p where has_table_privilege(r, t, p))
    and not has_table_privilege('anon', 'public.living_period_bill_basis', 'SELECT') and not has_table_privilege('anon', 'public.living_tanker_rate_states', 'SELECT') then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'tanker rates are saved by one function for administrators; the internal functions cannot be called', case when has_function_privilege('authenticated', 'public.living_save_tanker_rates(uuid,date,text,jsonb)', 'EXECUTE') and not has_function_privilege('anon', 'public.living_save_tanker_rates(uuid,date,text,jsonb)', 'EXECUTE')
    and (select prosecdef and proconfig = array['search_path=""'] and prosrc like '%enter every rate of this form%' and prosrc like '%m.role = ''admin''%' from pg_proc where oid = 'public.living_save_tanker_rates(uuid,date,text,jsonb)'::regprocedure)
    and not exists (select 1 from pg_proc p where p.oid in ('public.living_i_keep_bill_basis(uuid,text)'::regprocedure, 'public.living_i_bill_basis()'::regprocedure, 'public.living_i_tanker_rate_on(uuid,date)'::regprocedure, 'public.living_i_tanker_rates_by_function()'::regprocedure, 'public.living_i_tanker_closed_guard()'::regprocedure, 'public.living_i_publish_needs_rates()'::regprocedure) and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the application can see the new level of this database', case when public.living_database_level() >= 2 and has_function_privilege('authenticated', 'public.living_database_level()', 'EXECUTE') and not has_function_privilege('anon', 'public.living_database_level()', 'EXECUTE') then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: package 7s post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
