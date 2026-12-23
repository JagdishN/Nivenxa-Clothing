-- SUPABASE PLATFORM DEFAULT present on the NIVENXA STAGING project (ynmqvpkkygbekowbodun), captured read-only on 4 Dec 2026, and ABSENT from production
-- (the production catalogue snapshot of 3 Dec 2026 has no rls_auto_enable function and its event triggers were not captured).
-- Used ONLY to rebuild this behaviour on a LOCAL PostgreSQL so the baseline can be rehearsed where it will really run. NEVER apply to production.
-- Effect on the baseline: every CREATE TABLE in schema public automatically gets ROW LEVEL SECURITY ENABLED. Production deliberately had RLS OFF on three
-- tables (puzzles, chess_profiles, chess_ai_rate_limits), so the production-state baseline must switch RLS off explicitly (00_production_state_overrides.sql).
-- Function body is verbatim from staging (md5 of the text without carriage returns: c44fb229ea8a6b0afd04a0a33261c16c, 1055 characters).
create or replace function public.rls_auto_enable()
 returns event_trigger
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

create event trigger ensure_rls on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  execute function public.rls_auto_enable();
