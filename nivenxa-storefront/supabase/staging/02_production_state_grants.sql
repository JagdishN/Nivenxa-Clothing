-- STAGING BASELINE ONLY (pre-D1.1A state). NEVER apply to production.
-- Production is an OLDER Supabase project: tables created by the postgres role in schema public automatically received ALL privileges for anon, authenticated and
-- service_role. That default is the root of the pre-D1.1A exposure (RLS off + full table privileges). The production snapshot of 3 Dec 2026 shows the same grant
-- pattern on all 41 tables: anon and authenticated DELETE/INSERT/SELECT/TRUNCATE/UPDATE, service_role DELETE/INSERT/SELECT/UPDATE.
-- The NIVENXA staging project (created 2026) uses newer Supabase defaults: postgres-created tables get only TRUNCATE/REFERENCES/TRIGGER/MAINTAIN for those roles
-- (verified read-only on 4 Dec 2026). To reproduce production's PRE-D1.1A state, the grants are therefore made explicit here.
-- Scope: staging only, synthetic data only. The D1.1A migration revokes exactly these privileges on the three Chess tables (and nothing is left vulnerable
-- once the secured baseline has been re-established; see the verification scripts). The platform's automatic-RLS event trigger is NOT touched.
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
