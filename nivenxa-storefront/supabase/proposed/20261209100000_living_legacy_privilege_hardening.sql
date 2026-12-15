-- LEGACY LIVING PRIVILEGE HARDENING (package L1): PROPOSED, NOT APPLIED anywhere but local test databases. Document 19 has the review; SEC-02 the cross-apartment finding.
-- Runs AFTER the four earlier packages (D1.1A, NXP-018, chess AI controls, NXP-020..023) and BEFORE package 1 of the financial manifest.
--
-- WHAT IS WRONG TODAY (production catalogue 3 Dec 2026; staging read-only 15 Dec 2026; reproduced locally by tests/db-real/living-legacy-privileges-test.cjs):
--   (a) the 31 older living_* tables grant EVERY table privilege to anon and authenticated, TRUNCATE, REFERENCES, TRIGGER and MAINTAIN included.
--       Row-level security protects rows for SELECT/INSERT/UPDATE/DELETE, but TRUNCATE ignores row-level security, and anon needs none of it.
--   (b) seven older functions are executable by anon (and PUBLIC) although every one either refuses or returns nothing to an anonymous caller.
--   (c) SEC-02: the write rule of four SHARED lists (no apartment column) checks only the caller's role, so any apartment's admin or treasurer can
--       rename or delete entries other apartments use.
-- WHAT THIS PACKAGE DOES:
--   1. anon loses every privilege on the 31 tables. authenticated keeps SELECT, INSERT, UPDATE, DELETE (the legacy application writes to these tables
--      directly as the signed-in user; row-level security keeps deciding WHICH rows) and loses TRUNCATE, REFERENCES, TRIGGER, MAINTAIN. service_role is unchanged.
--   2. PUBLIC and anon lose EXECUTE on: living_create_apartment (both overloads), living_join_apartment, living_auto_claim_by_contact,
--      living_apartment_has_members, living_generate_join_code, living_enforce_admin_cap. authenticated and service_role keep it.
--      DELIBERATELY UNCHANGED: living_my_apartment_id, living_my_role, living_owner_flat_id stay executable by anon, because the storage policies on
--      storage.objects (role public) call them for EVERY caller, including anonymous reads of public buckets. They return nothing to an anonymous caller.
--   3. The four shared lists: adding stays as before (admin or treasurer) and must record the caller as creator; changing or deleting an entry is allowed only
--      when its creator is a member of the caller's own apartment. Reading is unchanged.
-- NOT CHANGED: any row, any table structure, any other policy, the resident's apartment-wide reads (owner decision, document 19), service_role, sequences,
--   Chess and Studio objects. No historical table or record is deleted.
-- Behaviour change visible in the legacy app: deleting a shared-list entry that another apartment created now does nothing (0 rows), instead of deleting it.
-- Transaction: one; any failure rolls everything back. Safe to re-run (the preconditions accept the already-hardened state). Locks: brief catalogue locks only.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ── 0. Preconditions ───────────────────────────────────────────────────────
do $$
declare
  t text; n int := 0; r record; v_expr text;
  legacy text[] := array['living_advance_transfers','living_apartments','living_bill_documents','living_event_categories','living_event_collections','living_event_expenses',
    'living_events','living_expense_categories','living_expenses','living_financial_statements','living_flat_claims','living_flat_ledger','living_flats',
    'living_inventory_categories','living_inventory_items','living_inventory_units','living_maintenance_months','living_meetings','living_memberships','living_notices',
    'living_payments','living_pending_items','living_reimbursement_settlements','living_requests','living_service_providers','living_service_types','living_slab_configs',
    'living_tanker_rates','living_water_bill_snapshots','living_water_readings','living_water_supply_costs'];
