-- CR-02 PART A (PROPOSAL, not approved for any hosted database): close the Living sequences.
-- Why: the schema's default privileges give anon and authenticated USAGE, SELECT and UPDATE on every new sequence in public, and no Living package revokes them.
-- With UPDATE, a caller holding SQL access could reset a sequence (setval) so that every later insert into its table fails on a duplicate key. All 16 Living sequences
-- (14 biz_* and the two foundation sequences fnd_audit_events_id_seq and fnd_ledger_entries_id_seq) belong to GENERATED ALWAYS identity columns, which PostgreSQL
-- fills without any privilege on the sequence, so nobody needs these grants.
-- Scope: Living sequences only (names living_*, biz_* and fnd_* in public). Chess and every other object are untouched. The owner and service_role keep theirs.
-- Revision 2 (19 Dec 2026, CR-02 follow-up R-A2): the filter now includes fnd_*; revision 1 missed the two foundation sequences.
-- Already compliant (staging, measured 18 Dec: all 16 owner-only): running this changes no privilege. Do not install it there; the pre-check's summary row says so.
-- Production (default privileges read 18 Dec 2026, PG-D3 assessment section 13: new sequences rwU for anon, authenticated, service_role): none of the 16 sequences exists
-- there yet: production's migration register (same assessment) lists only NXP-018, NXP-020..023, the legacy privilege hardening and the admin-cap fix, not the
-- foundation and business packages that create them. They are created by the release packages, open, so on production this runs AFTER those packages, in
-- the same approved step; its pre-check then reports "part A needed".
-- Run the pre-check first and keep its output (the restore statements). Idempotent: a second run changes nothing.
do $$
declare s record; n int := 0;
begin
  for s in
    select c.oid::regclass as seq from pg_class c
    where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace and (c.relname like 'living\_%' or c.relname like 'biz\_%' or c.relname like 'fnd\_%')
  loop
    execute format('revoke all on sequence %s from public, anon, authenticated', s.seq);
    n := n + 1;
  end loop;
  raise notice 'CR-02 part A: % Living sequences closed to public, anon and authenticated (revoking what is not held changes nothing)', n;
end $$;
