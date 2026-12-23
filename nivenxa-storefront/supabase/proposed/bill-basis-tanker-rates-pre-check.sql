-- LIVING BILL BASIS AND TANKER RATES (package 7s, 20261231999940): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Counts only, no names. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
with checks(seq, name, status, detail) as (
  select 10, 'package 7r (consent history) is installed and the database is at level 1', case when to_regclass('public.living_consents') is not null and public.living_database_level() = 1 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7s is not installed yet', case when to_regclass('public.living_period_bill_basis') is null and to_regclass('public.living_tanker_rate_states') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'past or closed published months whose split settings will be kept as they are at installation (the settings they had earlier are not recorded anywhere)', 'INFO', 'months=' || (select count(*) from public.living_maintenance_months m where m.status = 'published'
    and (exists (select 1 from public.living_financial_statements s where s.maintenance_month_id = m.id) or exists (select 1 from public.living_maintenance_months n where n.apartment_id = m.apartment_id and n.month > m.month)))
  union all
  select 40, 'tanker rate lines with a group that is completely 0: nobody can tell whether it was meant. For the owner to check; nothing is changed', 'INFO', 'private=' || (select count(*) from public.living_tanker_rates where rate_small_5000l = 0 and rate_large_10000l = 0 and rate_xlarge_25000l = 0)
    || ' government=' || (select count(*) from public.living_tanker_rates where rate_govt_small_5000l = 0 and rate_govt_large_10000l = 0)
  union all
  select 50, 'months in which tankers are counted while the rate in force for that group is 0 (water charges may be too low)', 'INFO', 'months=' || (select count(*) from public.living_water_supply_costs c
    left join lateral (select * from public.living_tanker_rates r where r.apartment_id = c.apartment_id and r.effective_from <= c.month order by r.effective_from desc limit 1) r on true
    where (c.small_tanker_count * coalesce(r.rate_small_5000l, 0) = 0 and c.small_tanker_count > 0) or (c.large_tanker_count * coalesce(r.rate_large_10000l, 0) = 0 and c.large_tanker_count > 0) or (c.xlarge_tanker_count * coalesce(r.rate_xlarge_25000l, 0) = 0 and c.xlarge_tanker_count > 0)
      or (c.govt_small_tanker_count * coalesce(r.rate_govt_small_5000l, 0) = 0 and c.govt_small_tanker_count > 0) or (c.govt_large_tanker_count * coalesce(r.rate_govt_large_10000l, 0) = 0 and c.govt_large_tanker_count > 0))
)
select 0 as seq, 'OVERALL: package 7s pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
