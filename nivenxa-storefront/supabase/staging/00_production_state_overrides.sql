-- STAGING BASELINE ONLY: makes the staging database match PRODUCTION as it was on 3 Dec 2026 (BEFORE the D1 containment migration).
-- Applied after the repository SQL files. It deliberately reproduces production's drift, including the exposure D1 fixes, so that the
-- D1 migrations can be tested on a production-identical starting point. NEVER apply this to production. Structure only: no data.
-- Source of each statement: a catalogue diff between the repository SQL (rebuilt on a real PostgreSQL 17) and production
-- (supabase/staging/production-catalogue-2026-12-03.json). See supabase/staging/baseline-drift-report.md.

-- 1. The secure parts of two migrations (20261022090000, 20261022090200) were never applied in production: RLS off, no policies.
alter table public.chess_profiles disable row level security;
alter table public.chess_ai_rate_limits disable row level security;
alter table public.puzzles disable row level security; -- production has RLS OFF on puzzles; explicit because the Supabase staging platform default (ensure_rls) would otherwise switch it ON at creation
drop policy if exists chess_profiles_select_own on public.chess_profiles;
drop policy if exists chess_profiles_insert_own on public.chess_profiles;
drop policy if exists chess_profiles_update_own on public.chess_profiles;
drop policy if exists chess_ai_rate_limits_select_own on public.chess_ai_rate_limits;

-- 2. Production has RLS ON (no policy: deny all to client roles) for three tables whose repository SQL never enables it (enabled outside the repository).
alter table public.analysis_games enable row level security;
alter table public.analysis_practice_positions enable row level security;
alter table public.puzzle_attempts enable row level security;

-- 3. Function hardening that production never received.
alter function public.chess_ai_rate_limit_increment(uuid, int, int) reset search_path;
grant execute on function public.chess_ai_rate_limit_increment(uuid, int, int) to public, anon, authenticated, service_role;
alter function public.living_record_consent(text) reset search_path;
grant execute on function public.living_record_consent(text) to public, anon, authenticated, service_role;

-- 4. An older 4-argument overload of living_create_apartment still exists in production (not in the repository), verbatim from the live catalogue:
CREATE OR REPLACE FUNCTION public.living_create_apartment(p_name text, p_address text, p_admin_contact text, p_flat_split text DEFAULT 'equal'::text)
 RETURNS living_apartments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_apartment living_apartments%rowtype;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from living_memberships where user_id = auth.uid()) then
    raise exception 'this account already belongs to an apartment';
  end if;

  insert into living_apartments (name, address, admin_contact, join_code, flat_split, created_by)
  values (p_name, p_address, p_admin_contact, living_generate_join_code(), coalesce(p_flat_split, 'equal'), auth.uid())
  returning * into v_apartment;

  insert into living_memberships (user_id, apartment_id, role) values (auth.uid(), v_apartment.id, 'admin');

  return v_apartment;
end;
$function$;

-- 5. An index defined in the repository was never created in production.
drop index if exists public.living_flat_claims_pending_flat_email_idx;
