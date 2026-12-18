-- CR-02 PART A (PROPOSAL, not approved for any hosted database): close the Living sequences.
-- Why: the schema's default privileges give anon and authenticated USAGE, SELECT and UPDATE on every new sequence in public, and no Living package revokes them.
-- With UPDATE, a caller holding SQL access could reset a sequence (setval) so that every later insert into its table fails on a duplicate key. All 14 Living sequences
-- belong to GENERATED ALWAYS identity columns, which PostgreSQL fills without any privilege on the sequence, so nobody needs these grants.
-- Scope: Living sequences only (names living_* and biz_* in public). Chess and every other object are untouched. The owner and service_role keep theirs.
-- Run the pre-check first and keep its output (the restore statements). Idempotent: a second run changes nothing.
do $$
declare s record; n int := 0;
begin
  for s in
    select c.oid::regclass as seq from pg_class c
    where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace and (c.relname like 'living\_%' or c.relname like 'biz\_%')
  loop
    execute format('revoke all on sequence %s from public, anon, authenticated', s.seq);
    n := n + 1;
  end loop;
  raise notice 'CR-02 part A: % Living sequences closed to public, anon and authenticated', n;
end $$;
