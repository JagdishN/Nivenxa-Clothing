-- R51B: residents see only their own flat's detailed legacy records; owner names and contacts only through living_v_flat_contacts
-- Generated 2026-12-17 by r51b-generate.cjs from a local restore of the staging structure with R51A installed.
-- Runner format: the migration runner wraps this file in one transaction. Do not add BEGIN/COMMIT.

do $pre$
begin
  if (to_regclass('public.living_v_flat_contacts') is not null) then raise exception 'R51B: already applied (living_v_flat_contacts exists)'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('living_my_apartment_id','living_my_role','living_owner_flat_id') and p.pronargs = 0 and has_function_privilege('anon', p.oid, 'execute'))
    then raise exception 'R51B: R51A must be installed first'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_payments'::regclass and p.polname = 'living_payments_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B: public.living_payments.living_payments_select is not the reviewed expression'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_flat_ledger'::regclass and p.polname = 'living_flat_ledger_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B: public.living_flat_ledger.living_flat_ledger_select is not the reviewed expression'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_event_collections'::regclass and p.polname = 'living_event_collections_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B: public.living_event_collections.living_event_collections_select is not the reviewed expression'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_expenses'::regclass and p.polname = 'living_expenses_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B: public.living_expenses.living_expenses_select is not the reviewed expression'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_memberships'::regclass and p.polname = 'living_memberships_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B: public.living_memberships.living_memberships_select is not the reviewed expression'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'storage.objects'::regclass and p.polname = 'living_expense_receipts_select') is distinct from '((bucket_id = ''expense-receipts''::text) AND ((storage.foldername(name))[1] = (( SELECT living_my_apartment_id() AS living_my_apartment_id))::text))'
    then raise exception 'R51B: storage.objects.living_expense_receipts_select is not the reviewed expression'; end if;
  if (select relacl::text from pg_class where oid = 'public.living_flats'::regclass) <> '{postgres=arwdDxtm/postgres,authenticated=arwd/postgres,service_role=arwdDxtm/postgres}'
    or exists (select 1 from pg_attribute where attrelid = 'public.living_flats'::regclass and attacl is not null)
    then raise exception 'R51B: living_flats privileges are not the reviewed ones'; end if;
end
$pre$;

-- 1-3, 5: narrow the reading policies (each keeps its old expression and gains a condition)
alter policy living_payments_select on public.living_payments using ((((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))) AND (((( SELECT public.living_my_role() AS living_my_role) = ANY (ARRAY['admin'::text, 'treasurer'::text])) OR ( SELECT public.fnd_is_manager(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_is_manager)) OR ((flat_id = ( SELECT public.living_owner_flat_id() AS living_owner_flat_id)) OR (flat_id IN ( SELECT public.fnd_my_flat_ids(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_my_flat_ids))))));
alter policy living_flat_ledger_select on public.living_flat_ledger using ((((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))) AND (((( SELECT public.living_my_role() AS living_my_role) = ANY (ARRAY['admin'::text, 'treasurer'::text])) OR ( SELECT public.fnd_is_manager(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_is_manager)) OR ((flat_id = ( SELECT public.living_owner_flat_id() AS living_owner_flat_id)) OR (flat_id IN ( SELECT public.fnd_my_flat_ids(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_my_flat_ids))))));
alter policy living_event_collections_select on public.living_event_collections using ((((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))) AND (((( SELECT public.living_my_role() AS living_my_role) = ANY (ARRAY['admin'::text, 'treasurer'::text])) OR ( SELECT public.fnd_is_manager(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_is_manager)) OR ((flat_id = ( SELECT public.living_owner_flat_id() AS living_owner_flat_id)) OR (flat_id IN ( SELECT public.fnd_my_flat_ids(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_my_flat_ids))))));
alter policy living_expenses_select on public.living_expenses using ((((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))) AND ((paid_by <> 'resident'::text) OR ((( SELECT public.living_my_role() AS living_my_role) = ANY (ARRAY['admin'::text, 'treasurer'::text])) OR ( SELECT public.fnd_is_manager(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_is_manager)) OR ((resident_flat_id = ( SELECT public.living_owner_flat_id() AS living_owner_flat_id)) OR (resident_flat_id IN ( SELECT public.fnd_my_flat_ids(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_my_flat_ids))))));
alter policy living_memberships_select on public.living_memberships using ((((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))) AND ((user_id = ( SELECT auth.uid() AS uid)) OR ((( SELECT public.living_my_role() AS living_my_role) = ANY (ARRAY['admin'::text, 'treasurer'::text])) OR ( SELECT public.fnd_is_manager(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_is_manager)))));
alter policy living_expense_receipts_select on storage.objects using (((((bucket_id = 'expense-receipts'::text) AND ((storage.foldername(name))[1] = (( SELECT living_my_apartment_id() AS living_my_apartment_id))::text))) AND (((( SELECT public.living_my_role() AS living_my_role) = ANY (ARRAY['admin'::text, 'treasurer'::text])) OR ( SELECT public.fnd_is_manager(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_is_manager)) OR (EXISTS ( SELECT 1 FROM public.living_expenses e WHERE (e.receipt_path = objects.name))))));

-- 4: owner names and contacts leave the table's readable columns
revoke select on public.living_flats from authenticated;
grant select (id, apartment_id, flat_no, sq_ft, share_override, created_at, excluded_from_billing, merged_into_flat_id) on public.living_flats to authenticated;
create view public.living_v_flat_contacts with (security_barrier = true) as
  select f.apartment_id, f.id as flat_id, f.flat_no, f.owner_name, f.owner_contact
  from public.living_flats f
  where f.apartment_id = ( SELECT public.living_my_apartment_id() AS living_my_apartment_id)
    and (((( SELECT public.living_my_role() AS living_my_role) = ANY (ARRAY['admin'::text, 'treasurer'::text])) OR ( SELECT public.fnd_is_manager(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_is_manager)) or ((f.id = ( SELECT public.living_owner_flat_id() AS living_owner_flat_id)) OR (f.id IN ( SELECT public.fnd_my_flat_ids(( SELECT public.living_my_apartment_id() AS living_my_apartment_id)) AS fnd_my_flat_ids))));
revoke all on public.living_v_flat_contacts from public, anon;
grant select on public.living_v_flat_contacts to authenticated, service_role;
comment on view public.living_v_flat_contacts is 'R51B: owner name and contact per flat, for the apartment''s managers and the flat''s own owner. living_flats.owner_name/owner_contact are not readable by signed-in users.';

do $post$
begin
  if has_column_privilege('authenticated', 'public.living_flats', 'owner_name', 'select') or has_column_privilege('authenticated', 'public.living_flats', 'owner_contact', 'select')
    then raise exception 'R51B self-check: contact columns still readable'; end if;
  if not has_column_privilege('authenticated', 'public.living_flats', 'flat_no', 'select') then raise exception 'R51B self-check: flat_no not readable'; end if;
  if has_table_privilege('anon', 'public.living_v_flat_contacts', 'select') then raise exception 'R51B self-check: anon can read the contacts view'; end if;
end
$post$;
