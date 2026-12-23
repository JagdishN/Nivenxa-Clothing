-- LIVING APARTMENT LIFECYCLE (package 7k): POST-CUTOVER VERIFICATION (R56). READ-ONLY: one SELECT. Run it any time AFTER an apartment has been cut over.
-- It does NOT replace lifecycle-activation-post-deploy-verification.sql. That script is the INSTALLATION check: its check 70 ("nothing is activated
-- by installing") proves the installation itself activated nothing, and it is expected to fail once an administrator has activated an apartment.
-- Its installation-time result stands as recorded (the runner commits only when every check passes). This script checks the state AFTER cutover:
-- every activation is legitimate, every apartment with earlier records is active only through such an activation, and nothing else is active.
-- Optional expectation: before the SELECT, in the same transaction,
--   select set_config('nivenxa.expected_lifecycle', '{"<apartment id>": "active", "<apartment id>": "legacy"}', true);
-- makes check 70 compare each named apartment's state with the expectation; without it check 70 is INFO.
with exp(j) as (select nullif(current_setting('nivenxa.expected_lifecycle', true), '')::jsonb),
apt as (select a.id, a.name, public.biz_i_lifecycle(a.id) as state, exists (select 1 from public.biz_earlier_record_marks m where m.apartment_id = a.id) as marked,
               public.biz_i_has_earlier_records(a.id) as earlier,
               (coalesce(a.opening_cash_balance, 0) <> 0 or exists (select 1 from public.living_maintenance_months e0 where e0.apartment_id = a.id) or exists (select 1 from public.living_flat_ledger e1 where e1.apartment_id = a.id) or exists (select 1 from public.living_payments e2 where e2.apartment_id = a.id) or exists (select 1 from public.living_expenses e3 where e3.apartment_id = a.id) or exists (select 1 from public.living_reimbursement_settlements e4 where e4.apartment_id = a.id) or exists (select 1 from public.living_advance_transfers e5 where e5.apartment_id = a.id) or exists (select 1 from public.living_water_readings e6 where e6.apartment_id = a.id) or exists (select 1 from public.living_water_bill_snapshots e7 where e7.apartment_id = a.id) or exists (select 1 from public.living_water_supply_costs e8 where e8.apartment_id = a.id) or exists (select 1 from public.living_financial_statements e9 where e9.apartment_id = a.id) or exists (select 1 from public.living_event_collections e10 where e10.apartment_id = a.id) or exists (select 1 from public.living_event_expenses e11 where e11.apartment_id = a.id) or exists (select 1 from public.living_slab_configs e12 where e12.apartment_id = a.id) or exists (select 1 from public.living_tanker_rates e13 where e13.apartment_id = a.id)) as evidence, exists (select 1 from public.biz_apartment_activations x where x.apartment_id = a.id) as activated
        from public.living_apartments a),
act as (select x.*, b.apartment_id as b_apartment, b.status as b_status, b.cutover_date as b_cutover, b.posted_at as b_posted_at,
               exists (select 1 from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                       where m.user_id = x.activated_by and m.apartment_id = x.apartment_id and m.status = 'active' and r.role = 'admin'
                         and m.valid_during @> (x.activated_at at time zone 'Asia/Kolkata')::date and r.valid_during @> (x.activated_at at time zone 'Asia/Kolkata')::date) as by_admin
        from public.biz_apartment_activations x left join public.biz_opening_batches b on b.id = x.opening_batch_id),
inst(finished_at) as (select case when to_regclass('nivenxa_ops.migration_history') is null then null else
        (xpath('/row/f/text()', query_to_xml('select max(finished_at)::text as f from nivenxa_ops.migration_history where status = ''committed'' and sha256 = ''dde46fd68f9654937d4e13b78db926d7326714af232a6c166ee52853d919357f''', false, true, '')))[1]::text end),
checks(seq, name, status, detail) as (
  select 10, 'INSTALLATION EVIDENCE: package 7k revision 4 is recorded as committed (its in-transaction installation check, including "nothing is activated by installing", passed) and every activation is later than that installation',
         case when (select finished_at from inst) is null then 'INFO' when not exists (select 1 from act where activated_at <= (select finished_at from inst)::timestamptz) then 'PASS' else 'FAIL' end,
         coalesce('installed ' || (select finished_at from inst), 'no migration history on this database: not checked')
  union all
  select 20, 'EVERY ACTIVATION IS LEGITIMATE: its opening batch belongs to the apartment, is posted, has the same cutover date and was posted before activation; the stored reconciliation passed for the apartment and for the shared integrity checks; an administrator of the apartment activated it',
         case when not exists (select 1 from act where b_apartment is distinct from apartment_id or b_status is distinct from 'posted' or b_cutover is distinct from cutover_date or b_posted_at is null or b_posted_at > activated_at
                                               or recon_sha256 is distinct from (select d.sha256 from public.biz_recon_definitions d where d.installed_at <= activated_at order by d.installed_at desc, d.sha256 limit 1) or apartment_result is distinct from 'READY' or shared_integrity is distinct from 'PASS'
                                               or evidence is null or not by_admin) then 'PASS' else 'FAIL' end,
         coalesce((select string_agg(apartment_id::text, ', ') from act where b_apartment is distinct from apartment_id or b_status is distinct from 'posted' or b_cutover is distinct from cutover_date or b_posted_at is null or b_posted_at > activated_at
                                               or recon_sha256 is distinct from (select d.sha256 from public.biz_recon_definitions d where d.installed_at <= activated_at order by d.installed_at desc, d.sha256 limit 1) or apartment_result is distinct from 'READY' or shared_integrity is distinct from 'PASS' or evidence is null or not by_admin), '')
         || ' (' || (select count(*) from act) || ' activations)'
  union all
  select 30, 'ONE ACTIVATION PER APARTMENT, and only for apartments that exist', case when (select count(*) from act) = (select count(distinct apartment_id) from act) and not exists (select 1 from act where apartment_id not in (select id from apt)) then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'NO APARTMENT WITH EARLIER RECORDS IS ACTIVE WITHOUT AN ACTIVATION: apartments that carry the mark, and apartments whose earlier-record tables (the 14 of check 105) or earlier opening cash show history even if a mark were missing, are active only through an activation record',
         case when not exists (select 1 from apt where state = 'active' and not activated and (marked or earlier or evidence)) then 'PASS' else 'FAIL' end,
         coalesce((select string_agg(name, ', ') from apt where state = 'active' and not activated and (marked or earlier or evidence)), '')
  union all
  select 50, 'LIFECYCLE GATE: every apartment that posts ordinary transactions in the new ledger is active', case when not exists (select 1 from apt where state <> 'active' and exists (select 1 from public.fnd_ledger_transactions t where t.apartment_id = apt.id and t.kind <> 'opening')) then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the guards that protect activation are in place and enabled: the activation guard on the ledger and the immutability of activation records',
         case when (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and ((t.tgname = 'biz_activation_guard' and t.tgrelid = 'public.fnd_ledger_transactions'::regclass) or (t.tgname = 'biz_apartment_activations_immutable' and t.tgrelid = 'public.biz_apartment_activations'::regclass))) = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'EXPECTED STATES: each apartment named in nivenxa.expected_lifecycle is in exactly that state',
         case when (select j from exp) is null then 'INFO'
              when not exists (select 1 from jsonb_each_text((select j from exp)) e left join apt on apt.id::text = e.key where apt.state is distinct from e.value) then 'PASS' else 'FAIL' end,
         case when (select j from exp) is null then 'no expectation given' else coalesce((select string_agg(e.key || ' expected ' || e.value || ' got ' || coalesce(apt.state, 'no such apartment'), '; ') from jsonb_each_text((select j from exp)) e left join apt on apt.id::text = e.key), '') end
  union all
  select 80, 'informational: apartments', 'INFO', (select string_agg(name || '=' || state || case when activated then ' (activated)' else '' end || case when marked then ' (earlier records marked)' else '' end, '; ' order by name) from apt)
)
select 0 as seq, 'OVERALL: lifecycle post-cutover verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
