-- LIVING ROLE EXPIRY AT THE APARTMENT'S LOCAL TIME (package 7m, 20261231999800, CS-02): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
-- The package replaces 19 functions and 3 views: it is installed only over exactly the reviewed versions, so nothing installed since is silently overwritten.
-- Keep the output: rows 80 and 90 list every role with an end date, and the post-deployment verification must show the same rows at exactly the instants below.
with fx(sig, body_md5) as (values ('public.biz_grant_role(uuid,text,date)', '71b0257f886409492dff710b02ddd7ef'), ('public.biz_remove_role(uuid,text,date)', 'a2e1e5e8eb72c07f31a3b1ac7ce64dcb'),
  ('public.biz_claim_decision_status(uuid)', 'bf5539a1d7228df56cb9b0ccba593d86'), ('public.biz_decide_approval_policy(uuid,boolean,text)', '34afc754f32cb1865af41493c99f39ea'),
  ('public.biz_decide_governance_change(uuid,boolean,text)', 'b3bc106a500e618f76e1d9b12045bf55'), ('public.biz_i_do_grant_role(uuid,text,uuid)', 'e8b434752c12ada83f7ef6058e55aa5d'),
  ('public.biz_i_do_remove_role(uuid,text,date,uuid)', '367b24511ffc920549e62671ca730987'), ('public.biz_i_do_revoke_membership(uuid,text,uuid)', '341b4b709f5fa7057cc0be99a5b23691'),
  ('public.biz_i_governance_version(uuid)', 'f464cad932a993846f42affa7a13675b'), ('public.biz_i_is_poster(uuid,uuid)', 'a056f207de9a8bc788b2fc694a96d5f0'), ('public.biz_i_posters(uuid)', '95bf7db1e881eebc472e36924b419599'),
  ('public.biz_i_recovery_confirmer(uuid,uuid,date)', 'e3bd30290e453445f3f7dfdf1a96cf0b'), ('public.biz_i_recovery_confirmer_x(uuid,uuid,date)', 'fd70e33736caed839e8469d1a9e25c68'),
  ('public.biz_i_sole_decider(uuid,jsonb)', '9a7f338218b47bb36dc5a4ef3847e4b1'), ('public.biz_i_user_may_decide(uuid,uuid,jsonb)', 'f69225b3841eda1c44d1b492a3cd7bb8'),
  ('public.biz_i_water_operator_count(uuid)', '423ac936b1c1c891e927bd5c759214f8'), ('public.biz_request_governance_change(uuid,text,uuid,text,boolean,text)', '0cc418daa3575bad6c27a687e7cd6636'),
  ('public.fnd_has_role(uuid,text[])', 'b447224d17c9c7fea4c0b8ccfa9cb460'), ('public.fnd_revoke_membership(uuid,text)', 'cf9c13308d1934ccf98f3a1f353ce530')),
vx(v, def_md5) as (values ('public.biz_v_apartment_setup', '70e4cdf8baf5b8f7057bbe94fcd666f4'), ('public.biz_v_members', 'fb379605cb651cf89c69e36c63a8c881'), ('public.biz_v_my_contexts', 'd3c1a460854d95497d86fbf4081f1b85')),
checks(seq, name, status, detail) as (
  select 10, 'package 7l (resident expense claims) is installed', case when to_regclass('public.biz_expense_events') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'package 7m is not installed yet', case when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fnd_management_roles' and column_name = 'valid_period') then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the 19 functions this package replaces are exactly the reviewed versions', case when (select count(*) from fx join pg_proc p on p.oid = to_regprocedure(fx.sig) where md5(p.prosrc) = fx.body_md5) = 19 then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(fx.sig, ', ') from fx left join pg_proc p on p.oid = to_regprocedure(fx.sig) where p.oid is null or md5(p.prosrc) <> fx.body_md5), '')
  union all
  select 40, 'the 3 views it replaces are exactly the reviewed definitions', case when (select count(*) from vx where to_regclass(vx.v) is not null and md5(pg_get_viewdef(to_regclass(vx.v))) = vx.def_md5) = 3 then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(vx.v, ', ') from vx where to_regclass(vx.v) is null or md5(pg_get_viewdef(to_regclass(vx.v))) <> vx.def_md5), '')
  union all
  select 50, 'the role overlap rule exists under its expected name; only the two reviewed functions change roles', case when (select count(*) from pg_constraint where conrelid = 'public.fnd_management_roles'::regclass and conname = 'fnd_management_roles_membership_id_role_valid_during_excl') = 1
    and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~* 'update public\.fnd_management_roles') = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'no role row overlaps another of the same person and role (the new rule would refuse it)', case when not exists (select 1 from public.fnd_management_roles a join public.fnd_management_roles b on a.membership_id = b.membership_id and a.role = b.role and a.id < b.id and a.valid_during && b.valid_during) then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'informational: role rows (total / open-ended / with an end date / empty)', 'INFO',
    (select count(*) || ' / ' || count(*) filter (where upper_inf(valid_during)) || ' / ' || count(*) filter (where not upper_inf(valid_during) and not isempty(valid_during)) || ' / ' || count(*) filter (where isempty(valid_during)) from public.fnd_management_roles)
  union all
  select 80, 'informational: every role with an end date and the instant it ends today (UTC midnight of the date); the verification must show the same', 'INFO',
    coalesce((select string_agg(id::text || ' ' || role || ' ' || valid_during::text || ' ends ' || to_char(upper(valid_during)::timestamp, 'YYYY-MM-DD HH24:MI') || ' UTC', '; ' order by id) from public.fnd_management_roles where not upper_inf(valid_during) and not isempty(valid_during)), 'none')
  union all
  select 90, 'informational: apartments with roles but no valid time zone in force today (a FUTURE role date will be refused there until one is set)', 'INFO',
    coalesce((select string_agg(distinct r.apartment_id::text, ', ') from public.fnd_management_roles r
              where not exists (select 1 from public.fnd_apartment_settings s join pg_catalog.pg_timezone_names n on n.name = s.timezone where s.apartment_id = r.apartment_id and s.effective_from <= current_date)), 'none')
)
select 0 as seq, 'OVERALL: role expiry pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
