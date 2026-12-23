-- STAGING BASELINE ONLY. Verbatim copy of the four Living access-control helper functions from supabase/living_schema.sql (lines 570-588).
-- Why: living_schema.sql creates policies (line 228 onwards) that call these functions before the functions are defined (line 570),
-- so the file cannot be applied in one pass to an EMPTY database (production was evidently built over several runs). Running this file first
-- makes a one-pass build possible. living_schema.sql later re-creates the same functions with 'create or replace'.
set check_function_bodies = off;

create or replace function living_my_apartment_id() returns uuid
language sql stable security definer set search_path = public as $$
  select apartment_id from living_memberships where user_id = auth.uid() limit 1
$$;

create or replace function living_my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from living_memberships where user_id = auth.uid() limit 1
$$;

create or replace function living_owner_flat_id() returns uuid
language sql stable security definer set search_path = public as $$
  select flat_id from living_memberships where user_id = auth.uid() and role = 'owner' limit 1
$$;

create or replace function living_apartment_has_members(target_apartment_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from living_memberships where apartment_id = target_apartment_id)
$$;
