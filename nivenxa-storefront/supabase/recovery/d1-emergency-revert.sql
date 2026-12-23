-- D1 EMERGENCY REVERT — NOT A ROLLBACK. DO NOT USE AS ONE. THIS RESTORES A KNOWN PUBLIC EXPOSURE.
-- It puts the three tables and the function back to the state recorded on 3 Dec 2026: row-level security off, anonymous and
-- signed-in browser sessions able to read, write, delete and truncate, and the rate-limit function executable by anyone.
--
-- Setting the session variables below is NOT an authorisation. Reopening production access requires, BEFORE this file is run:
--   (1) separate explicit written business approval, and
--   (2) a documented security assessment of the exposure being restored and of why forward recovery cannot fix the problem.
-- The script refuses to run unless the session names both references (they are only printed in the server log; nothing here
-- verifies them: the control is organisational). If it is ever run, the containment migration must be re-applied as soon as the
-- cause is fixed. Prefer supabase/recovery/d1-forward-recovery.sql.
--
--   set d1.confirm_reopen = 'I_ACCEPT_PUBLIC_EXPOSURE';
--   set d1.business_approval_ref = '<reference of the written approval>';
--   set d1.security_assessment_ref = '<reference of the documented assessment>';

do $$
begin
  if coalesce(current_setting('d1.confirm_reopen', true), '') <> 'I_ACCEPT_PUBLIC_EXPOSURE'
     or length(coalesce(current_setting('d1.business_approval_ref', true), '')) < 8
     or length(coalesce(current_setting('d1.security_assessment_ref', true), '')) < 8 then
    raise exception 'REFUSED: this script re-opens anonymous read/write access. It needs written business approval and a documented security assessment, each named by a reference of at least 8 characters in d1.business_approval_ref and d1.security_assessment_ref, plus d1.confirm_reopen. See the header of this file.';
  end if;
  raise warning 'D1 EMERGENCY REVERT proceeding. approval=% assessment=% session_user=%', current_setting('d1.business_approval_ref'), current_setting('d1.security_assessment_ref'), session_user;
end $$;

begin;
set local lock_timeout = '5s';

alter table public.chess_profiles disable row level security;
alter table public.chess_ai_rate_limits disable row level security;
alter table public.puzzles disable row level security;
drop policy if exists chess_profiles_select_own on public.chess_profiles;
drop policy if exists puzzles_public_read on public.puzzles;

grant all on table public.chess_profiles to anon, authenticated, service_role;
grant all on table public.chess_ai_rate_limits to anon, authenticated, service_role;
grant all on table public.puzzles to anon, authenticated, service_role;

alter function public.chess_ai_rate_limit_increment(uuid, int, int) reset search_path;
grant execute on function public.chess_ai_rate_limit_increment(uuid, int, int) to public, anon, authenticated, service_role;

-- Deliberately LEFT IN PLACE even by this script, IF the separately approved D1.1B release has been applied (D1.1A alone has none of these):
-- the classification protection trigger, the audit log and the correction function
-- (and its restriction to the database owner). Nothing here makes a classification changeable by a client or by the application.

commit;
