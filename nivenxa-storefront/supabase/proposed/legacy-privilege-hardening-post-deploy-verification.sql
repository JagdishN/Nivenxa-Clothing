-- LEGACY PRIVILEGE HARDENING (L1) POST-DEPLOYMENT VERIFICATION: READ-ONLY (one SELECT; catalogue reads only; reads no row of any table; changes nothing).
-- Use as the pre-check (expected FAIL before L1: the legacy grants are still open) and the post-check (expected PASS after L1).
-- FIRST row = overall verdict. A missing table, function or policy is a FAIL, never a silent pass.
with legacy(t) as (select unnest(array['living_advance_transfers','living_apartments','living_bill_documents','living_event_categories','living_event_collections','living_event_expenses',
    'living_events','living_expense_categories','living_expenses','living_financial_statements','living_flat_claims','living_flat_ledger','living_flats',
    'living_inventory_categories','living_inventory_items','living_inventory_units','living_maintenance_months','living_meetings','living_memberships','living_notices',
    'living_payments','living_pending_items','living_reimbursement_settlements','living_requests','living_service_providers','living_service_types','living_slab_configs',
    'living_tanker_rates','living_water_bill_snapshots','living_water_readings','living_water_supply_costs'])),
tbl as (select t, to_regclass('public.' || t) as rel from legacy),
fns as (select p.oid as fn, p.oid::regprocedure::text as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('living_create_apartment','living_join_apartment',
    'living_auto_claim_by_contact','living_apartment_has_members','living_generate_join_code','living_enforce_admin_cap')),
shared(t) as (select unnest(array['living_event_categories','living_inventory_categories','living_inventory_units','living_service_types'])),
checks(seq, name, status, detail) as (
  select 10, 'all 31 legacy tables exist with row-level security on',
    case when (select count(*) from tbl join pg_class c on c.oid = tbl.rel where c.relrowsecurity) = 31 then 'PASS' else 'FAIL' end,
    (select count(*) from tbl where rel is not null)::text || ' present'
  union all
  select 20, 'anon holds no privilege on any legacy table',
    case when (select count(*) from tbl where rel is not null and has_table_privilege('anon', rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')) = 0 then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(t, ' ') from tbl where rel is not null and has_table_privilege('anon', rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')), 'none')
  union all
  select 30, 'signed-in users hold no TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on any legacy table',
    case when (select count(*) from tbl where rel is not null and has_table_privilege('authenticated', rel, 'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')) = 0 then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(t, ' ') from tbl where rel is not null and has_table_privilege('authenticated', rel, 'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')), 'none')
  union all
  select 40, 'signed-in users keep SELECT, INSERT, UPDATE and DELETE on every legacy table (the legacy app needs them)',
    case when (select count(*) from tbl where rel is not null and has_table_privilege('authenticated', rel, 'SELECT') and has_table_privilege('authenticated', rel, 'INSERT')
      and has_table_privilege('authenticated', rel, 'UPDATE') and has_table_privilege('authenticated', rel, 'DELETE')) = 31 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the six closed functions (every overload) are not executable by anon, and are by signed-in users',
    case when (select count(*) from fns) >= 6 and (select count(*) from fns where has_function_privilege('anon', fn, 'EXECUTE') or not has_function_privilege('authenticated', fn, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end,
    (select count(*) from fns)::text || ' overloads; open to anon: ' || coalesce((select string_agg(sig, ' ') from fns where has_function_privilege('anon', fn, 'EXECUTE')), 'none')
  union all
  select 60, 'the three policy helpers stay executable by anon (storage policies call them for every caller)',
    case when has_function_privilege('anon', to_regprocedure('public.living_my_apartment_id()'), 'EXECUTE') and has_function_privilege('anon', to_regprocedure('public.living_my_role()'), 'EXECUTE')
      and has_function_privilege('anon', to_regprocedure('public.living_owner_flat_id()'), 'EXECUTE') then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'the four shared lists have the hardened add/change/remove policies, keep their read policy, and have no legacy write policy',
    case when (select count(*) from shared s where (select count(*) from pg_policy p where p.polrelid = to_regclass('public.' || s.t) and p.polname in (s.t || '_add', s.t || '_change', s.t || '_remove')) = 3
      and not exists (select 1 from pg_policy p where p.polrelid = to_regclass('public.' || s.t) and p.polname = s.t || '_write')
      and exists (select 1 from pg_policy p where p.polrelid = to_regclass('public.' || s.t) and p.polname = s.t || '_select')) = 4 then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'the four shared lists have the enabled guard trigger that REFUSES a change or removal of another apartment''s entry (an error, not a silent 0 rows), and the guard is not directly executable by client roles',
    case when (select count(*) from shared s where exists (select 1 from pg_trigger g where g.tgrelid = to_regclass('public.' || s.t) and g.tgname = 'living_shared_list_guard' and g.tgenabled = 'O' and not g.tgisinternal)) = 4
      and to_regprocedure('public.living_shared_list_guard()') is not null
      and not has_function_privilege('anon', to_regprocedure('public.living_shared_list_guard()'), 'EXECUTE')
      and not has_function_privilege('authenticated', to_regprocedure('public.living_shared_list_guard()'), 'EXECUTE') then 'PASS' else 'FAIL' end,
    (select count(*) from shared s where exists (select 1 from pg_trigger g where g.tgrelid = to_regclass('public.' || s.t) and g.tgname = 'living_shared_list_guard'))::text || ' of 4 lists guarded'
)
select 0 as seq, 'OVERALL' as name, case when bool_and(status = 'PASS') then 'PASS' else 'FAIL' end as status, count(*) filter (where status = 'FAIL') || ' failing' as detail from checks
union all select * from checks order by seq;
