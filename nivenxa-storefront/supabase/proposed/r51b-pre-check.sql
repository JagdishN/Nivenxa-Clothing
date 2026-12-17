-- R51B PRE-CHECK (read-only). Row 0 is the overall verdict.
-- Generated 2026-12-17 by r51b-generate.cjs from a local restore of the staging structure with R51A installed.
-- Runner format: the migration runner wraps this file in one transaction. Do not add BEGIN/COMMIT.
with c(seq, check_name, status, detail) as (
select 1, 'R51A is installed: anon cannot execute the legacy helpers', case when not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('living_my_apartment_id','living_my_role','living_owner_flat_id') and p.pronargs = 0 and has_function_privilege('anon', p.oid, 'execute')) then 'PASS' else 'FAIL' end, ''
union all
select 2, 'R51B is not installed yet (no living_v_flat_contacts)', case when not (to_regclass('public.living_v_flat_contacts') is not null) then 'PASS' else 'FAIL' end, ''
union all
select 3, 'public.living_payments.living_payments_select is exactly the reviewed before expression, granted to authenticated only',
  case when (select pg_get_expr(p.polqual, p.polrelid) = '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))' and p.polroles = array['authenticated'::regrole]::oid[] from pg_policy p where p.polrelid = 'public.living_payments'::regclass and p.polname = 'living_payments_select') then 'PASS' else 'FAIL' end, ''
union all
select 4, 'public.living_flat_ledger.living_flat_ledger_select is exactly the reviewed before expression, granted to authenticated only',
  case when (select pg_get_expr(p.polqual, p.polrelid) = '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))' and p.polroles = array['authenticated'::regrole]::oid[] from pg_policy p where p.polrelid = 'public.living_flat_ledger'::regclass and p.polname = 'living_flat_ledger_select') then 'PASS' else 'FAIL' end, ''
union all
select 5, 'public.living_event_collections.living_event_collections_select is exactly the reviewed before expression, granted to authenticated only',
  case when (select pg_get_expr(p.polqual, p.polrelid) = '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))' and p.polroles = array['authenticated'::regrole]::oid[] from pg_policy p where p.polrelid = 'public.living_event_collections'::regclass and p.polname = 'living_event_collections_select') then 'PASS' else 'FAIL' end, ''
union all
select 6, 'public.living_expenses.living_expenses_select is exactly the reviewed before expression, granted to authenticated only',
  case when (select pg_get_expr(p.polqual, p.polrelid) = '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))' and p.polroles = array['authenticated'::regrole]::oid[] from pg_policy p where p.polrelid = 'public.living_expenses'::regclass and p.polname = 'living_expenses_select') then 'PASS' else 'FAIL' end, ''
union all
select 7, 'public.living_memberships.living_memberships_select is exactly the reviewed before expression, granted to authenticated only',
  case when (select pg_get_expr(p.polqual, p.polrelid) = '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))' and p.polroles = array['authenticated'::regrole]::oid[] from pg_policy p where p.polrelid = 'public.living_memberships'::regclass and p.polname = 'living_memberships_select') then 'PASS' else 'FAIL' end, ''
union all
select 8, 'storage.objects.living_expense_receipts_select is exactly the reviewed before expression, granted to authenticated only',
  case when (select pg_get_expr(p.polqual, p.polrelid) = '((bucket_id = ''expense-receipts''::text) AND ((storage.foldername(name))[1] = (( SELECT living_my_apartment_id() AS living_my_apartment_id))::text))' and p.polroles = array['authenticated'::regrole]::oid[] from pg_policy p where p.polrelid = 'storage.objects'::regclass and p.polname = 'living_expense_receipts_select') then 'PASS' else 'FAIL' end, ''
union all
select 9, 'living_flats privileges are the reviewed ones (table SELECT for authenticated, no column grants)', case when (select relacl::text from pg_class where oid = 'public.living_flats'::regclass) = '{postgres=arwdDxtm/postgres,authenticated=arwd/postgres,service_role=arwdDxtm/postgres}' and not exists (select 1 from pg_attribute where attrelid = 'public.living_flats'::regclass and attacl is not null) then 'PASS' else 'FAIL' end, ''
union all
select 10, 'fnd_is_manager and fnd_my_flat_ids exist and authenticated may execute them', case when (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('fnd_is_manager','fnd_my_flat_ids') and has_function_privilege('authenticated', oid, 'execute')) = 2 then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: R51B pre-check' as check_name, case when bool_and(status = 'PASS') then 'PASS' else 'FAIL' end as status,
  (count(*) filter (where status <> 'PASS'))::text || ' failing of ' || count(*)::text as detail from c
union all select * from c order by 1;
