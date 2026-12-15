-- LEGACY PRIVILEGE HARDENING (L1) FORWARD RECOVERY: puts back EXACTLY the pre-L1 privileges and policies. USE ONLY IF A LEGITIMATE LEGACY WORKFLOW BREAKS,
-- and only with the owner's approval: it re-opens what L1 closes (anonymous table privileges, TRUNCATE, cross-apartment changes to the shared lists).
-- No row is touched. One transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare t text; s text;
begin
  foreach t in array array['living_advance_transfers','living_apartments','living_bill_documents','living_event_categories','living_event_collections','living_event_expenses',
    'living_events','living_expense_categories','living_expenses','living_financial_statements','living_flat_claims','living_flat_ledger','living_flats',
    'living_inventory_categories','living_inventory_items','living_inventory_units','living_maintenance_months','living_meetings','living_memberships','living_notices',
    'living_payments','living_pending_items','living_reimbursement_settlements','living_requests','living_service_providers','living_service_types','living_slab_configs',
    'living_tanker_rates','living_water_bill_snapshots','living_water_readings','living_water_supply_costs'] loop
    execute format('grant all on table public.%I to anon, authenticated', t);
  end loop;
  for s in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('living_create_apartment','living_join_apartment',
      'living_auto_claim_by_contact','living_apartment_has_members','living_generate_join_code','living_enforce_admin_cap') loop
    execute format('grant execute on function %s to public, anon', s);
  end loop;
  foreach t in array array['living_event_categories','living_inventory_categories','living_inventory_units','living_service_types'] loop
    execute format('drop policy if exists %I on public.%I', t || '_add', t);
    execute format('drop policy if exists %I on public.%I', t || '_change', t);
    execute format('drop policy if exists %I on public.%I', t || '_remove', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('drop trigger if exists living_shared_list_guard on public.%I', t);
    execute format($p$create policy %I on public.%I for all using (living_my_role() = any (array['admin','treasurer'])) with check (living_my_role() = any (array['admin','treasurer']))$p$, t || '_write', t);
  end loop;
end $$;
drop function if exists public.living_shared_list_guard();
commit;
