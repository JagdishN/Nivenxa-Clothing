-- LIVING INITIAL SETTINGS, APARTMENT LIFECYCLE AND ACTIVATION (package 7k, 20261231999500): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if every check passes.
-- The behaviour (refusals before activation, the activation itself, concurrency, isolation between apartments, the R50 date rules) is proved by the DB test living-lifecycle-activation, signed in.
with pub(s) as (select unnest(array['public.biz_activate_apartment(uuid,text,boolean)', 'public.biz_activation_preview(uuid)', 'public.fnd_apply_initial_settings(uuid,text,date,date,text)', 'public.fnd_apply_regional_template(uuid,text,date)'])),
inn(n) as (select unnest(array['biz_i_lifecycle', 'biz_i_has_earlier_records', 'biz_i_activation_status', 'biz_i_activation_guard', 'biz_i_lifecycle_records_guard', 'biz_i_legacy_lifecycle_guard', 'biz_i_opening_lifecycle_guard', 'fnd_i_local_today'])),
checks(seq, name, status, detail) as (
  select 10, 'the objects exist: 3 tables, 1 view, 11 new functions', case when to_regclass('public.biz_apartment_activations') is not null and to_regclass('public.biz_earlier_record_marks') is not null and to_regclass('public.biz_recon_definitions') is not null and to_regclass('public.biz_v_apartment_lifecycle') is not null
    and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_i_lifecycle', 'biz_i_has_earlier_records', 'biz_i_activation_status', 'biz_i_activation_guard', 'biz_i_lifecycle_records_guard', 'biz_i_legacy_lifecycle_guard', 'biz_i_opening_lifecycle_guard', 'fnd_i_local_today', 'biz_activate_apartment', 'biz_activation_preview', 'fnd_apply_initial_settings')) = 11 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the four client functions are SECURITY DEFINER with an empty search_path, callable by signed-in users, not by anonymous users or PUBLIC',
    case when (select count(*) from pub join pg_proc p on p.oid = to_regprocedure(pub.s) where p.prosecdef and p.proconfig @> array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')
                 and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) = 4 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the client functions check the caller: administrator of the apartment, signed in', case when (select count(*) from pub where pg_get_functiondef(to_regprocedure(pub.s)) like '%fnd_is_admin(p_apartment)%' and pg_get_functiondef(to_regprocedure(pub.s)) like '%auth.uid() is null%') = 4 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the eight internal functions are closed to every client and have an empty search_path', case when (select count(*) from inn join pg_proc p on p.proname = inn.n and p.pronamespace = 'public'::regnamespace where p.proconfig @> array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')
                 and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) = 8 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'every guard is in place and enabled: ledger (1), new-system money tables (28), earlier records (16 incl. bill documents and apartment money settings), opening batches (1), immutability (3)',
    case when (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and t.tgname = 'biz_activation_guard' and t.tgrelid = 'public.fnd_ledger_transactions'::regclass) = 1
      and (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and t.tgname = 'biz_lifecycle_guard') = 28
      and (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and t.tgname = 'living_lifecycle_guard') = 16
      and (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and t.tgname = 'biz_opening_lifecycle_guard') = 1
      and (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and t.tgname in ('biz_apartment_activations_immutable', 'biz_recon_definitions_immutable', 'biz_earlier_record_marks_immutable')) = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the stored reconciliation is exactly the committed R49 script', case when (select count(*) from public.biz_recon_definitions) = 1 and (select count(*) from public.biz_recon_definitions where sha256 = 'a9bda2a7989a3b921cf3e12826636f9dc4e45aaff053bd3f42790e9205d7f6d1' and encode(sha256(convert_to(body, 'UTF8')), 'hex') = sha256) = 1 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'NOTHING IS ACTIVATED BY INSTALLING: no activation record exists', case when (select count(*) from public.biz_apartment_activations) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'clients cannot read the stored script; signed-in users read activations only through the manager policy; the lifecycle view is for signed-in users only',
    case when not has_table_privilege('authenticated', 'public.biz_recon_definitions', 'SELECT') and not has_table_privilege('anon', 'public.biz_recon_definitions', 'SELECT') and not has_table_privilege('anon', 'public.biz_apartment_activations', 'SELECT')
      and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'biz_apartment_activations') = 1 and has_table_privilege('authenticated', 'public.biz_v_apartment_lifecycle', 'SELECT') and not has_table_privilege('anon', 'public.biz_v_apartment_lifecycle', 'SELECT') then 'PASS' else 'FAIL' end, ''
  union all
  select 90, 'every foundation and business table still has row-level security and no client write privilege', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 100, 'LIFECYCLE GATE: every apartment that posts ordinary transactions in the new ledger is active', case when not exists (select 1 from public.living_apartments a where exists (select 1 from public.fnd_ledger_transactions t where t.apartment_id = a.id and t.kind <> 'opening') and public.biz_i_lifecycle(a.id) <> 'active') then 'PASS' else 'FAIL' end, ''
  union all
  select 105, 'EARLIER RECORDS MARKED: exactly the apartments that have earlier financial records (any of the 14 earlier-record tables or an earlier opening cash) carry the permanent mark; clients cannot read it',
    case when not exists (select 1 from public.living_apartments a where (coalesce(a.opening_cash_balance, 0) <> 0 or exists (select 1 from public.living_maintenance_months e0 where e0.apartment_id = a.id) or exists (select 1 from public.living_flat_ledger e1 where e1.apartment_id = a.id) or exists (select 1 from public.living_payments e2 where e2.apartment_id = a.id) or exists (select 1 from public.living_expenses e3 where e3.apartment_id = a.id) or exists (select 1 from public.living_reimbursement_settlements e4 where e4.apartment_id = a.id) or exists (select 1 from public.living_advance_transfers e5 where e5.apartment_id = a.id) or exists (select 1 from public.living_water_readings e6 where e6.apartment_id = a.id) or exists (select 1 from public.living_water_bill_snapshots e7 where e7.apartment_id = a.id) or exists (select 1 from public.living_water_supply_costs e8 where e8.apartment_id = a.id) or exists (select 1 from public.living_financial_statements e9 where e9.apartment_id = a.id) or exists (select 1 from public.living_event_collections e10 where e10.apartment_id = a.id) or exists (select 1 from public.living_event_expenses e11 where e11.apartment_id = a.id) or exists (select 1 from public.living_slab_configs e12 where e12.apartment_id = a.id) or exists (select 1 from public.living_tanker_rates e13 where e13.apartment_id = a.id)) <> exists (select 1 from public.biz_earlier_record_marks k where k.apartment_id = a.id))
      and not has_table_privilege('authenticated', 'public.biz_earlier_record_marks', 'SELECT') and not has_table_privilege('anon', 'public.biz_earlier_record_marks', 'SELECT') then 'PASS' else 'FAIL' end, ''
  union all
  select 110, 'informational: apartments by lifecycle', 'INFO', (select coalesce(string_agg(s || '=' || n, ' '), 'none') from (select public.biz_i_lifecycle(id) s, count(*) n from public.living_apartments group by 1 order by 1) x)
  union all
  select 120, 'informational: size of the ledger (unchanged by this package)', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: lifecycle-activation post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
