-- LIVING AUTHORISATION SEMANTICS PROBE (R56). READ-ONLY: one DO block that only reads, then one SELECT. Run it inside a READ ONLY transaction
-- and roll back. The connecting role must be able to SET ROLE to authenticated and anon (postgres can, locally and on Supabase).
-- Valid before and after the R46 rewrite: it checks behaviour, not policy text.
--
-- For EVERY user who has a foundation membership, plus a random outsider with no membership and a signed-in session that names no user, it
-- signs in as that actor (role authenticated, request.jwt.claims.sub) and compares what the database lets the actor see with a ground truth
-- that this script states independently from the membership tables:
--   manager apartments  = active membership, membership valid today, management role valid today, role admin/treasurer/secretary/auditor
--   posting apartments  = the same with role admin/treasurer;  admin apartments = role admin;  member apartments = active membership valid today
--   own flats           = flat relationship valid today on an active membership valid today
-- So revoked or suspended memberships, expired or future roles and ended flat relationships must give nothing.
-- Checks: fnd_is_manager agrees with the truth for every apartment; the five R46 set helpers (when installed) return exactly the truth; the
-- spending report view (7i) shows an actor only rows of apartments they manage, all of them, and nothing to anyone else; the activation
-- records (7k) are readable only by managers of the apartment; anonymous visitors are refused the view, the activation records and the helpers.
-- Positive checks need rows: where the view has no underlying rows the row checks still run but are reported as vacuous in the detail.
do $probe$
declare
  apt uuid[] := array(select id from public.living_apartments order by id);
  has_r46 boolean := (select count(*) = 5 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('fnd_managed_apartment_ids', 'fnd_posting_apartment_ids', 'fnd_admin_apartment_ids', 'fnd_member_apartment_ids', 'fnd_my_flats'));
  has_view boolean := to_regclass('public.biz_v_report_spending') is not null;
  has_act boolean := to_regclass('public.biz_apartment_activations') is not null;
  a uuid; u record;
  t_mgr uuid[]; t_post uuid[]; t_adm uuid[]; t_mem uuid[]; t_flat text[];
  h_mgr uuid[]; h_post uuid[]; h_adm uuid[]; h_mem uuid[]; h_flat text[]; m_mgr uuid[];
  v_apts uuid[]; v_n bigint; exp_n bigint; act_apts uuid[];
  actors int := 0; managers int := 0; nonmanagers int := 0; inactive int := 0;
  bad_is_manager int := 0; bad_helpers int := 0; bad_view_leak int := 0; bad_view_missing int := 0; bad_act_leak int := 0;
  view_rows_total bigint := 0; mgr_view_rows bigint := 0; anon_refused int := 0; anon_allowed text := '';
  ex text; probe_n int;
