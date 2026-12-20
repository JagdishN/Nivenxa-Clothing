-- LIVING APARTMENT-LOCAL DATES (package 7q, 20261231999920, DT-01 and DT-02): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
-- INFO rows 40 to 60 tell the operator what the installation will mean for the data that is there; the package itself changes no record.
with checks(seq, name, status, detail) as (
  select 10, 'package 7p (payment reversal) is installed', case when to_regprocedure('public.biz_i_payment_moves(uuid)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7q is not installed yet', case when to_regprocedure('public.fnd_local_today(uuid)') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the stored reconciliation is the reviewed version', case when (select sha256 from public.biz_recon_definitions order by installed_at desc, sha256 limit 1) = 'b134ef835813e7978a0167d74e13b8777b67fcd7c805de602ae1ce9a0da1d594' then 'PASS' else 'FAIL' end, ''
  union all
  select 35, 'every time zone in use is one the database knows', case when not exists (select 1 from (select timezone from public.fnd_apartment_settings union select timezone from public.fnd_regional_templates) z where not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = z.timezone)) then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'apartments with members but no regional settings (their rules about "today" are refused, with the reason, until the settings are complete)', 'INFO', 'apartments=' || (select count(*) from (select distinct m.apartment_id from public.fnd_memberships m where not exists (select 1 from public.fnd_apartment_settings s where s.apartment_id = m.apartment_id)) x)
  union all
  select 50, 'ledger entries dated the day before the local day they were posted (a correction made between local midnight and the start of the UTC day; never rewritten)', 'INFO', 'entries=' || (select count(*) from public.fnd_ledger_transactions t join public.fnd_apartment_settings s on s.id = (public.fnd_settings_on(t.apartment_id, t.txn_date)).id where t.txn_date = (t.posted_at at time zone 'UTC')::date and t.txn_date < (t.posted_at at time zone s.timezone)::date)
  union all
  select 60, 'memberships and links to a flat that start or end within a day of now (the hour of the change moves to local midnight)', 'INFO', 'rows=' || ((select count(*) from public.fnd_memberships where lower(valid_during) between current_date - 1 and current_date + 1 or upper(valid_during) between current_date - 1 and current_date + 1) + (select count(*) from public.fnd_flat_relationships where lower(valid_during) between current_date - 1 and current_date + 1 or upper(valid_during) between current_date - 1 and current_date + 1))
)
select 0 as seq, 'OVERALL: package 7q pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
