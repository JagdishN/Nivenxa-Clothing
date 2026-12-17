-- R51A REVERSE (recovery): restores the exact BEFORE state recorded in r51a-inventory.json for r51a-legacy-least-privilege.sql (d25d24975c33).
-- Order: helper privileges first (so the PUBLIC policies can again be evaluated by anonymous requests), then the policies.

do $$ begin if has_function_privilege('anon', 'public.living_my_role()', 'execute') then raise exception 'R51A reverse: R51A is not installed'; end if; end $$;

create or replace function public.living_my_apartment_id() returns uuid language sql stable security definer set search_path = 'public' as $$
  select apartment_id from living_memberships where user_id = auth.uid() limit 1
$$;
revoke all on function public.living_my_apartment_id() from public, postgres, anon, authenticated, service_role;
grant execute on function public.living_my_apartment_id() to public;
grant execute on function public.living_my_apartment_id() to postgres;
grant execute on function public.living_my_apartment_id() to anon;
grant execute on function public.living_my_apartment_id() to authenticated;
grant execute on function public.living_my_apartment_id() to service_role;
create or replace function public.living_my_role() returns text language sql stable security definer set search_path = 'public' as $$
  select role from living_memberships where user_id = auth.uid() limit 1
$$;
revoke all on function public.living_my_role() from public, postgres, anon, authenticated, service_role;
grant execute on function public.living_my_role() to public;
grant execute on function public.living_my_role() to postgres;
grant execute on function public.living_my_role() to anon;
grant execute on function public.living_my_role() to authenticated;
grant execute on function public.living_my_role() to service_role;
create or replace function public.living_owner_flat_id() returns uuid language sql stable security definer set search_path = 'public' as $$
  select flat_id from living_memberships where user_id = auth.uid() and role = 'owner' limit 1
$$;
revoke all on function public.living_owner_flat_id() from public, postgres, anon, authenticated, service_role;
grant execute on function public.living_owner_flat_id() to public;
grant execute on function public.living_owner_flat_id() to postgres;
grant execute on function public.living_owner_flat_id() to anon;
grant execute on function public.living_owner_flat_id() to authenticated;
grant execute on function public.living_owner_flat_id() to service_role;

