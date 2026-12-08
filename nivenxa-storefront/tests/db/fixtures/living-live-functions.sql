-- FIXTURE: definitions of six Living functions exactly as read (pg_get_functiondef) from the live database on 3 Dec 2026.
-- Definitions only: no data. Used by tests/db/living-authz-test.cjs to reproduce NXP-018 on a local in-memory database.

CREATE OR REPLACE FUNCTION public.living_my_apartment_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select apartment_id from living_memberships where user_id = auth.uid() limit 1
$function$;

CREATE OR REPLACE FUNCTION public.living_my_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select role from living_memberships where user_id = auth.uid() limit 1
$function$;

CREATE OR REPLACE FUNCTION public.living_owner_flat_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select flat_id from living_memberships where user_id = auth.uid() and role = 'owner' limit 1
$function$;

CREATE OR REPLACE FUNCTION public.living_raise_dispute(p_reading_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_flat_id uuid;
begin
  select flat_id into v_flat_id from living_water_readings where id = p_reading_id;
  if v_flat_id is null or v_flat_id <> living_owner_flat_id() then raise exception 'not authorized'; end if;

  update living_water_readings
    set dispute = jsonb_build_object('raised_by', auth.uid(), 'reason', p_reason, 'raised_at', now(), 'status', 'open', 'admin_response', null),
        updated_at = now()
    where id = p_reading_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.living_resolve_dispute(p_reading_id uuid, p_status text, p_admin_response text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if living_my_role() not in ('admin', 'treasurer') then raise exception 'not authorized'; end if;
  if p_status not in ('open', 'reviewed', 'resolved') then raise exception 'invalid status'; end if;
  if not exists (select 1 from living_water_readings where id = p_reading_id and apartment_id = living_my_apartment_id()) then
    raise exception 'not found';
  end if;

  update living_water_readings
    set dispute = dispute || jsonb_build_object('status', p_status, 'admin_response', p_admin_response),
        updated_at = now()
    where id = p_reading_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.living_set_reading_note(p_reading_id uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_flat_id uuid;
begin
  select flat_id into v_flat_id from living_water_readings where id = p_reading_id;
  if v_flat_id is null or v_flat_id <> living_owner_flat_id() then raise exception 'not authorized'; end if;

  update living_water_readings set owner_note = p_note, updated_at = now() where id = p_reading_id;
end;
$function$;

