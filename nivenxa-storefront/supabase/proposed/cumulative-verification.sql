-- LIVING FINANCIAL RELEASES (packages 1 to 5): VERSION-AWARE CUMULATIVE VERIFICATION. READ-ONLY: one SELECT. Valid after ANY of the five packages, and again after all of them. It first detects which package is the
-- highest one installed (by marker objects), then checks the structure that package level must have, plus the security properties that must hold at every level. Use it after each package (together with that
-- package's own verification) and as the final check after package 5. It never assumes an earlier package's own verification script still holds: package 4 changes package 3 objects, so package 3's counts are
-- superseded and are checked here at level 4 and above only as the level-4 counts.
-- Expected counts were measured by applying the packages one after another on a clean copy of the production-state baseline (PostgreSQL 17.6, local), not copied from documentation.
with
lvl as (
  select case when to_regprocedure('public.biz_water_readiness(uuid,date)') is not null then 5
              when to_regclass('public.biz_water_meters') is not null then 4
              when to_regclass('public.biz_expenses') is not null then 3
              when to_regclass('public.biz_join_requests') is not null then 2
              when to_regclass('public.fnd_ledger_transactions') is not null then 1 else 0 end as n),
apr(on_) as (select to_regclass('public.biz_approval_policies') is not null),
ext(on_) as (select to_regclass('public.biz_expense_recovery_plans') is not null),
wat(on_) as (select to_regclass('public.biz_water_tariffs') is not null),
cyc(on_) as (select to_regprocedure('public.biz_expense_cycle_for(uuid,date)') is not null),
pol(on_) as (select to_regclass('public.biz_maintenance_policies') is not null),
rpt(on_) as (select to_regprocedure('public.biz_period_financial_report(uuid,date)') is not null),
fac(on_) as (select to_regclass('public.biz_facilities') is not null),
tim(on_) as (select to_regclass('public.biz_billing_config') is not null),
rsp(on_) as (select to_regclass('public.biz_expense_responsibility') is not null),
cmp(on_) as (select to_regclass('public.biz_flat_due_extensions') is not null),
lif(on_) as (select to_regclass('public.biz_change_requests') is not null),
rea(on_) as (select to_regprocedure('public.biz_reallocate_payment(uuid,text,jsonb,jsonb,text)') is not null and position('payment_reallocation' in pg_get_functiondef(to_regprocedure('public.biz_reallocate_payment(uuid,text,jsonb,jsonb,text)'))) > 0),
-- optional packages add fixed object counts on top of the level: 6j (approval lifecycle) 14 tables, 2 views, 20 functions, 14 triggers, 14 policies; 6i (billing timing completion) 6 tables, 5 views, 17 functions, 8 triggers, 6 policies; 6h (responsibility and funding) 6 tables, 4 views, 12 functions, 6 triggers, 6 policies; 6g (billing timing) 3 tables, 5 views, 9 functions, 5 triggers, 3 policies; 6f (facilities and services) 2 tables, 2 views, 5 functions, 2 triggers, 2 policies; 6e (period report) 1 view, 5 functions; 6d (maintenance policies) 2 tables, 3 views, 12 functions, 4 triggers, 2 policies; 6c (cycle selection) 2 functions; 6 (water extensions, v2) 8 tables, 9 views, 31 functions, 8 triggers, 8 policies; 6a (approval policy) 3 tables, 2 views, 3 functions, 6 triggers, 3 policies; 6b (expense entry, documents, corrections) 3 tables, 3 views, 6 functions, 3 triggers, 3 policies
d(tables, views, functions, triggers, policies) as (select (case when a.on_ then 3 else 0 end) + (case when x.on_ then 3 else 0 end) + (case when w.on_ then 8 else 0 end) + (case when z.on_ then 2 else 0 end) + (case when r.on_ then 2 else 0 end) + (case when t.on_ then 3 else 0 end) + (case when u.on_ then 6 else 0 end) + (case when v.on_ then 6 else 0 end) + (case when l.on_ then 14 else 0 end), (case when a.on_ then 2 else 0 end) + (case when x.on_ then 3 else 0 end) + (case when w.on_ then 9 else 0 end) + (case when z.on_ then 3 else 0 end) + (case when q.on_ then 1 else 0 end) + (case when r.on_ then 2 else 0 end) + (case when t.on_ then 5 else 0 end) + (case when u.on_ then 4 else 0 end) + (case when v.on_ then 5 else 0 end) + (case when l.on_ then 2 else 0 end), (case when a.on_ then 3 else 0 end) + (case when x.on_ then 6 else 0 end) + (case when w.on_ then 31 else 0 end) + (case when y.on_ then 2 else 0 end) + (case when z.on_ then 12 else 0 end) + (case when q.on_ then 5 else 0 end) + (case when r.on_ then 5 else 0 end) + (case when t.on_ then 9 else 0 end) + (case when u.on_ then 12 else 0 end) + (case when v.on_ then 17 else 0 end) + (case when l.on_ then 20 else 0 end), (case when a.on_ then 6 else 0 end) + (case when x.on_ then 3 else 0 end) + (case when w.on_ then 8 else 0 end) + (case when z.on_ then 4 else 0 end) + (case when r.on_ then 2 else 0 end) + (case when t.on_ then 5 else 0 end) + (case when u.on_ then 6 else 0 end) + (case when v.on_ then 8 else 0 end) + (case when l.on_ then 14 else 0 end), (case when a.on_ then 3 else 0 end) + (case when x.on_ then 3 else 0 end) + (case when w.on_ then 8 else 0 end) + (case when z.on_ then 2 else 0 end) + (case when r.on_ then 2 else 0 end) + (case when t.on_ then 3 else 0 end) + (case when u.on_ then 6 else 0 end) + (case when v.on_ then 6 else 0 end) + (case when l.on_ then 14 else 0 end) from apr a, ext x, wat w, cyc y, pol z, rpt q, fac r, tim t, rsp u, cmp v, lif l),
-- the approval policy package (6a) is independent of the water package: when present it adds 3 tables, 2 views, 3 functions, 6 triggers and 3 policies on top of whatever level is installed
want(n, tables, views, functions, triggers, policies) as (
  values (1, 19, 5, 32, 11, 19), (2, 21, 7, 45, 11, 21), (3, 37, 21, 85, 24, 37), (4, 45, 26, 104, 28, 45), (5, 45, 27, 106, 28, 45)),
got as (
  select (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (relname like 'fnd\_%' or relname like 'biz\_%')) as tables,
         (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v' and (relname like 'fnd\_%' or relname like 'biz\_%')) as views,
         (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'fnd\_%' or proname like 'biz\_%')) as functions,
         (select count(*) from pg_trigger t join pg_class k on k.oid = t.tgrelid where k.relnamespace = 'public'::regnamespace and not t.tgisinternal and (k.relname like 'fnd\_%' or k.relname like 'biz\_%')) as triggers,
         (select count(*) from pg_policies where schemaname = 'public' and (tablename like 'fnd\_%' or tablename like 'biz\_%')) as policies),
checks(seq, name, status, detail) as (
  select 10, 'a financial package is installed and the highest installed package level is identified', case when (select n from lvl) between 1 and 5 then 'PASS' else 'FAIL' end, 'level=' || (select n from lvl)
  union all
  select 20, 'object counts equal the measured counts for that package level plus the optional packages installed (tables, views, functions, triggers, policies)',
         case when exists (select 1 from want w, got g, lvl l, d where w.n = l.n and (w.tables + d.tables, w.views + d.views, w.functions + d.functions, w.triggers + d.triggers, w.policies + d.policies) = (g.tables, g.views, g.functions, g.triggers, g.policies)) then 'PASS' else 'FAIL' end,
         (select 'got ' || g.tables || '/' || g.views || '/' || g.functions || '/' || g.triggers || '/' || g.policies || ' want ' || coalesce((w.tables + d.tables) || '/' || (w.views + d.views) || '/' || (w.functions + d.functions) || '/' || (w.triggers + d.triggers) || '/' || (w.policies + d.policies), 'n/a') from got g, d, lvl l left join want w on w.n = l.n)
  union all
  select 30, 'row-level security is enabled on every fnd_ and biz_ table; anon holds no privilege on any of them; no client holds a write privilege on any of them',
         case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and (not c.relrowsecurity or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'every SECURITY DEFINER fnd_/biz_ function has an empty search_path; anon executes none; no client can execute an internal helper (biz_i_*)',
         case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and p.prosecdef and coalesce(p.proconfig, '{}'::text[]) <> array['search_path=""']) = 0
                   and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) = 0
                   and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_i\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'every fnd_/biz_ view is a security-barrier or security-invoker view (row-level security or its own filter applies) readable by signed-in users and not by anon (the internal state view is not readable by clients)',
         case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v' and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relname <> 'biz_i_expense_state'
                      and (not (coalesce(c.reloptions @> array['security_barrier=true'], false) or coalesce(c.reloptions @> array['security_invoker=true'], false)) or not has_table_privilege('authenticated', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'SELECT'))) = 0
                   and (to_regclass('public.biz_i_expense_state') is null or not has_table_privilege('authenticated', 'public.biz_i_expense_state', 'SELECT')) then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the ledger is protected: the balance constraint triggers exist and no existing transaction is unbalanced',
         case when (select count(*) from pg_trigger t where t.tgconstraint <> 0 and not t.tgisinternal and t.tgrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\_%')) >= 2
                   and (select count(*) from (select txn_id from public.fnd_ledger_entries group by 1 having sum(case side when 'debit' then amount else -amount end) <> 0) q) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'level 4 and above: package 4 replacements are in force (billing period kind exists; the replacement uniqueness replaces the package 3 constraint)',
         case when (select n from lvl) < 4 then 'INFO' when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'biz_maint_periods' and column_name = 'period_kind')
                   and exists (select 1 from pg_constraint where conname = 'biz_maint_periods_kind_month_seq_key') and not exists (select 1 from pg_constraint where conname = 'biz_maint_periods_apartment_id_month_seq_key') then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'level 5: readiness functions are callable by signed-in users and not by anon', case when (select n from lvl) < 5 then 'INFO'
         when to_regprocedure('public.biz_water_readiness(uuid,date)') is null or to_regprocedure('public.biz_maintenance_readiness(uuid,date)') is null then 'FAIL'
         when has_function_privilege('authenticated', 'public.biz_water_readiness(uuid,date)', 'EXECUTE') and has_function_privilege('authenticated', 'public.biz_maintenance_readiness(uuid,date)', 'EXECUTE')
              and not has_function_privilege('anon', 'public.biz_water_readiness(uuid,date)', 'EXECUTE') then 'PASS' else 'FAIL' end, ''
  union all
  select 90, 'approval policy package (6a), when installed: the policy functions exist, are callable by signed-in users only, and the three replaced expense functions keep their signatures', case when not (select on_ from apr) then 'INFO'
         when to_regprocedure('public.biz_set_approval_policy(uuid,text,numeric,text)') is not null and to_regprocedure('public.biz_approve_expense(uuid)') is not null and to_regprocedure('public.biz_submit_expense(uuid)') is not null and to_regprocedure('public.biz_reject_expense(uuid,text)') is not null
              and has_function_privilege('authenticated', 'public.biz_set_approval_policy(uuid,text,numeric,text)', 'EXECUTE') and not has_function_privilege('anon', 'public.biz_set_approval_policy(uuid,text,numeric,text)', 'EXECUTE') then 'PASS' else 'FAIL' end, ''
  union all
  select 100, 'expense entry package (6b), when installed: its functions exist and are callable by signed-in users only; the document function keeps its signature; the private bucket and its read and insert policies exist where storage is present', case when not (select on_ from ext) then 'INFO'
         when to_regprocedure('public.biz_plan_expense_recovery(uuid,date,integer,boolean)') is not null and to_regprocedure('public.biz_create_planned_recovery_schedule(uuid,boolean)') is not null and to_regprocedure('public.biz_correct_expense(uuid,text,numeric,text,text,date)') is not null
              and to_regprocedure('public.biz_add_expense_document(uuid,text,text,text,bigint)') is not null and to_regprocedure('public.biz_expense_doc_access(text,boolean)') is not null
              and has_function_privilege('authenticated', 'public.biz_correct_expense(uuid,text,numeric,text,text,date)', 'EXECUTE') and not has_function_privilege('anon', 'public.biz_correct_expense(uuid,text,numeric,text,text,date)', 'EXECUTE') and not has_function_privilege('anon', 'public.biz_expense_doc_access(text,boolean)', 'EXECUTE')
              and (to_regclass('storage.objects') is null or ((select count(*) from storage.buckets where id = 'expense-documents' and not public) = 1 and (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname in ('biz_expense_documents_read', 'biz_expense_documents_insert')) = 2
                   and (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'biz_expense_documents_%') = 2)) then 'PASS' else 'FAIL' end, ''
  union all
  select 110, 'water extensions package (6), when installed: tariff, mapping, common-estimate, gap-policy and preview functions exist and are callable by signed-in users only; the legacy preparation, the core and the slab helper are internal; the new tables are protected; the calculation accepts the custom method and the preparation uses the shared core', case when not (select on_ from wat) then 'INFO'
         when to_regprocedure('public.biz_water_set_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text)') is not null and to_regprocedure('public.biz_water_map_meter(uuid,date,uuid,text)') is not null and to_regprocedure('public.biz_water_propose_gap_carry(uuid,date,numeric,date,text)') is not null
              and to_regprocedure('public.biz_water_decide_gap_carry(uuid,boolean,text)') is not null and to_regprocedure('public.biz_water_set_flat_mode(uuid,uuid,date,text,text)') is not null and to_regprocedure('public.biz_water_set_gap_policy(uuid,text,numeric,text,boolean)') is not null
              and to_regprocedure('public.biz_water_set_common_estimate(uuid,date,numeric,text)') is not null and to_regprocedure('public.biz_water_preview_period(uuid)') is not null and to_regprocedure('public.biz_water_setup_issues(uuid,date)') is not null and to_regprocedure('public.biz_i_water_prepare_legacy(uuid)') is not null
              and has_function_privilege('authenticated', 'public.biz_water_set_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text)', 'EXECUTE') and not has_function_privilege('anon', 'public.biz_water_set_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text)', 'EXECUTE')
              and not has_function_privilege('authenticated', 'public.biz_i_water_prepare_legacy(uuid)', 'EXECUTE') and not has_function_privilege('authenticated', 'public.biz_i_water_prepare_core(uuid,boolean)', 'EXECUTE') and not has_function_privilege('authenticated', 'public.biz_i_water_slab_charge(uuid,numeric,integer)', 'EXECUTE')
              and (select count(*) from pg_class k where k.relnamespace = 'public'::regnamespace and k.relname in ('biz_water_tariffs', 'biz_water_tariff_slabs', 'biz_water_config', 'biz_water_flat_modes', 'biz_water_meter_mappings', 'biz_water_common_estimates', 'biz_water_gap_policies', 'biz_water_gap_carryforwards') and k.relrowsecurity and not has_table_privilege('authenticated', k.oid, 'INSERT,UPDATE,DELETE')) = 8
              and position('''custom''' in pg_get_functiondef(to_regprocedure('public.biz_calculate_period(uuid)'))) > 0 and position('biz_i_water_prepare_core' in pg_get_functiondef(to_regprocedure('public.biz_water_prepare_period(uuid)'))) > 0 then 'PASS'
         else 'FAIL' end, ''
  union all
  select 120, 'cycle selection package (6c), when installed: the cycle decision function is callable by signed-in users only, the natural-month helper is internal, and the plan function applies the earlier-cycle rule', case when not (select on_ from cyc) then 'INFO'
         when to_regprocedure('public.biz_i_expense_natural_month(uuid,date)') is not null and has_function_privilege('authenticated', 'public.biz_expense_cycle_for(uuid,date)', 'EXECUTE') and not has_function_privilege('anon', 'public.biz_expense_cycle_for(uuid,date)', 'EXECUTE')
              and not has_function_privilege('authenticated', 'public.biz_i_expense_natural_month(uuid,date)', 'EXECUTE') and position('earlier than the expense period' in pg_get_functiondef(to_regprocedure('public.biz_plan_expense_recovery(uuid,date,integer,boolean)'))) > 0 then 'PASS'
         else 'FAIL' end, ''
  union all
  select 130, 'maintenance policies package (6d), when installed: both tables have row-level security and no client writes, the arithmetic and basis helpers are internal, the policy functions are callable by signed-in users only and the calculation knows the rate-per-area method and refuses double recovery of common water', case when not (select on_ from pol) then 'INFO'
         when (select count(*) from pg_class k where k.relnamespace = 'public'::regnamespace and k.relname in ('biz_maintenance_policies', 'biz_policy_expense_basis') and k.relrowsecurity and not has_table_privilege('authenticated', k.oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', k.oid, 'SELECT')) = 2
              and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_charge_amounts(text,numeric,jsonb,text,uuid[],numeric[],text[],integer)'), 'EXECUTE') and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_policy_basis(uuid,date,integer,date,uuid)'), 'EXECUTE')
              and has_function_privilege('authenticated', to_regprocedure('public.biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)'), 'EXECUTE') and not has_function_privilege('anon', to_regprocedure('public.biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)'), 'EXECUTE')
              and position('biz_i_charge_amounts' in pg_get_functiondef(to_regprocedure('public.biz_calculate_period(uuid)'))) > 0 and position('recover it twice' in pg_get_functiondef(to_regprocedure('public.biz_calculate_period(uuid)'))) > 0 then 'PASS'
         else 'FAIL' end, ''
  union all
  select 140, 'period report package (6e), when installed: the report is callable by signed-in users only, the internal report and ledger helpers are not, both report functions are read-only (STABLE) and the report view is not readable anonymously', case when not (select on_ from rpt) then 'INFO'
         when has_function_privilege('authenticated', to_regprocedure('public.biz_period_financial_report(uuid,date)'), 'EXECUTE') and not has_function_privilege('anon', to_regprocedure('public.biz_period_financial_report(uuid,date)'), 'EXECUTE')
              and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_period_financial_report(uuid,date)'), 'EXECUTE') and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_ledger_balance(uuid,text,text,date)'), 'EXECUTE')
              and (select count(*) from pg_proc where oid in (to_regprocedure('public.biz_period_financial_report(uuid,date)'), to_regprocedure('public.biz_i_period_financial_report(uuid,date)')) and provolatile = 's') = 2
              and not has_table_privilege('anon', 'public.biz_v_period_financial_report', 'SELECT') then 'PASS'
         else 'FAIL' end, ''
  union all
  select 150, 'facilities and services package (6f), when installed: both tables have row-level security, no client writes and no anonymous access, no table references a money table, and the configuration functions are for signed-in users only', case when not (select on_ from fac) then 'INFO'
         when (select count(*) from pg_class k where k.relnamespace = 'public'::regnamespace and k.relname in ('biz_facilities', 'biz_facility_catalog') and k.relrowsecurity and not has_table_privilege('authenticated', k.oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', k.oid, 'SELECT')) = 2
              and (select count(*) from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class cf on cf.oid = k.confrelid where k.contype = 'f' and c.relname in ('biz_facilities', 'biz_facility_catalog') and cf.relname not in ('living_apartments', 'biz_facility_catalog')) = 0
              and has_function_privilege('authenticated', to_regprocedure('public.biz_add_custom_facility(uuid,text,text,text)'), 'EXECUTE') and not has_function_privilege('anon', to_regprocedure('public.biz_add_custom_facility(uuid,text,text,text)'), 'EXECUTE') then 'PASS'
         else 'FAIL' end, ''
  union all
  select 160, 'billing timing package (6g), when installed: its three tables have row-level security, no client writes and no anonymous access, the due-date and publication helpers are internal, the extension function is for signed-in users only, the publication triggers exist and the calculation records service months', case when not (select on_ from tim) then 'INFO'
         when (select count(*) from pg_class k where k.relnamespace = 'public'::regnamespace and k.relname in ('biz_billing_config', 'biz_due_date_history', 'biz_billed_service') and k.relrowsecurity and not has_table_privilege('authenticated', k.oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', k.oid, 'SELECT')) = 3
              and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_due_date(uuid,date,date)'), 'EXECUTE') and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_period_published_effects()'), 'EXECUTE')
              and has_function_privilege('authenticated', to_regprocedure('public.biz_extend_due_date(uuid,date,text)'), 'EXECUTE') and not has_function_privilege('anon', to_regprocedure('public.biz_extend_due_date(uuid,date,text)'), 'EXECUTE')
              and (select count(*) from pg_trigger where tgrelid = to_regclass('public.biz_maint_periods') and tgname in ('biz_timing_publication_dates', 'biz_timing_published_effects')) = 2
              and position('biz_i_item_service_month' in pg_get_functiondef(to_regprocedure('public.biz_calculate_period(uuid)'))) > 0 then 'PASS'
         else 'FAIL' end, ''
  union all
  select 170, 'responsibility and funding package (6h), when installed: its six tables have row-level security, no client writes and no anonymous access, the helpers are internal, the pool honours responsibility and the water-supply mode, and the protective triggers exist', case when not (select on_ from rsp) then 'INFO'
         when (select count(*) from pg_class k where k.relnamespace = 'public'::regnamespace and k.relname in ('biz_expense_responsibility', 'biz_expense_responsibility_blocks', 'biz_expense_responsibility_flats', 'biz_category_policies', 'biz_expense_treatment_overrides', 'biz_water_supply_modes') and k.relrowsecurity and not has_table_privilege('authenticated', k.oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', k.oid, 'SELECT')) = 6
              and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_responsible_flats(uuid)'), 'EXECUTE') and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_policy_basis(uuid,date,integer,date,uuid)'), 'EXECUTE')
              and position('biz_expense_responsibility' in pg_get_functiondef(to_regprocedure('public.biz_i_policy_basis(uuid,date,integer,date,uuid)'))) > 0
              and (select count(*) from pg_trigger where tgname in ('biz_water_link_pool_guard', 'biz_water_tariff_mode_guard')) = 2 then 'PASS'
         else 'FAIL' end, ''
  union all
  select 180, 'billing timing completion package (6i), when installed: its six tables have row-level security, no client writes and no anonymous access, the helpers are internal, the calculation links common water by billing month and skips already-billed service months, and the identity and billing-month triggers exist', case when not (select on_ from cmp) then 'INFO'
         when (select count(*) from pg_class k where k.relnamespace = 'public'::regnamespace and k.relname in ('biz_flat_due_extensions', 'biz_period_skipped_service', 'biz_service_gaps', 'biz_service_gap_lines', 'biz_service_gap_decisions', 'biz_service_gap_schedule') and k.relrowsecurity and not has_table_privilege('authenticated', k.oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', k.oid, 'SELECT')) = 6
              and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_service_billed(uuid,uuid,text,date,text,uuid)'), 'EXECUTE') and has_function_privilege('authenticated', to_regprocedure('public.biz_extend_flat_due_date(uuid,date,text,boolean)'), 'EXECUTE') and not has_function_privilege('anon', to_regprocedure('public.biz_create_supplementary_period(uuid,date,text,text,boolean)'), 'EXECUTE')
              and position('biz_i_service_billed' in pg_get_functiondef(to_regprocedure('public.biz_calculate_period(uuid)'))) > 0 and position('water_fixed' in pg_get_functiondef(to_regprocedure('public.biz_i_period_published_effects()'))) > 0
              and (select count(*) from pg_trigger where tgname in ('biz_supplementary_identity', 'biz_water_billing_month_guard')) = 2 then 'PASS'
         else 'FAIL' end, ''
  union all
  select 190, 'approval lifecycle package (6j), when installed: its tables have row-level security and no client writes, the gate and the rule helpers are internal, and the seven configuration functions call the gate', case when not (select on_ from lif) then 'INFO'
         when (select count(*) from pg_class k where k.relnamespace = 'public'::regnamespace and (k.relname like 'biz\_change\_%' or k.relname like 'biz\_approval\_rule%') and k.relkind = 'r' and k.relrowsecurity and not has_table_privilege('authenticated', k.oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', k.oid, 'SELECT')) = 14
              and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_gate(uuid,text)'), 'EXECUTE') and has_function_privilege('authenticated', to_regprocedure('public.biz_apply_change(uuid,boolean)'), 'EXECUTE') and not has_function_privilege('anon', to_regprocedure('public.biz_apply_change(uuid,boolean)'), 'EXECUTE')
              and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_set_billing_config', 'biz_set_water_supply_mode', 'biz_set_category_policy', 'biz_set_maintenance_policy', 'biz_water_set_tariff', 'biz_create_supplementary_period', 'biz_decide_service_gap') and position('biz_i_gate' in pg_get_functiondef(p.oid)) > 0) = 7 then 'PASS'
         else 'FAIL' end, ''
  union all
  select 200, 'reallocation ledger package (6k), when installed: the reallocation function posts the net movement between receivable and advance (it replaces a function and adds no object)', case when (select on_ from rea) or to_regprocedure('public.biz_reallocate_payment(uuid,text,jsonb,jsonb,text)') is null then 'PASS' else 'INFO' end, ''
)
select 0 as seq, 'OVERALL: cumulative verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
