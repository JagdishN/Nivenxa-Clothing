-- NIVENXA LIVING: FACILITIES AND SERVICES, AND EXPENSE-CATEGORY PROTECTION (package 6f, v1). PROPOSED, NOT APPLIED to any database. A separate release; depends only on the business module (20261212, expense categories). Independent of packages 6a to 6e.
-- WHAT IT IS: a section of APARTMENT CONFIGURATION that records which standard facilities and services an apartment has (a lift, a generator, a clubhouse, security, housekeeping ...) and lets the administrator add apartment-specific ones. It is a
-- descriptive register: ADDING, ENABLING OR DISABLING A FACILITY NEVER CREATES A FINANCIAL CHARGE, A BILL, AN EXPENSE, A CATEGORY OR A LEDGER ENTRY, and the tables have no reference to any money table (tested). It is also the ONLY place where an apartment can add
-- its own items: no custom field, custom module, user-defined formula or accounting rule exists anywhere. A custom facility has exactly a kind (facility or service), a name and an optional note; that is all.
-- ALSO: the existing custom EXPENSE categories are retained, and a function now lets the administrator deactivate and reactivate a custom category. SYSTEM categories cannot be changed. Deactivating never deletes or alters anything: every expense keeps its category (history is
-- preserved) and the category simply stops being offered for NEW expenses (the expense functions already refuse an inactive category). Nothing in this package is ever deleted.
-- ADDS: biz_facility_catalog (the system list, read-only), biz_facilities (an apartment's register), biz_set_facility_enabled, biz_add_custom_facility, biz_set_facility_active, biz_set_category_active, views biz_v_facilities and biz_v_expense_categories.
do $$
begin
  if to_regclass('public.biz_expense_categories') is null then raise exception 'the business module migration (20261212) must be applied first'; end if;
  if to_regclass('public.biz_facilities') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables ═══
create table public.biz_facility_catalog (
  code text primary key check (code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  name text not null check (length(name) between 2 and 80),
  kind text not null check (kind in ('facility', 'service')),
  sort_order int not null
);
insert into public.biz_facility_catalog (code, name, kind, sort_order) values
  ('LIFT', 'Lift', 'facility', 10), ('GENERATOR', 'Generator and power backup', 'facility', 20), ('CCTV', 'CCTV and surveillance', 'facility', 30), ('CLUBHOUSE', 'Clubhouse or community hall', 'facility', 40), ('GYM', 'Gymnasium', 'facility', 50),
  ('SWIMMING_POOL', 'Swimming pool', 'facility', 60), ('GARDEN', 'Garden and landscaped area', 'facility', 70), ('PLAYGROUND', 'Children''s play area', 'facility', 80), ('PARKING', 'Parking', 'facility', 90), ('EV_CHARGING', 'EV charging', 'facility', 100),
  ('INTERCOM', 'Intercom', 'facility', 110), ('STP', 'Sewage treatment plant', 'facility', 120), ('RAINWATER', 'Rainwater harvesting', 'facility', 130), ('SOLAR', 'Solar installation', 'facility', 140), ('FIRE_SAFETY', 'Fire safety systems', 'facility', 150),
  ('BOREWELL', 'Borewell and pump', 'facility', 160),
  ('SECURITY_SERVICE', 'Security guards', 'service', 210), ('HOUSEKEEPING_SERVICE', 'Housekeeping and cleaning', 'service', 220), ('WASTE_COLLECTION', 'Waste collection', 'service', 230), ('PEST_CONTROL', 'Pest control', 'service', 240),
  ('WATER_TANK_CLEANING', 'Water tank cleaning', 'service', 250), ('LIFT_AMC', 'Lift maintenance contract', 'service', 260), ('GARDEN_SERVICE', 'Garden maintenance', 'service', 270), ('ACCOUNTING_SERVICE', 'Accounting and audit', 'service', 280);
create table public.biz_facilities (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  catalog_code text references public.biz_facility_catalog (code) on delete restrict,   -- null = an apartment-specific (custom) facility or service
  name text not null check (length(name) between 2 and 80),
  kind text not null check (kind in ('facility', 'service')),
  note text check (note is null or length(note) <= 200),
  enabled boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);
create unique index biz_facilities_catalog_uk on public.biz_facilities (apartment_id, catalog_code) where catalog_code is not null;
create unique index biz_facilities_name_uk on public.biz_facilities (apartment_id, lower(name));
create function public.biz_i_facility_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'a facility is never deleted; disable it instead, so its history is preserved' using errcode = '55000'; end if;
  if new.apartment_id <> old.apartment_id or new.catalog_code is distinct from old.catalog_code or new.name <> old.name or new.kind <> old.kind or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'only whether a facility is enabled can change' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_facilities_guard before update or delete on public.biz_facilities for each row execute function public.biz_i_facility_guard();
create trigger biz_facility_catalog_immutable before update or delete on public.biz_facility_catalog for each row execute function public.biz_i_forbid_change();

-- ═══ 2. Functions (administrators; audited; nothing is deleted) ═══
-- enable or disable a STANDARD facility or service for the apartment (the first time creates its row)
create function public.biz_set_facility_enabled(p_apartment uuid, p_catalog_code text, p_enabled boolean) returns uuid language plpgsql security definer set search_path = '' as $$
declare cat public.biz_facility_catalog; v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_enabled is null then raise exception 'enabled or disabled is required' using errcode = '22023'; end if;
  select * into cat from public.biz_facility_catalog where code = p_catalog_code;
  if cat.code is null then raise exception 'unknown standard facility or service' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:facility:' || p_apartment::text, 0));
  select id into v from public.biz_facilities where apartment_id = p_apartment and catalog_code = cat.code;
  if v is null then
    insert into public.biz_facilities (apartment_id, catalog_code, name, kind, enabled, created_by, updated_by) values (p_apartment, cat.code, cat.name, cat.kind, p_enabled, auth.uid(), auth.uid()) returning id into v;
  else update public.biz_facilities set enabled = p_enabled, updated_by = auth.uid(), updated_at = now() where id = v; end if;
  perform public.fnd_audit(p_apartment, 'facility_set', 'facility', v::text, jsonb_build_object('catalog_code', cat.code, 'enabled', p_enabled));
  return v;
end $$;
-- add an apartment-specific facility or service: a kind, a name and an optional note, and nothing else
create function public.biz_add_custom_facility(p_apartment uuid, p_kind text, p_name text, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_name text := trim(coalesce(p_name, ''));
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p_kind, '') not in ('facility', 'service') then raise exception 'a custom item is a facility or a service' using errcode = '22023'; end if;
  if length(v_name) < 2 or length(v_name) > 80 or v_name !~ '^[[:alnum:]][[:alnum:] .,&()/''-]*$' then raise exception 'the name must be 2 to 80 characters: letters, digits, spaces and . , & ( ) / - only' using errcode = '22023'; end if;
  if p_note is not null and length(p_note) > 200 then raise exception 'the note is at most 200 characters' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:facility:' || p_apartment::text, 0));
  if exists (select 1 from public.biz_facility_catalog where lower(name) = lower(v_name)) then raise exception 'that is already a standard facility or service; enable it instead' using errcode = '23505'; end if;
  if (select count(*) from public.biz_facilities where apartment_id = p_apartment and catalog_code is null) >= 60 then raise exception 'at most 60 apartment-specific facilities and services' using errcode = '54000'; end if;
  begin
    insert into public.biz_facilities (apartment_id, catalog_code, name, kind, note, enabled, created_by, updated_by) values (p_apartment, null, v_name, p_kind, nullif(trim(coalesce(p_note, '')), ''), true, auth.uid(), auth.uid()) returning id into v;
  exception when unique_violation then raise exception 'a facility or service with that name already exists' using errcode = '23505'; end;
  perform public.fnd_audit(p_apartment, 'facility_added', 'facility', v::text, jsonb_build_object('kind', p_kind, 'name', v_name));
  return v;
end $$;
-- enable or disable any facility of the apartment (standard or custom) by its id
create function public.biz_set_facility_active(p_facility uuid, p_enabled boolean) returns void language plpgsql security definer set search_path = '' as $$
declare f public.biz_facilities;
begin
  select * into f from public.biz_facilities where id = p_facility for update;
  if f.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(f.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_enabled is null then raise exception 'enabled or disabled is required' using errcode = '22023'; end if;
  update public.biz_facilities set enabled = p_enabled, updated_by = auth.uid(), updated_at = now() where id = f.id;
  perform public.fnd_audit(f.apartment_id, 'facility_set', 'facility', f.id::text, jsonb_build_object('catalog_code', f.catalog_code, 'enabled', p_enabled));
end $$;
-- deactivate or reactivate an apartment's own expense category. SYSTEM categories cannot be changed. Nothing is deleted and every expense keeps its category.
create function public.biz_set_category_active(p_apartment uuid, p_code text, p_active boolean) returns void language plpgsql security definer set search_path = '' as $$
declare cat public.biz_expense_categories;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_active is null then raise exception 'active or inactive is required' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_expense_categories where apartment_id is null and code = p_code) then raise exception 'a system category cannot be changed' using errcode = '55000'; end if;
  select * into cat from public.biz_expense_categories where apartment_id = p_apartment and code = p_code for update;
  if cat.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  update public.biz_expense_categories set active = p_active where id = cat.id;
  perform public.fnd_audit(p_apartment, 'expense_category_active', 'expense_category', cat.id::text, jsonb_build_object('code', p_code, 'active', p_active));
end $$;

-- ═══ 3. Views ═══
-- the apartment's complete register: every standard item (with the apartment's setting; not yet enabled when never set) and every custom item. Members may read it; the configuration functions are for administrators.
create view public.biz_v_facilities with (security_barrier = true) as
  select a.id as apartment_id, f.id as facility_id, c.code as catalog_code, c.name, c.kind, true as standard, coalesce(f.enabled, false) as enabled, null::text as note, c.sort_order
    from public.living_apartments a cross join public.biz_facility_catalog c left join public.biz_facilities f on f.apartment_id = a.id and f.catalog_code = c.code where public.fnd_is_member(a.id)
  union all
  select f.apartment_id, f.id, null, f.name, f.kind, false, f.enabled, f.note, 1000 from public.biz_facilities f where f.catalog_code is null and public.fnd_is_member(f.apartment_id);
-- the categories an apartment can use: system categories (protected) and its own (active or not); history keeps pointing at all of them
create view public.biz_v_expense_categories with (security_barrier = true) as
  select a.id as apartment_id, c.code, c.name, c.default_treatment, c.active, c.apartment_id is null as system
    from public.living_apartments a join public.biz_expense_categories c on c.apartment_id is null or c.apartment_id = a.id where public.fnd_is_member(a.id);

-- ═══ 4. Row-level security and privileges ═══
do $$
declare f text;
begin
  alter table public.biz_facility_catalog enable row level security; alter table public.biz_facilities enable row level security;
  revoke all on table public.biz_facility_catalog from public, anon, authenticated; revoke all on table public.biz_facilities from public, anon, authenticated;
  grant select on table public.biz_facility_catalog to authenticated; grant select on table public.biz_facilities to authenticated;
  create policy biz_facility_catalog_read on public.biz_facility_catalog for select to authenticated using (true);
  create policy biz_facilities_member_read on public.biz_facilities for select to authenticated using (public.fnd_is_member(apartment_id));
  revoke all on public.biz_v_facilities from public, anon, authenticated; grant select on public.biz_v_facilities to authenticated;
  revoke all on public.biz_v_expense_categories from public, anon, authenticated; grant select on public.biz_v_expense_categories to authenticated;
  revoke all on function public.biz_i_facility_guard() from public, anon, authenticated;
  foreach f in array array['biz_set_facility_enabled(uuid,text,boolean)', 'biz_add_custom_facility(uuid,text,text,text)', 'biz_set_facility_active(uuid,boolean)', 'biz_set_category_active(uuid,text,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'public.biz_facilities'::regclass) or not (select relrowsecurity from pg_class where oid = 'public.biz_facility_catalog'::regclass) then raise exception 'RLS is not enabled on a package table'; end if;
  if has_table_privilege('authenticated', 'public.biz_facilities', 'INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', 'public.biz_facility_catalog', 'INSERT, UPDATE, DELETE') or has_table_privilege('anon', 'public.biz_facilities', 'SELECT') then raise exception 'unexpected privileges'; end if;
end $$;
