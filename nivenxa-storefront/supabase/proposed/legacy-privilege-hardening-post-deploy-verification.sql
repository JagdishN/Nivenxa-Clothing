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
r51a(state) as (select case
    when (select bool_and(has_function_privilege('anon', f, 'EXECUTE')) from unnest(array[to_regprocedure('public.living_my_apartment_id()'), to_regprocedure('public.living_my_role()'), to_regprocedure('public.living_owner_flat_id()')]) f)
     and exists (select 1 from pg_policy p join pg_class cl on cl.oid = p.polrelid where cl.relnamespace in ('public'::regnamespace, 'storage'::regnamespace) and 0 = any (p.polroles)
       and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') ~ 'living_(my_apartment_id|my_role|owner_flat_id)\s*\(')
      then 'before R51A'
    when not exists (select 1 from unnest(array[to_regprocedure('public.living_my_apartment_id()'), to_regprocedure('public.living_my_role()'), to_regprocedure('public.living_owner_flat_id()')]) f
                     where f is null or has_function_privilege('anon', f, 'EXECUTE') or not has_function_privilege('authenticated', f, 'EXECUTE'))
     and not exists (select 1 from pg_policy p join pg_class cl on cl.oid = p.polrelid where cl.relnamespace in ('public'::regnamespace, 'storage'::regnamespace)
       and (0 = any (p.polroles) or (select oid from pg_roles where rolname = 'anon') = any (p.polroles))
       and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') ~ 'living_(my_apartment_id|my_role|owner_flat_id)\s*\(')
     and (select string_agg(md5(replace(prosrc, chr(13), '')) || coalesce(array_to_string(proconfig, ','), ''), ',' order by proname) from pg_proc
          where pronamespace = 'public'::regnamespace and proname in ('living_my_apartment_id', 'living_my_role', 'living_owner_flat_id') and pronargs = 0)
         = '04df85beeaa9e6e4315b7438824007c3search_path="",17d4097fc1e60fada603fb5d99200101search_path="",13b5e72a6474e0328b73a5284d543473search_path=""'
      then 'R51A installed'
    else 'neither: helper privileges and policies do not match a reviewed state' end),
-- R51B lifecycle (row 40): before R51B every legacy table has table-level SELECT for signed-in users; after R51B, living_flats has column-level SELECT on exactly
-- its 8 non-contact columns (owner_name and owner_contact are readable only through living_v_flat_contacts). Any other combination is reported as neither.
r51b(state) as (select case
    when to_regclass('public.living_v_flat_contacts') is null and has_table_privilege('authenticated', 'public.living_flats', 'SELECT') then 'before R51B'
    when to_regclass('public.living_v_flat_contacts') is not null and not has_table_privilege('authenticated', 'public.living_flats', 'SELECT')
     and not has_column_privilege('authenticated', 'public.living_flats', 'owner_name', 'SELECT') and not has_column_privilege('authenticated', 'public.living_flats', 'owner_contact', 'SELECT')
     and (select count(*) from unnest(array['id','apartment_id','flat_no','sq_ft','share_override','created_at','excluded_from_billing','merged_into_flat_id']) col
          where has_column_privilege('authenticated', 'public.living_flats', col, 'SELECT')) = 8
     and has_table_privilege('authenticated', 'public.living_flats', 'INSERT') and has_table_privilege('authenticated', 'public.living_flats', 'UPDATE') and has_table_privilege('authenticated', 'public.living_flats', 'DELETE')
      then 'R51B installed'
    else 'neither: living_flats privileges do not match a reviewed state' end),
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
  -- Check 40 is LIFECYCLE-AWARE since 18 Dec 2026 (revised for R51B; the text as installed is kept in verification-history/legacy-privilege-hardening-post-deploy-verification.as-installed.sql).
  -- Before R51B: all 31 legacy tables keep table-level SELECT, INSERT, UPDATE and DELETE (unchanged assertion). After R51B: the other 30 keep all four, and living_flats keeps
  -- INSERT, UPDATE and DELETE with SELECT on exactly its 8 non-contact columns. A mixed or unknown state is a FAIL; the detail names the state found.
  select 40, 'signed-in users keep the legacy app''s privileges on every legacy table, in the installed lifecycle: all four on all 31 before R51B; after R51B all four on the other 30 and, on living_flats, write privileges with SELECT on its 8 non-contact columns only',
    case when (select r51b.state from r51b) = 'before R51B'
           and (select count(*) from tbl where rel is not null and has_table_privilege('authenticated', rel, 'SELECT') and has_table_privilege('authenticated', rel, 'INSERT')
             and has_table_privilege('authenticated', rel, 'UPDATE') and has_table_privilege('authenticated', rel, 'DELETE')) = 31 then 'PASS'
         when (select r51b.state from r51b) = 'R51B installed'
           and (select count(*) from tbl where rel is not null and t <> 'living_flats' and has_table_privilege('authenticated', rel, 'SELECT') and has_table_privilege('authenticated', rel, 'INSERT')
             and has_table_privilege('authenticated', rel, 'UPDATE') and has_table_privilege('authenticated', rel, 'DELETE')) = 30 then 'PASS'
         else 'FAIL' end, (select r51b.state from r51b)
  union all
  select 50, 'the six closed functions (every overload) are not executable by anon, and are by signed-in users',
    case when (select count(*) from fns) >= 6 and (select count(*) from fns where has_function_privilege('anon', fn, 'EXECUTE') or not has_function_privilege('authenticated', fn, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end,
    (select count(*) from fns)::text || ' overloads; open to anon: ' || coalesce((select string_agg(sig, ' ') from fns where has_function_privilege('anon', fn, 'EXECUTE')), 'none')
  union all
  -- Check 60 is LIFECYCLE-AWARE since 17 Dec 2026 (revised for R51A; the earlier text asserted the first state only, see the git history and document 32).
  -- Before R51A: the Storage policies that call the helpers are granted to PUBLIC, so anon MUST keep EXECUTE (otherwise every anonymous Storage request fails).
  -- After R51A: no policy that calls a helper is granted to PUBLIC or anon, the helpers have R51A's reviewed bodies with an empty search path, and anon MUST NOT
  -- execute them. Any other combination (for example anon refused while a PUBLIC policy still calls a helper) is a FAIL. The detail names the state found.
  select 60, 'the three policy helpers match the installed lifecycle: executable by anon before R51A (PUBLIC storage policies call them); after R51A not executable by anon, and no policy that calls them is granted to PUBLIC or anon',
    case when r51a.state in ('before R51A', 'R51A installed') then 'PASS' else 'FAIL' end, r51a.state from r51a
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
