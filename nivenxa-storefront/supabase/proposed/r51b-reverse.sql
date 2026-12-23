-- R51B REVERSE: restores the exact policies, privileges and objects recorded before R51B
-- Generated 2026-12-17 by r51b-generate.cjs from a local restore of the staging structure with R51A installed.
-- Runner format: the migration runner wraps this file in one transaction. Do not add BEGIN/COMMIT.

do $pre$
begin
  if not (to_regclass('public.living_v_flat_contacts') is not null) then raise exception 'R51B reverse: R51B is not installed'; end if;
end
$pre$;
drop view public.living_v_flat_contacts;
revoke select (id, apartment_id, flat_no, sq_ft, share_override, created_at, excluded_from_billing, merged_into_flat_id) on public.living_flats from authenticated;
grant select on public.living_flats to authenticated;
alter policy living_payments_select on public.living_payments using ((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id)));
alter policy living_flat_ledger_select on public.living_flat_ledger using ((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id)));
alter policy living_event_collections_select on public.living_event_collections using ((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id)));
alter policy living_expenses_select on public.living_expenses using ((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id)));
alter policy living_memberships_select on public.living_memberships using ((apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id)));
alter policy living_expense_receipts_select on storage.objects using (((bucket_id = 'expense-receipts'::text) AND ((storage.foldername(name))[1] = (( SELECT living_my_apartment_id() AS living_my_apartment_id))::text)));

do $post$
begin
  if (select relacl::text from pg_class where oid = 'public.living_flats'::regclass) <> '{postgres=arwdDxtm/postgres,authenticated=arwd/postgres,service_role=arwdDxtm/postgres}'
    or exists (select 1 from pg_attribute where attrelid = 'public.living_flats'::regclass and attacl is not null)
    then raise exception 'R51B reverse self-check: living_flats privileges differ from the recorded ones'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_payments'::regclass and p.polname = 'living_payments_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B reverse self-check: living_payments_select differs'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_flat_ledger'::regclass and p.polname = 'living_flat_ledger_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B reverse self-check: living_flat_ledger_select differs'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_event_collections'::regclass and p.polname = 'living_event_collections_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B reverse self-check: living_event_collections_select differs'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_expenses'::regclass and p.polname = 'living_expenses_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B reverse self-check: living_expenses_select differs'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'public.living_memberships'::regclass and p.polname = 'living_memberships_select') is distinct from '(apartment_id = ( SELECT living_my_apartment_id() AS living_my_apartment_id))'
    then raise exception 'R51B reverse self-check: living_memberships_select differs'; end if;
  if (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = 'storage.objects'::regclass and p.polname = 'living_expense_receipts_select') is distinct from '((bucket_id = ''expense-receipts''::text) AND ((storage.foldername(name))[1] = (( SELECT living_my_apartment_id() AS living_my_apartment_id))::text))'
    then raise exception 'R51B reverse self-check: living_expense_receipts_select differs'; end if;
end
$post$;