alter policy "living_advance_transfers_select" on public.living_advance_transfers to public;
alter policy "living_advance_transfers_write" on public.living_advance_transfers to public;
alter policy "living_apartments_select" on public.living_apartments to public;
alter policy "living_apartments_update" on public.living_apartments to public;
alter policy "living_bill_documents_select" on public.living_bill_documents to public;
alter policy "living_bill_documents_write" on public.living_bill_documents to public;
alter policy "living_event_categories_select" on public.living_event_categories to public;
alter policy "living_event_collections_select" on public.living_event_collections to public;
alter policy "living_event_collections_write" on public.living_event_collections to public;
alter policy "living_event_expenses_select" on public.living_event_expenses to public;
alter policy "living_event_expenses_write" on public.living_event_expenses to public;
alter policy "living_events_select" on public.living_events to public;
alter policy "living_events_write" on public.living_events to public;
alter policy "living_expense_categories_select" on public.living_expense_categories to public;
alter policy "living_expense_categories_write" on public.living_expense_categories to public;
alter policy "living_expenses_select" on public.living_expenses to public;
alter policy "living_expenses_write" on public.living_expenses to public;
alter policy "living_financial_statements_select" on public.living_financial_statements to public;
alter policy "living_financial_statements_write" on public.living_financial_statements to public;
alter policy "living_flat_claims_select" on public.living_flat_claims to public;
alter policy "living_flat_ledger_select" on public.living_flat_ledger to public;
alter policy "living_flat_ledger_write" on public.living_flat_ledger to public;
alter policy "living_flats_select" on public.living_flats to public;
alter policy "living_flats_write" on public.living_flats to public;
alter policy "living_inventory_categories_select" on public.living_inventory_categories to public;
alter policy "living_inventory_items_select" on public.living_inventory_items to public;
alter policy "living_inventory_items_write" on public.living_inventory_items to public;
alter policy "living_inventory_units_select" on public.living_inventory_units to public;
alter policy "living_maintenance_months_select" on public.living_maintenance_months to public;
alter policy "living_maintenance_months_write" on public.living_maintenance_months to public;
alter policy "living_meetings_select" on public.living_meetings to public;
alter policy "living_meetings_write" on public.living_meetings to public;
alter policy "living_memberships_delete" on public.living_memberships to public;
alter policy "living_memberships_insert_by_admin" on public.living_memberships to public;
alter policy "living_memberships_select" on public.living_memberships to public;
alter policy "living_memberships_update" on public.living_memberships to public;
alter policy "living_notices_select" on public.living_notices to public;
alter policy "living_notices_write" on public.living_notices to public;
alter policy "living_payments_select" on public.living_payments to public;
alter policy "living_payments_write" on public.living_payments to public;
alter policy "living_pending_items_select" on public.living_pending_items to public;
alter policy "living_pending_items_write" on public.living_pending_items to public;
alter policy "living_requests_insert" on public.living_requests to public;
alter policy "living_requests_select" on public.living_requests to public;
alter policy "living_requests_update" on public.living_requests to public;
alter policy "living_service_providers_select" on public.living_service_providers to public;
alter policy "living_service_providers_write" on public.living_service_providers to public;
alter policy "living_service_types_select" on public.living_service_types to public;
alter policy "living_slab_configs_select" on public.living_slab_configs to public;
alter policy "living_slab_configs_write" on public.living_slab_configs to public;
alter policy "living_tanker_rates_select" on public.living_tanker_rates to public;
alter policy "living_tanker_rates_write" on public.living_tanker_rates to public;
alter policy "living_water_bill_snapshots_select" on public.living_water_bill_snapshots to public;
alter policy "living_water_bill_snapshots_write" on public.living_water_bill_snapshots to public;
alter policy "living_water_readings_admin_write" on public.living_water_readings to public;
alter policy "living_water_readings_select" on public.living_water_readings to public;
alter policy "living_water_supply_costs_select" on public.living_water_supply_costs to public;
alter policy "living_water_supply_costs_write" on public.living_water_supply_costs to public;
alter policy "living_documents_delete" on storage.objects to public using (((bucket_id = 'living-documents'::text) AND ((storage.foldername(name))[1] = (living_my_apartment_id())::text) AND (living_my_role() = ANY (ARRAY['admin'::text, 'treasurer'::text]))));
alter policy "living_documents_insert" on storage.objects to public with check (((bucket_id = 'living-documents'::text) AND ((storage.foldername(name))[1] = (living_my_apartment_id())::text) AND (living_my_role() = ANY (ARRAY['admin'::text, 'treasurer'::text]))));
alter policy "living_documents_select" on storage.objects to public using (((bucket_id = 'living-documents'::text) AND ((storage.foldername(name))[1] = (living_my_apartment_id())::text)));
alter policy "living_expense_receipts_select" on storage.objects to public using (((bucket_id = 'expense-receipts'::text) AND ((storage.foldername(name))[1] = (living_my_apartment_id())::text)));
alter policy "living_expense_receipts_write" on storage.objects to public using (((bucket_id = 'expense-receipts'::text) AND ((storage.foldername(name))[1] = (living_my_apartment_id())::text) AND (living_my_role() = ANY (ARRAY['admin'::text, 'treasurer'::text])))) with check (((bucket_id = 'expense-receipts'::text) AND ((storage.foldername(name))[1] = (living_my_apartment_id())::text) AND (living_my_role() = ANY (ARRAY['admin'::text, 'treasurer'::text]))));

do $$ declare v text; begin
  v := (select md5(coalesce(string_agg(n.nspname || '|' || cl.relname || '|' || p.polname || '|' || p.polcmd::text || '|' || array_to_string(array(select case when r = 0 then 'public' else pg_get_userbyid(r) end from unnest(p.polroles) r order by 1), ','), E'\n' order by n.nspname || '|' || cl.relname || '|' || p.polname || '|' || p.polcmd::text || '|' || array_to_string(array(select case when r = 0 then 'public' else pg_get_userbyid(r) end from unnest(p.polroles) r order by 1), ',') collate "C"), ''))
      from pg_policy p join pg_class cl on cl.oid = p.polrelid join pg_namespace n on n.oid = cl.relnamespace
      where n.nspname in ('public', 'storage') and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') ~ 'living_(my_apartment_id|my_role|owner_flat_id)\s*\(');
  if v <> '61c0f313d027d7cdd009018fac966f15' then raise exception 'R51A reverse: the policy structure was not restored (%)', v; end if;
  if not has_function_privilege('anon', 'public.living_my_role()', 'execute') then raise exception 'R51A reverse: helper privileges not restored'; end if;
end $$;
