-- LIVING RECOVERY: SCHEDULE RECONCILIATION. READ-ONLY: one SELECT; counts and identifiers only (no descriptions, names or amounts of individual expenses beyond counters).
-- Checks that every split expense's counters are coherent with each other. It does NOT prove which bill carried which instalment: no such link is stored until the relational recovery schedule exists
-- (see Expense-Recovery-Interim-Correction-Proposal.md, D6). Per-expense billed totals are proven in the test suite from the function's own results, and historically by RC01.
with e as (select id, carry_forward_months n, carry_forward_remaining r, voided_at from public.living_expenses),
checks(seq, name, status, detail) as (
  select 10, 'no expense has a remaining count above its instalment count', case when count(*) = 0 then 'PASS' else 'FAIL' end, 'violations=' || count(*) from e where r is not null and n is not null and r > n
  union all
  select 20, 'no expense has a negative or zero remaining count stored (finished schedules are NULL)', case when count(*) = 0 then 'PASS' else 'FAIL' end, 'violations=' || count(*) from e where r is not null and r <= 0
  union all
  select 30, 'a remaining count exists only on an expense that has instalments', case when count(*) = 0 then 'PASS' else 'FAIL' end, 'violations=' || count(*) from e where r is not null and (n is null or n <= 0)
  union all
  select 40, 'every period marker is valid', case when count(*) = 0 then 'PASS' else 'FAIL' end, 'violations=' || count(*) from public.living_maintenance_months where recovery_consumption not in ('at_draft_start', 'at_publication')
  union all
  select 50, 'voided expenses that still have instalments remaining (never billed by the corrected code; informational)', 'INFO', 'count=' || count(*) from e where voided_at is not null and r > 0
  union all
  select 60, 'open recovery schedules (informational)', 'INFO', 'expenses=' || count(*) || ' remaining_instalments=' || coalesce(sum(r), 0) from e where r > 0 and voided_at is null
  union all
  select 70, 'draft periods superseded by a newer period of the same apartment and marked at_publication (they can never be published; their lines never reached residents; informational)', 'INFO',
         'count=' || count(*) from public.living_maintenance_months m where m.status = 'draft' and m.recovery_consumption = 'at_publication' and exists (select 1 from public.living_maintenance_months n where n.apartment_id = m.apartment_id and n.month > m.month)
)
select case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, 'OVERALL' as check_name, '' as detail, 0 as seq
union all select status, name, detail, seq from checks order by seq;