begin
  if current_setting('server_version_num')::int < 170000 then raise exception 'PostgreSQL 17 or later is required (MAINTAIN privilege)'; end if;
  foreach t in array legacy loop
    if to_regclass('public.' || t) is null then raise exception 'precondition: table public.% is missing', t; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'precondition: row-level security is OFF on public.%: refusing', t; end if;
    n := n + 1;
  end loop;
  if n <> 31 then raise exception 'precondition: expected 31 legacy tables, found %', n; end if;
  -- The four shared-list write policies must be exactly the known legacy rule, or already the hardened one (re-run).
  for r in select unnest(array['living_event_categories','living_inventory_categories','living_inventory_units','living_service_types']) as tbl loop
    select pg_get_expr(p.polqual, p.polrelid) into v_expr from pg_policy p where p.polrelid = ('public.' || r.tbl)::regclass and p.polname = r.tbl || '_write';
    if v_expr is null then
      if not exists (select 1 from pg_policy p where p.polrelid = ('public.' || r.tbl)::regclass and p.polname = r.tbl || '_change') then
        raise exception 'precondition: public.% has neither the legacy write policy nor the hardened one', r.tbl; end if;
    elsif v_expr <> '(living_my_role() = ANY (ARRAY[''admin''::text, ''treasurer''::text]))' then
      raise exception 'precondition: public.%_write is not the known legacy rule (found: %): refusing to replace an unknown policy', r.tbl, v_expr;
    end if;
  end loop;
  for r in select unnest(array['public.living_create_apartment(text,text,text,text)','public.living_join_apartment(text,text)','public.living_auto_claim_by_contact()',
      'public.living_apartment_has_members(uuid)','public.living_generate_join_code()','public.living_enforce_admin_cap()','public.living_my_apartment_id()',
      'public.living_my_role()','public.living_owner_flat_id()']) as sig loop
    if to_regprocedure(r.sig) is null then raise exception 'precondition: function % is missing', r.sig; end if;
  end loop;
end $$;

