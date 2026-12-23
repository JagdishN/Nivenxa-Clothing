-- D1.2 FORWARD RECOVERY (revision 2) -- NOT a migration. Use ONLY after the D1.2 migration (20261203110000_chess_ai_usage_controls.sql, revision 2) has been applied and
-- a privilege or setting on the usage objects has been changed or lost. It re-asserts exactly what the migration set, and ONLY if the objects are still exactly the
-- approved ones: the function bodies are required by exact hash (carriage returns ignored); it never replaces a body, never grants anon, authenticated or PUBLIC,
-- never touches a row, and aborts changing nothing if any invariant fails. Idempotent. One transaction.
-- Removal of the usage objects is NOT offered here: the migration is purely additive, and removing it would leave the two AI routes failing closed (503).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regclass('public.chess_ai_requests') is null
     or to_regprocedure('public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)') is null
     or to_regprocedure('public.chess_ai_finish(uuid,text,integer,integer)') is null then raise exception 'a D1.2 object is missing: aborting (recovery does not recreate objects)'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = 'public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)'::regprocedure) <> 'd266c6de494a64499271fe6e1e72ccc0' then raise exception 'chess_ai_begin is not exactly the approved body: aborting'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = 'public.chess_ai_finish(uuid,text,integer,integer)'::regprocedure) <> '69979b0581a6b5ef36efa46938b74fad' then raise exception 'chess_ai_finish is not exactly the approved body: aborting'; end if;
end $$;

alter function public.chess_ai_begin(uuid, text, text, integer, integer, integer, integer, integer, integer, integer) set search_path = '';
alter function public.chess_ai_finish(uuid, text, integer, integer) set search_path = '';
alter table public.chess_ai_requests enable row level security;
revoke all on table public.chess_ai_requests from public, anon, authenticated;
grant select, insert, update, delete on table public.chess_ai_requests to service_role;
revoke all on function public.chess_ai_begin(uuid, text, text, integer, integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.chess_ai_finish(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.chess_ai_begin(uuid, text, text, integer, integer, integer, integer, integer, integer, integer) to service_role;
grant execute on function public.chess_ai_finish(uuid, text, integer, integer) to service_role;

do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.chess_ai_requests'::regclass) then raise exception 'RLS is off after recovery'; end if;
  if has_table_privilege('anon', 'public.chess_ai_requests', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('authenticated', 'public.chess_ai_requests', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client role holds a privilege after recovery'; end if;
  if has_function_privilege('anon', 'public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)'::regprocedure, 'EXECUTE') or has_function_privilege('authenticated', 'public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)'::regprocedure, 'EXECUTE')
     or has_function_privilege('anon', 'public.chess_ai_finish(uuid,text,integer,integer)'::regprocedure, 'EXECUTE') or has_function_privilege('authenticated', 'public.chess_ai_finish(uuid,text,integer,integer)'::regprocedure, 'EXECUTE') then raise exception 'a client role can execute a usage function after recovery'; end if;
  if not has_function_privilege('service_role', 'public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)'::regprocedure, 'EXECUTE') then raise exception 'service_role cannot execute chess_ai_begin after recovery'; end if;
end $$;
commit;