begin
  for u in select x.uid, x.kind from (select distinct m.user_id as uid, 'member' as kind from public.fnd_memberships m
                                      union all select gen_random_uuid(), 'outsider' union all select null::uuid, 'no-user') x loop
    -- ground truth, as the connecting owner, before switching role
    t_mgr := array(select distinct m.apartment_id from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                   where m.user_id = u.uid and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date and r.role in ('admin', 'treasurer', 'secretary', 'auditor') order by 1);
    t_post := array(select distinct m.apartment_id from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                   where m.user_id = u.uid and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date and r.role in ('admin', 'treasurer') order by 1);
    t_adm := array(select distinct m.apartment_id from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                   where m.user_id = u.uid and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date and r.role = 'admin' order by 1);
    t_mem := array(select distinct m.apartment_id from public.fnd_memberships m where m.user_id = u.uid and m.status = 'active' and m.valid_during @> current_date order by 1);
    t_flat := array(select distinct r.apartment_id || '/' || r.flat_id from public.fnd_flat_relationships r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                   where m.user_id = u.uid and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date order by 1);
    actors := actors + 1;
    if cardinality(t_mgr) > 0 then managers := managers + 1; else nonmanagers := nonmanagers + 1; end if;
    if u.kind = 'member' and cardinality(t_mem) = 0 then inactive := inactive + 1; end if;

    perform set_config('request.jwt.claims', case when u.uid is null then '{"role":"authenticated"}' else json_build_object('sub', u.uid, 'role', 'authenticated')::text end, true);
    perform set_config('request.jwt.claim.sub', coalesce(u.uid::text, ''), true);  -- older auth.uid() reads this one
    execute 'set local role authenticated';
    begin
      m_mgr := array(select x from unnest(apt) x where public.fnd_is_manager(x) order by 1);
      if has_r46 then
        execute 'select array(select distinct x from public.fnd_managed_apartment_ids() x order by 1)' into h_mgr;
        execute 'select array(select distinct x from public.fnd_posting_apartment_ids() x order by 1)' into h_post;
        execute 'select array(select distinct x from public.fnd_admin_apartment_ids() x order by 1)' into h_adm;
        execute 'select array(select distinct x from public.fnd_member_apartment_ids() x order by 1)' into h_mem;
        execute 'select array(select distinct f.apartment_id || ''/'' || f.flat_id from public.fnd_my_flats() f order by 1)' into h_flat;
      end if;
      if has_view then
        execute 'select array(select distinct apartment_id from public.biz_v_report_spending order by 1), (select count(*) from public.biz_v_report_spending)' into v_apts, v_n;
      end if;
      if has_act then
        execute 'select array(select distinct apartment_id from public.biz_apartment_activations order by 1)' into act_apts;
      end if;
    exception when others then
      execute 'reset role';
      raise exception 'probe failed for a % actor: %', u.kind, sqlerrm;
    end;
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);

    if m_mgr is distinct from t_mgr then bad_is_manager := bad_is_manager + 1; end if;
    if has_r46 and (h_mgr is distinct from t_mgr or h_post is distinct from t_post or h_adm is distinct from t_adm or h_mem is distinct from t_mem or h_flat is distinct from t_flat) then bad_helpers := bad_helpers + 1; end if;
    if has_view then
      view_rows_total := view_rows_total + v_n;
      if not (v_apts <@ t_mgr) then bad_view_leak := bad_view_leak + 1; end if;
      -- positive: a manager sees every report row of every apartment they manage (owner-side count of the same grouping, without the filter)
      exp_n := (select count(*) from (select distinct e.apartment_id, date_trunc('month', t.txn_date::timestamptz), a2.code = 'FIXED_ASSET', x.category_code, fu.code
                 from public.fnd_ledger_entries e join public.fnd_ledger_accounts a2 on a2.id = e.account_id join public.fnd_ledger_transactions t on t.id = e.txn_id
                 left join public.fnd_ledger_transactions r on r.id = t.reverses_txn_id
                 left join public.biz_expenses x on x.id = case when coalesce(t.source_type, r.source_type) = 'expense' then coalesce(t.source_id, r.source_id) end
                 left join public.fnd_funds fu on fu.id = e.fund_id
                 where (a2.type = 'expense' or a2.code = 'FIXED_ASSET') and e.apartment_id = any (t_mgr)) g);
      if v_n <> exp_n then bad_view_missing := bad_view_missing + 1; end if;
      if cardinality(t_mgr) > 0 then mgr_view_rows := mgr_view_rows + v_n; end if;
    end if;
    if has_act and not (act_apts <@ t_mgr) then bad_act_leak := bad_act_leak + 1; end if;
  end loop;

  -- anonymous visitors: every probe must be refused (insufficient_privilege)
  probe_n := 0;
  for ex in select s from unnest(array[
      case when has_view then 'select count(*) from public.biz_v_report_spending' end,
      case when has_act then 'select count(*) from public.biz_apartment_activations' end,
      'select public.fnd_is_manager(null::uuid)',
      case when has_r46 then 'select count(*) from public.fnd_managed_apartment_ids()' end,
      case when has_r46 then 'select count(*) from public.fnd_posting_apartment_ids()' end,
      case when has_r46 then 'select count(*) from public.fnd_admin_apartment_ids()' end,
      case when has_r46 then 'select count(*) from public.fnd_member_apartment_ids()' end,
      case when has_r46 then 'select count(*) from public.fnd_my_flats()' end]) s where s is not null loop
    probe_n := probe_n + 1;
    execute 'set local role anon';
    begin
      execute ex;
      anon_allowed := anon_allowed || ex || '; ';
    exception when insufficient_privilege then anon_refused := anon_refused + 1;
    end;
    execute 'reset role';
  end loop;

  perform set_config('nivenxa.authz_probe', json_build_object(
    'r46', has_r46, 'view', has_view, 'act', has_act, 'apartments', cardinality(apt), 'actors', actors, 'managers', managers, 'nonmanagers', nonmanagers, 'inactive_members', inactive,
    'bad_is_manager', bad_is_manager, 'bad_helpers', bad_helpers, 'bad_view_leak', bad_view_leak, 'bad_view_missing', bad_view_missing, 'bad_act_leak', bad_act_leak,
    'view_rows_total', view_rows_total, 'mgr_view_rows', mgr_view_rows, 'anon_probes', probe_n, 'anon_refused', anon_refused, 'anon_allowed', anon_allowed)::text, true);
