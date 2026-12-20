-- LIVING CONSENT HISTORY (package 7r, 20261231999930): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Counts only, no names. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
with checks(seq, name, status, detail) as (
  select 10, 'package 7q (apartment-local dates) is installed', case when to_regprocedure('public.fnd_local_today(uuid)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7r is not installed yet', case when to_regclass('public.living_consents') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the consent function is a reviewed version', case when (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = to_regprocedure('public.living_record_consent(text)')) in ('00268bbe10fd065e079a45a2d4e1ffb6', '2fab3016b0be4fd676d61b7d9225abb7') then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'consents that will be copied', 'INFO', 'consents=' || (select count(*) from public.living_memberships where consent_at is not null) || ' current_version=' || (select count(*) from public.living_memberships where consent_at is not null and consent_policy_version = '2026-10-22-terms')
  union all
  select 50, 'consents whose version is empty or not in the archive (copied as they are; nothing is filled in)', 'INFO', 'consents=' || (select count(*) from public.living_memberships where consent_at is not null and consent_policy_version is distinct from '2026-10-22-terms')
  union all
  select 60, 'memberships with a version but no date (not a consent: not copied)', 'INFO', 'memberships=' || (select count(*) from public.living_memberships where consent_at is null and consent_policy_version is not null)
)
select 0 as seq, 'OVERALL: package 7r pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
