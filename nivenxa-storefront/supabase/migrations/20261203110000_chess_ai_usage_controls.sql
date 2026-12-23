-- REVISION 2 (7 Dec 2026): both SECURITY DEFINER functions now use an EMPTY search_path (set search_path = '') with every table reference schema-qualified
-- (public.chess_ai_requests); pg_catalog functions resolve implicitly. Behaviour is otherwise identical to revision 1 (SHA-256 981a3948...).
-- D1-d: per-account usage control for the signed-in-only AI routes (/api/chess/game-lessons, /api/chess/extract-scoresheet).
-- NOT APPLIED. Independent of 20261203100000_d1_security_containment.sql; apply that one first.
--
-- One atomic database call (chess_ai_begin) decides whether a request may start: it takes a per-account advisory lock, then checks
-- duplicates, in-flight requests, the per-minute, hourly and daily limits for the route, and records the request. Two parallel requests
-- from one account are therefore serialised and cannot both pass a limit. chess_ai_finish records the outcome and token usage.
-- Usage rows are kept for 90 days (older rows for the account are deleted on its next request); they hold NO prompt text, file
-- content or file name: only the route, a one-way hash of the input (duplicate detection), its byte size and token counts.
-- The existing explain-move limiter (chess_ai_rate_limit_increment) is untouched: it serves guests-and-accounts move explanations.
--
-- Same security model as the containment migration: RLS on, no client policy, no client privileges, EXECUTE for service_role only.

begin;

create table if not exists public.chess_ai_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  route text not null check (route in ('game-lessons', 'extract-scoresheet')),
  status text not null default 'running' check (status in ('running', 'ok', 'error', 'timeout')),
  input_hash text not null check (length(input_hash) = 64),
  input_bytes integer not null check (input_bytes >= 0),
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists chess_ai_requests_user_started_idx on public.chess_ai_requests (user_id, started_at desc);
create index if not exists chess_ai_requests_user_running_idx on public.chess_ai_requests (user_id) where status = 'running';

alter table public.chess_ai_requests enable row level security;
revoke all on table public.chess_ai_requests from anon, authenticated;
grant select, insert, update, delete on table public.chess_ai_requests to service_role;

create or replace function public.chess_ai_begin(
  p_user_id uuid,
  p_route text,
  p_input_hash text,
  p_input_bytes integer,
  p_minute_limit integer,
  p_hour_limit integer,
  p_day_limit integer,
  p_max_concurrent integer,
  p_lease_seconds integer,
  p_dup_seconds integer
) returns table (allowed boolean, reason text, request_id uuid, retry_after integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_running integer;
  v_count integer;
  v_oldest timestamptz;
  v_id uuid;
begin
  if p_user_id is null or p_route not in ('game-lessons', 'extract-scoresheet') or p_input_hash is null or length(p_input_hash) <> 64
     or p_minute_limit < 1 or p_hour_limit < 1 or p_day_limit < 1 or p_max_concurrent < 1 or p_lease_seconds < 1 or p_dup_seconds < 0 then
    return query select false, 'invalid'::text, null::uuid, 0;
    return;
  end if;

  -- Serialises every request of this account until the transaction ends: this is what makes the limits atomic.
  perform pg_advisory_xact_lock(hashtextextended('chess_ai:' || p_user_id::text, 0));

  update public.chess_ai_requests set status = 'timeout', finished_at = now()
    where user_id = p_user_id and status = 'running' and started_at < now() - make_interval(secs => p_lease_seconds);
  delete from public.chess_ai_requests where user_id = p_user_id and started_at < now() - interval '90 days';

  if exists (
    select 1 from public.chess_ai_requests
    where user_id = p_user_id and route = p_route and input_hash = p_input_hash
      and (status = 'running' or (status = 'ok' and started_at > now() - make_interval(secs => p_dup_seconds)))
  ) then
    return query select false, 'duplicate'::text, null::uuid, greatest(p_dup_seconds, 1);
    return;
  end if;

  select count(*) into v_running from public.chess_ai_requests where user_id = p_user_id and status = 'running';
  if v_running >= p_max_concurrent then
    return query select false, 'concurrent'::text, null::uuid, 5;
    return;
  end if;

  select count(*), min(started_at) into v_count, v_oldest from public.chess_ai_requests
    where user_id = p_user_id and route = p_route and started_at > now() - interval '1 minute';
  if v_count >= p_minute_limit then
    return query select false, 'minute_limit'::text, null::uuid, greatest(1, ceil(extract(epoch from (v_oldest + interval '1 minute' - now())))::integer);
    return;
  end if;

  select count(*), min(started_at) into v_count, v_oldest from public.chess_ai_requests
    where user_id = p_user_id and route = p_route and started_at > now() - interval '1 hour';
  if v_count >= p_hour_limit then
    return query select false, 'hourly_limit'::text, null::uuid, greatest(1, ceil(extract(epoch from (v_oldest + interval '1 hour' - now())))::integer);
    return;
  end if;

  select count(*), min(started_at) into v_count, v_oldest from public.chess_ai_requests
    where user_id = p_user_id and route = p_route and started_at > now() - interval '24 hours';
  if v_count >= p_day_limit then
    return query select false, 'daily_limit'::text, null::uuid, greatest(1, ceil(extract(epoch from (v_oldest + interval '24 hours' - now())))::integer);
    return;
  end if;

  insert into public.chess_ai_requests (user_id, route, input_hash, input_bytes)
    values (p_user_id, p_route, p_input_hash, greatest(p_input_bytes, 0))
    returning id into v_id;
  return query select true, 'ok'::text, v_id, 0;
end;
$$;

create or replace function public.chess_ai_finish(p_request_id uuid, p_status text, p_input_tokens integer, p_output_tokens integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('ok', 'error', 'timeout') then raise exception 'invalid status'; end if;
  update public.chess_ai_requests
    set status = p_status, input_tokens = p_input_tokens, output_tokens = p_output_tokens, finished_at = now()
    where id = p_request_id and status = 'running';
end;
$$;

revoke all on function public.chess_ai_begin(uuid, text, text, integer, integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.chess_ai_finish(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.chess_ai_begin(uuid, text, text, integer, integer, integer, integer, integer, integer, integer) to service_role;
grant execute on function public.chess_ai_finish(uuid, text, integer, integer) to service_role;

do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.chess_ai_requests'::regclass) then raise exception 'chess_ai_requests RLS is off'; end if;
  if has_table_privilege('anon', 'public.chess_ai_requests', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('authenticated', 'public.chess_ai_requests', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') then
    raise exception 'a client role holds a privilege on chess_ai_requests';
  end if;
  if has_function_privilege('anon', 'public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)'::regprocedure, 'EXECUTE')
     or has_function_privilege('anon', 'public.chess_ai_finish(uuid,text,integer,integer)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.chess_ai_finish(uuid,text,integer,integer)'::regprocedure, 'EXECUTE') then
    raise exception 'a client role can execute the usage functions';
  end if;
  if exists (select 1 from pg_proc where oid in ('public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)'::regprocedure, 'public.chess_ai_finish(uuid,text,integer,integer)'::regprocedure)
             and coalesce(proconfig, '{}'::text[]) <> array['search_path=""']) then
    raise exception 'a usage function does not have exactly an empty search_path';
  end if;
end $$;

commit;