end
$probe$;

with p as (select current_setting('nivenxa.authz_probe')::jsonb j),
checks(seq, name, status, detail) as (
  select 10, 'actors probed: every user with a membership, a random outsider and a signed-in session that names no user', case when (j->>'actors')::int >= 3 then 'PASS' else 'FAIL' end,
         (j->>'actors') || ' actors over ' || (j->>'apartments') || ' apartments: ' || (j->>'managers') || ' managers, ' || (j->>'nonmanagers') || ' non-managers, of whom ' || (j->>'inactive_members') || ' have only revoked, suspended, expired or future memberships' from p
  union all
  select 20, 'MANAGER CHECK: fnd_is_manager is true exactly for the apartments where the actor holds a current management role on an active, current membership (revoked, suspended, expired and future refused)',
         case when (j->>'bad_is_manager')::int = 0 then 'PASS' else 'FAIL' end, (j->>'bad_is_manager') || ' actors differ' from p
  union all
  select 30, 'R46 SET HELPERS: when installed, managed, posting, administrator, member apartments and own flats are exactly the stated truth for every actor (role restrictions and revoked memberships included)',
         case when not (j->>'r46')::boolean then 'PASS' when (j->>'bad_helpers')::int = 0 then 'PASS' else 'FAIL' end, case when (j->>'r46')::boolean then (j->>'bad_helpers') || ' actors differ' else 'not installed: nothing to compare' end from p
  union all
  select 40, 'APARTMENT ISOLATION: the spending report shows an actor no row of an apartment they do not manage (cross-apartment, non-manager, revoked, outsider, no user)',
         case when not (j->>'view')::boolean then 'PASS' when (j->>'bad_view_leak')::int = 0 then 'PASS' else 'FAIL' end,
         (j->>'bad_view_leak') || ' actors saw rows they should not; rows seen in total ' || (j->>'view_rows_total') || case when (j->>'view_rows_total')::bigint = 0 then ' (VACUOUS on this database: no report rows exist)' else '' end from p
  union all
  select 50, 'POSITIVE: every manager sees every report row of every apartment they manage, no fewer', case when not (j->>'view')::boolean then 'PASS' when (j->>'bad_view_missing')::int = 0 then 'PASS' else 'FAIL' end,
         (j->>'bad_view_missing') || ' actors saw a different number of rows than the truth; manager rows ' || (j->>'mgr_view_rows') || case when (j->>'mgr_view_rows')::bigint = 0 then ' (VACUOUS on this database: no report rows exist)' else '' end from p
  union all
  select 60, 'ACTIVATION RECORDS: readable only by managers of the apartment', case when not (j->>'act')::boolean then 'PASS' when (j->>'bad_act_leak')::int = 0 then 'PASS' else 'FAIL' end, (j->>'bad_act_leak') || ' actors saw records they should not' from p
  union all
  select 70, 'ANONYMOUS VISITORS ARE REFUSED: the report view, the activation records, the manager check and the R46 helpers', case when (j->>'anon_refused')::int = (j->>'anon_probes')::int then 'PASS' else 'FAIL' end,
         (j->>'anon_refused') || ' of ' || (j->>'anon_probes') || ' refused' || case when j->>'anon_allowed' <> '' then '; ALLOWED: ' || (j->>'anon_allowed') else '' end from p
)
select 0 as seq, 'OVERALL: authorisation semantics probe' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
