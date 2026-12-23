-- LIVING WHOLE MONTHS, SAFE UNDO, RECEIPT NUMBERS (package 7t, 20261231999950): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Counts only, no names. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
-- The records behind the INFO counts are listed by earlier-records-exceptions-inventory.sql. None of them is changed by the package.
with checks(seq, name, status, detail) as (
  select 10, 'package 7s (bill basis and tanker rates) is installed and the database is at level 2', case when to_regclass('public.living_period_bill_basis') is not null and public.living_database_level() = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7t is not installed yet', case when to_regclass('public.living_period_extensions') is null and to_regclass('public.living_receipt_counters') is null and to_regclass('public.fnd_time_zones') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the functions it changes are the reviewed ones and the emergency switches of 7q and 7s are not on', case when (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.living_i_records_guard()')) = 'cd0b79ac79fe0967e80d00f5a0140192'
    and (select prosrc from pg_proc where oid = to_regprocedure('public.fnd_i_zone(uuid,timestamptz)')) like '%pg_timezone_names%'
    and (select count(*) from pg_trigger t where t.tgenabled = 'O' and (t.tgname, t.tgrelid) in (('living_records_rates', 'public.living_maintenance_months'::regclass), ('living_records_guard', 'public.living_tanker_rates'::regclass), ('living_tanker_rates_by_function', 'public.living_tanker_rates'::regclass))) = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'every time zone in use is one the database knows', case when not exists (select 1 from (select timezone from public.fnd_apartment_settings union select timezone from public.fnd_regional_templates) z where not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = z.timezone)) then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'periods that are not whole calendar months (they stay as they are)', 'INFO', 'published=' || (select count(*) from public.living_maintenance_months m where m.status = 'published' and (extract(day from m.month) <> 1 or m.period_end <> (m.month + interval '1 month - 1 day')::date))
    || ' open=' || (select count(*) from public.living_maintenance_months m where m.status <> 'published' and (extract(day from m.month) <> 1 or m.period_end <> (m.month + interval '1 month - 1 day')::date))
  union all
  select 60, 'negative advances (they stay; they can only be corrected upwards)', 'INFO', 'lines=' || (select count(*) from public.living_flat_ledger where advance_payment < 0)
  union all
  select 70, 'receipt numbers that are used more than once in an apartment (they stay)', 'INFO', 'numbers=' || (select count(*) from (select 1 from public.living_payments where receipt_no is not null group by apartment_id, receipt_no having count(*) > 1) d)
)
select 0 as seq, 'OVERALL: package 7t pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
