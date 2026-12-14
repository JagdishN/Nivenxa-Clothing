-- LIVING RECOVERY: SCHEDULE RECONCILIATION. READ-ONLY: one SELECT; counts and identifiers only (no descriptions, names or amounts of individual expenses beyond counters).
-- Checks that every split expense's counters are coherent with each other. It does NOT prove which bill carried which instalment: no such link is stored until the relational recovery schedule exists
-- (see Expense-Recovery-Interim-Correction-Proposal.md, D6). Per-expense billed totals are proven in the test suite from the function's own results, and historically by RC01.
-- REVISION 2 (14 Dec 2026): checks 40 and 70 read the period marker living_maintenance_months.recovery_consumption, which only package 20261208100000 adds. That package is not in the
-- migration manifest, so a database built from the manifest (the port 3102 acceptance database) does not have the column and revision 1 stopped with an error before checking anything.
-- Now: where the column exists, checks 40 and 70 run exactly as before (read through query_to_xml so the script still parses without it); where it does not, they report N/A and say so.
-- Checks 10, 20, 30, 50 and 60 are unchanged and always run. No check was removed or loosened.
with e as (select id, carry_forward_months n, carry_forward_remaining r, voided_at from public.living_expenses),
mk as (select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months' and column_name = 'recovery_consumption') as present),
q as (select (xpath('/row/n/text()', query_to_xml(sql, false, true, '')))[1]::text::bigint as n, k from mk, lateral (values
  (40, case when mk.present then 'select count(*) as n from public.living_maintenance_months where recovery_consumption is null or recovery_consumption not in (''at_draft_start'', ''at_publication'')' else 'select 0 as n' end),
  (70, case when mk.present then 'select count(*) as n from public.living_maintenance_months m where m.status = ''draft'' and m.recovery_consumption = ''at_publication'' and exists (select 1 from public.living_maintenance_months n where n.apartment_id = m.apartment_id and n.month > m.month)' else 'select 0 as n' end)) v(k, sql)),
checks(seq, name, status, detail) as (
  select 10, 'no expense has a remaining count above its instalment count', case when count(*) = 0 then 'PASS' else 'FAIL' end, 'violations=' || count(*) from e where r is not null and n is not null and r > n
  union all
  select 20, 'no expense has a negative or zero remaining count stored (finished schedules are NULL)', case when count(*) = 0 then 'PASS' else 'FAIL' end, 'violations=' || count(*) from e where r is not null and r <= 0
  union all
  select 30, 'a remaining count exists only on an expense that has instalments', case when count(*) = 0 then 'PASS' else 'FAIL' end, 'violations=' || count(*) from e where r is not null and (n is null or n <= 0)
  union all
  select 40, 'every period marker is valid', case when not mk.present then 'N/A' when q.n = 0 then 'PASS' else 'FAIL' end,
         case when mk.present then 'violations=' || q.n else 'the period marker does not exist here: package 20261208100000 is not installed, so there is nothing to check' end from mk, q where q.k = 40
  union all
  select 50, 'voided expenses that still have instalments remaining (never billed by the corrected code; informational)', 'INFO', 'count=' || count(*) from e where voided_at is not null and r > 0
  union all
  select 60, 'open recovery schedules (informational)', 'INFO', 'expenses=' || count(*) || ' remaining_instalments=' || coalesce(sum(r), 0) from e where r > 0 and voided_at is null
  union all
  select 70, 'draft periods superseded by a newer period of the same apartment and marked at_publication (they can never be published; their lines never reached residents; informational)', 'INFO',
         case when mk.present then 'count=' || q.n else 'not applicable: package 20261208100000 is not installed' end from mk, q where q.k = 70
)
select case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, 'OVERALL' as check_name,
       case when exists (select 1 from checks where status = 'N/A') then 'the period-marker checks did not apply (package 20261208100000 is not installed); all other checks ran' else '' end as detail, 0 as seq
union all select status, name, detail, seq from checks order by seq;
