-- LIVING FOUNDATION: RECONCILIATION. READ-ONLY: one SELECT. Run AFTER the migration and after an administrator has run fnd_backfill_from_legacy for an apartment, and again periodically. Never changes data.
-- It answers: did the identity backfill bring across what the legacy tables hold, and is the new ledger internally consistent? A FAIL names the apartment; nothing is corrected automatically.
with
legacy as (select apartment_id, count(*) filter (where true) as members, count(*) filter (where role in ('admin', 'treasurer')) as managers, count(*) filter (where flat_id is not null) as flat_owners from public.living_memberships group by apartment_id),
newid as (
  select m.apartment_id, count(*) filter (where m.status = 'active') as members,
         (select count(*) from public.fnd_management_roles r where r.apartment_id = m.apartment_id and r.role in ('admin', 'treasurer') and upper_inf(r.valid_during)) as managers,
         (select count(*) from public.fnd_flat_relationships fr where fr.apartment_id = m.apartment_id and fr.relationship = 'owner' and upper_inf(fr.valid_during)) as flat_owners
    from public.fnd_memberships m group by m.apartment_id),
backfilled as (select distinct apartment_id from public.fnd_audit_events where action = 'legacy_backfill'),
checks(seq, name, status, detail) as (
  select 10, 'for every apartment that has been backfilled, the identity counts match the legacy counts (members, management roles, owner relationships)',
         case when exists (select 1 from backfilled b join legacy l on l.apartment_id = b.apartment_id left join newid n on n.apartment_id = b.apartment_id where n.apartment_id is null or n.members < l.members or n.managers < l.managers or n.flat_owners < l.flat_owners) then 'FAIL' else 'PASS' end,
         'backfilled_apartments=' || (select count(*) from backfilled) || ' mismatched=' || coalesce((select string_agg(b.apartment_id::text, ',') from backfilled b join legacy l on l.apartment_id = b.apartment_id left join newid n on n.apartment_id = b.apartment_id where n.apartment_id is null or n.members < l.members or n.managers < l.managers or n.flat_owners < l.flat_owners), 'none')
  union all
  select 20, 'apartments with legacy members that have NOT been backfilled yet (informational: they keep working in the legacy application)', 'INFO', (select count(*) from legacy l where l.apartment_id not in (select apartment_id from backfilled))::text
  union all
  select 30, 'every ledger transaction balances (debits = credits)', case when (select count(*) from (select txn_id from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) q) = 0 then 'PASS' else 'FAIL' end,
         'unbalanced=' || (select count(*) from (select txn_id from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) q)
  union all
  select 40, 'every ledger transaction balances within each fund', case when (select count(*) from (select txn_id, fund_id from public.fnd_ledger_entries group by txn_id, fund_id having sum(case side when 'debit' then amount else -amount end) <> 0) q) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'no ledger transaction is without entries and no entry belongs to another apartment than its transaction', case when not exists (select 1 from public.fnd_ledger_transactions t where not exists (select 1 from public.fnd_ledger_entries e where e.txn_id = t.id))
         and not exists (select 1 from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id where e.apartment_id <> t.apartment_id) then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'each reversal reverses exactly one transaction and no transaction is reversed twice', case when (select count(*) from (select reverses_txn_id from public.fnd_ledger_transactions where reverses_txn_id is not null group by 1 having count(*) > 1) q) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'no flat has more than one current financially responsible party', case when (select count(*) from (select flat_id from public.fnd_flat_responsibility where upper_inf(valid_during) group by 1 having count(*) > 1) q) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'every apartment with ledger transactions has an effective regional configuration', case when exists (select 1 from public.fnd_ledger_transactions t where public.fnd_settings_on(t.apartment_id, t.txn_date) is null or (public.fnd_settings_on(t.apartment_id, t.txn_date)).id is null) then 'FAIL' else 'PASS' end, ''
  union all
  select 90, 'locked periods contain no transaction posted after the lock', case when not exists (select 1 from public.fnd_ledger_transactions t join public.fnd_financial_periods p on p.id = t.period_id where p.status = 'locked' and t.posted_at > p.locked_at) then 'PASS' else 'FAIL' end, ''
  union all
  select 100, 'legacy tables unchanged by the foundation (informational fingerprint: row counts)', 'INFO', 'living_memberships=' || (select count(*) from public.living_memberships) || ' living_flats=' || (select count(*) from public.living_flats) || ' living_maintenance_months=' || (select count(*) from public.living_maintenance_months)
)
select 0 as seq, 'OVERALL: foundation reconciliation' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
