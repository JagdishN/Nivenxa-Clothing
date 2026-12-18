-- CR-02 PART B (PROPOSAL; needs its own approval, and the Chess workstream's, because default privileges cover the whole public schema).
-- Closes, for objects that the postgres role creates in public FROM NOW ON, the privileges no caller should start with:
--   tables:    TRUNCATE, REFERENCES, TRIGGER, MAINTAIN for anon and authenticated (TRUNCATE ignores row-level security);
--   sequences: everything for anon.
-- Existing objects are NOT changed by this statement (that is part A for Living; R47 for Chess). Other default privileges (production also grants anon ALL on tables
-- and EXECUTE on functions by default) are left as they are: removing those changes how a new Chess table or function becomes reachable, which is the Chess
-- workstream's decision (document 43 §4, option B2). The supabase_admin defaults are platform-owned and are not touched.
-- Run the pre-check first and keep its output (the restore statements). Idempotent.
alter default privileges for role postgres in schema public revoke truncate, references, trigger, maintain on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
