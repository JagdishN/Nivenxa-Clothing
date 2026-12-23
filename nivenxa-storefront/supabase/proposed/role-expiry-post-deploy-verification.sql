-- LIVING ROLE EXPIRY AT THE APARTMENT'S LOCAL TIME (package 7m, 20261231999800, CS-02): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's
-- transaction (--post-verify): COMMIT only if every check passes. The behaviour (local midnight, missing and invalid zones, zone changes, daylight saving, same-day removal,
-- tokens and sessions crossing the end) is proved by the DB test living-role-expiry-test and the browser test synthetic-ui-role-expiry.
with fx(sig) as (select unnest(array['public.biz_claim_decision_status(uuid)', 'public.biz_decide_approval_policy(uuid,boolean,text)', 'public.biz_decide_governance_change(uuid,boolean,text)',
  'public.biz_i_do_grant_role(uuid,text,uuid)', 'public.biz_i_do_remove_role(uuid,text,date,uuid)', 'public.biz_i_do_revoke_membership(uuid,text,uuid)', 'public.biz_i_governance_version(uuid)',
  'public.biz_i_is_poster(uuid,uuid)', 'public.biz_i_posters(uuid)', 'public.biz_i_recovery_confirmer(uuid,uuid,date)', 'public.biz_i_recovery_confirmer_x(uuid,uuid,date)', 'public.biz_i_sole_decider(uuid,jsonb)',
  'public.biz_i_user_may_decide(uuid,uuid,jsonb)', 'public.biz_i_water_operator_count(uuid)', 'public.biz_request_governance_change(uuid,text,uuid,text,boolean,text)', 'public.fnd_has_role(uuid,text[])',
  'public.fnd_revoke_membership(uuid,text)'])),
inn(s) as (select unnest(array['public.fnd_i_role_timezone(uuid,date)', 'public.fnd_i_role_bound(uuid,date)', 'public.fnd_i_trg_role_period()'])),
checks(seq, name, status, detail) as (
  select 10, 'the instant columns exist; valid_period and period_source are required', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'fnd_management_roles'
    and ((column_name in ('valid_period', 'period_source') and is_nullable = 'NO') or (column_name = 'ends_timezone' and is_nullable = 'YES'))) = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'every role row that existed before keeps EXACTLY the instants enforced before (the UTC midnights of its dates)', case when not exists (select 1 from public.fnd_management_roles
    where period_source = 'utc_dates_before_7m' and valid_period is distinct from (case when isempty(valid_during) then 'empty'::tstzrange else tstzrange(lower(valid_during)::timestamp at time zone 'UTC',
      case when upper_inf(valid_during) then null else upper(valid_during)::timestamp at time zone 'UTC' end, '[)') end)) then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(id::text, ', ') from public.fnd_management_roles where period_source = 'utc_dates_before_7m' and valid_period is distinct from (case when isempty(valid_during) then 'empty'::tstzrange
      else tstzrange(lower(valid_during)::timestamp at time zone 'UTC', case when upper_inf(valid_during) then null else upper(valid_during)::timestamp at time zone 'UTC' end, '[)') end)), '')
  union all
  select 30, 'informational: every role with an end, and its end instant (compare with the pre-check''s row 80: the same rows, the same instants)', 'INFO',
    coalesce((select string_agg(id::text || ' ' || role || ' ' || valid_during::text || ' ends ' || to_char(upper(valid_period) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', '; ' order by id) from public.fnd_management_roles where not upper_inf(valid_period) and not isempty(valid_period)), 'none')
  union all
  select 40, 'the overlap rule is on valid_period; the date rule is gone; the insert trigger is in place', case when (select count(*) from pg_constraint where conrelid = 'public.fnd_management_roles'::regclass and conname = 'fnd_management_roles_membership_id_role_valid_period_excl' and contype = 'x') = 1
    and not exists (select 1 from pg_constraint where conrelid = 'public.fnd_management_roles'::regclass and conname = 'fnd_management_roles_membership_id_role_valid_during_excl')
    and exists (select 1 from pg_trigger where tgrelid = 'public.fnd_management_roles'::regclass and tgname = 'fnd_management_roles_period' and tgenabled = 'O') then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the 17 replaced role checks test the instant; none still checks a role against the UTC calendar day', case when (select count(*) from fx join pg_proc p on p.oid = to_regprocedure(fx.sig) where p.prosrc like '%valid_period @> now()%') = 17
    and (select count(*) from fx join pg_proc p on p.oid = to_regprocedure(fx.sig) where p.prosrc like '%valid_period%') = 17
    and not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~ '(^|[^a-z_])r\.valid_during @> current_date' and p.prosrc ~ 'fnd_management_roles') then 'PASS' else 'FAIL' end, ''
  union all
  select 55, 'the direct role functions take no date as "now" (their default is no longer the UTC calendar day)', case when pg_get_function_arguments('public.biz_grant_role(uuid,text,date)'::regprocedure) like '%p_from date DEFAULT NULL::date%'
    and pg_get_function_arguments('public.biz_remove_role(uuid,text,date)'::regprocedure) like '%p_end date DEFAULT NULL::date%'
    and (select prosrc from pg_proc where oid = 'public.biz_grant_role(uuid,text,date)'::regprocedure) like '%fnd_i_role_bound%' then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the three replaced views check the instant', case when (select count(*) from unnest(array['public.biz_v_apartment_setup', 'public.biz_v_members', 'public.biz_v_my_contexts']) v where pg_get_viewdef(v::regclass) like '%valid_period @> now()%') = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'internal functions are not callable by anyone; the preview is for signed-in users only; the role details view is readable by signed-in users only',
    case when not exists (select 1 from inn where has_function_privilege('authenticated', inn.s, 'EXECUTE') or has_function_privilege('anon', inn.s, 'EXECUTE'))
      and has_function_privilege('authenticated', 'public.biz_preview_role_end(uuid,text,date)', 'EXECUTE') and not has_function_privilege('anon', 'public.biz_preview_role_end(uuid,text,date)', 'EXECUTE')
      and has_table_privilege('authenticated', 'public.biz_v_member_roles', 'SELECT') and not has_table_privilege('anon', 'public.biz_v_member_roles', 'SELECT')
      and not has_table_privilege('authenticated', 'public.biz_v_member_roles', 'INSERT') then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'nothing new was written by the installation (every row is a converted existing row)', case when not exists (select 1 from public.fnd_management_roles where period_source <> 'utc_dates_before_7m') then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: role expiry post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