-- ── 1. Table privileges ────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['living_advance_transfers','living_apartments','living_bill_documents','living_event_categories','living_event_collections','living_event_expenses',
    'living_events','living_expense_categories','living_expenses','living_financial_statements','living_flat_claims','living_flat_ledger','living_flats',
    'living_inventory_categories','living_inventory_items','living_inventory_units','living_maintenance_months','living_meetings','living_memberships','living_notices',
    'living_payments','living_pending_items','living_reimbursement_settlements','living_requests','living_service_providers','living_service_types','living_slab_configs',
    'living_tanker_rates','living_water_bill_snapshots','living_water_readings','living_water_supply_costs'] loop
    execute format('revoke all on table public.%I from anon', t);
    execute format('revoke truncate, references, trigger, maintain on table public.%I from authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end $$;

-- ── 2. Function execution ──────────────────────────────────────────────────
do $$
declare s text;
begin
  -- Every overload of living_create_apartment (production has an older 4-argument one besides the repository's).
  for s in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'living_create_apartment' loop
    execute format('revoke all on function %s from public, anon', s);
    execute format('grant execute on function %s to authenticated, service_role', s);
  end loop;
end $$;
revoke all on function public.living_join_apartment(text, text), public.living_auto_claim_by_contact(), public.living_apartment_has_members(uuid),
  public.living_generate_join_code(), public.living_enforce_admin_cap() from public, anon;
grant execute on function public.living_join_apartment(text, text), public.living_auto_claim_by_contact(), public.living_apartment_has_members(uuid),
  public.living_generate_join_code(), public.living_enforce_admin_cap() to authenticated, service_role;

-- ── 3. Shared lists (SEC-02) ───────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['living_event_categories','living_inventory_categories','living_inventory_units','living_service_types'] loop
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('drop policy if exists %I on public.%I', t || '_add', t);
    execute format('drop policy if exists %I on public.%I', t || '_change', t);
    execute format('drop policy if exists %I on public.%I', t || '_remove', t);
    execute format($p$create policy %I on public.%I for insert to authenticated
      with check (public.living_my_role() = any (array['admin','treasurer']) and created_by = auth.uid())$p$, t || '_add', t);
    execute format($p$create policy %I on public.%I for update to authenticated
      using (public.living_my_role() = any (array['admin','treasurer'])
        and exists (select 1 from public.living_memberships m where m.user_id = %I.created_by and m.apartment_id = public.living_my_apartment_id()))
      with check (public.living_my_role() = any (array['admin','treasurer'])
        and exists (select 1 from public.living_memberships m where m.user_id = %I.created_by and m.apartment_id = public.living_my_apartment_id()))$p$, t || '_change', t, t, t);
    execute format($p$create policy %I on public.%I for delete to authenticated
      using (public.living_my_role() = any (array['admin','treasurer'])
        and exists (select 1 from public.living_memberships m where m.user_id = %I.created_by and m.apartment_id = public.living_my_apartment_id()))$p$, t || '_remove', t, t);
  end loop;
end $$;

-- ── 4. Assertions (any failure rolls back the whole transaction) ───────────
do $$
declare t text; s text; r record;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname = any (array['living_advance_transfers','living_apartments','living_bill_documents','living_event_categories','living_event_collections','living_event_expenses',
    'living_events','living_expense_categories','living_expenses','living_financial_statements','living_flat_claims','living_flat_ledger','living_flats',
    'living_inventory_categories','living_inventory_items','living_inventory_units','living_maintenance_months','living_meetings','living_memberships','living_notices',
    'living_payments','living_pending_items','living_reimbursement_settlements','living_requests','living_service_providers','living_service_types','living_slab_configs',
    'living_tanker_rates','living_water_bill_snapshots','living_water_readings','living_water_supply_costs']) loop
    if has_table_privilege('anon', ('public.' || t)::regclass, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') then raise exception 'anon still holds a privilege on public.%', t; end if;
    if has_table_privilege('authenticated', ('public.' || t)::regclass, 'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') then raise exception 'authenticated still holds TRUNCATE/REFERENCES/TRIGGER/MAINTAIN on public.%', t; end if;
    if not (has_table_privilege('authenticated', ('public.' || t)::regclass, 'SELECT') and has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT')
      and has_table_privilege('authenticated', ('public.' || t)::regclass, 'UPDATE') and has_table_privilege('authenticated', ('public.' || t)::regclass, 'DELETE')) then
      raise exception 'authenticated lost a row privilege on public.%: the legacy application would break', t; end if;
    if exists (select 1 from information_schema.column_privileges where table_schema = 'public' and table_name = t and grantee = 'anon') then raise exception 'anon still holds a column privilege on public.%', t; end if;
  end loop;
  for s in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('living_create_apartment','living_join_apartment',
      'living_auto_claim_by_contact','living_apartment_has_members','living_generate_join_code','living_enforce_admin_cap') loop
    if has_function_privilege('anon', s::regprocedure, 'EXECUTE') then raise exception 'anon can still execute %', s; end if;
    if not has_function_privilege('authenticated', s::regprocedure, 'EXECUTE') then raise exception 'authenticated lost EXECUTE on %', s; end if;
  end loop;
  for s in select unnest(array['public.living_my_apartment_id()','public.living_my_role()','public.living_owner_flat_id()']) loop
    if not has_function_privilege('anon', s::regprocedure, 'EXECUTE') then raise exception '% must stay executable by anon (storage policies call it for every caller)', s; end if;
  end loop;
  for t in select unnest(array['living_event_categories','living_inventory_categories','living_inventory_units','living_service_types']) loop
    if exists (select 1 from pg_policy where polrelid = ('public.' || t)::regclass and polname = t || '_write') then raise exception 'the legacy write policy still exists on public.%', t; end if;
    if (select count(*) from pg_policy where polrelid = ('public.' || t)::regclass and polname in (t || '_add', t || '_change', t || '_remove')) <> 3 then raise exception 'public.% does not have exactly the three hardened policies', t; end if;
    if not exists (select 1 from pg_policy where polrelid = ('public.' || t)::regclass and polname = t || '_select') then raise exception 'public.% lost its read policy', t; end if;
  end loop;
end $$;

commit;
