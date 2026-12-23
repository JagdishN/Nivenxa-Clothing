-- LIVING INITIAL SETTINGS, APARTMENT LIFECYCLE AND ACTIVATION (package 7k, 20261231999500): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261231999500_living_initial_settings_and_activation.sql (runner --pre-verify, expecting OVERALL PASS).
-- Check 90 is the lifecycle gate: after installation, only an ACTIVE apartment can post anything but opening balances. An apartment that already posts ordinary transactions in the new ledger must come out ACTIVE
-- (regional settings and no earlier records, no opening balances in preparation and no freeze), or installing would stop its work: such an apartment is a FAIL to be resolved first, never silently blocked.
with gl(t) as (select unnest(array['biz_maint_periods', 'biz_maint_bills', 'biz_maint_bill_items', 'biz_maint_adjustments', 'biz_maint_publications', 'biz_resident_payments', 'biz_payment_allocations', 'biz_allocation_events', 'biz_adjustment_allocations', 'biz_bill_adjustments', 'biz_expenses', 'biz_expense_payments', 'biz_recovery_schedules', 'biz_recovery_instalments', 'biz_money_entries', 'biz_receipts', 'biz_deposits', 'biz_advance_transfers', 'biz_late_charges', 'biz_late_charge_adjustments', 'biz_late_charge_allocations', 'biz_late_charge_batches', 'biz_budget_outcomes', 'biz_water_period_snapshots', 'biz_meter_fault_charges', 'biz_financial_requests', 'biz_payment_requests', 'biz_payment_remainders'])),
ll(t) as (select unnest(array['living_maintenance_months', 'living_flat_ledger', 'living_payments', 'living_expenses', 'living_reimbursement_settlements', 'living_advance_transfers', 'living_water_readings', 'living_water_bill_snapshots', 'living_water_supply_costs', 'living_financial_statements', 'living_event_collections', 'living_event_expenses', 'living_slab_configs', 'living_tanker_rates', 'living_bill_documents'])),
st as (
  select a.id,
         coalesce(a.opening_cash_balance, 0) <> 0 or exists (select 1 from public.living_maintenance_months e0 where e0.apartment_id = a.id) or exists (select 1 from public.living_flat_ledger e1 where e1.apartment_id = a.id) or exists (select 1 from public.living_payments e2 where e2.apartment_id = a.id) or exists (select 1 from public.living_expenses e3 where e3.apartment_id = a.id) or exists (select 1 from public.living_reimbursement_settlements e4 where e4.apartment_id = a.id) or exists (select 1 from public.living_advance_transfers e5 where e5.apartment_id = a.id) or exists (select 1 from public.living_water_readings e6 where e6.apartment_id = a.id) or exists (select 1 from public.living_water_bill_snapshots e7 where e7.apartment_id = a.id) or exists (select 1 from public.living_water_supply_costs e8 where e8.apartment_id = a.id) or exists (select 1 from public.living_financial_statements e9 where e9.apartment_id = a.id) or exists (select 1 from public.living_event_collections e10 where e10.apartment_id = a.id) or exists (select 1 from public.living_event_expenses e11 where e11.apartment_id = a.id) or exists (select 1 from public.living_slab_configs e12 where e12.apartment_id = a.id) or exists (select 1 from public.living_tanker_rates e13 where e13.apartment_id = a.id) as earlier,   -- revision 3: every earlier-record table, as the package marks them
         exists (select 1 from public.fnd_apartment_settings s where s.apartment_id = a.id) as settings,
         exists (select 1 from public.biz_opening_batches b where b.apartment_id = a.id and b.status = 'posted') as posted,
         exists (select 1 from public.biz_opening_batches b where b.apartment_id = a.id and b.status <> 'cancelled') or exists (select 1 from public.biz_legacy_freeze f where f.apartment_id = a.id and f.lifted_at is null) as migrating,
         exists (select 1 from public.fnd_ledger_transactions t where t.apartment_id = a.id and t.kind <> 'opening') as operating
    from public.living_apartments a),
checks(seq, name, status, detail) as (
  select 10, 'the package before it (7j) is installed', case when to_regprocedure('public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the cutover package (6u) is installed: opening batches, the freeze and its guard', case when to_regclass('public.biz_opening_batches') is not null and to_regclass('public.biz_legacy_freeze') is not null and to_regprocedure('public.biz_i_guard_legacy_freeze()') is not null and to_regprocedure('public.biz_i_forbid_change()') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'this package is not installed yet (first run only)', case when to_regclass('public.biz_apartment_activations') is null and to_regclass('public.biz_earlier_record_marks') is null and to_regclass('public.biz_recon_definitions') is null and to_regclass('public.biz_v_apartment_lifecycle') is null and to_regprocedure('public.fnd_apply_initial_settings(uuid,text,date,date,text)') is null
    and not exists (select 1 from pg_trigger where not tgisinternal and tgname in ('biz_activation_guard', 'biz_lifecycle_guard', 'living_lifecycle_guard', 'living_lifecycle_mark', 'biz_opening_lifecycle_guard')) then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'every table the lifecycle guards will cover exists with an apartment_id column (28 new-system money tables, 15 earlier-record tables)',
    case when (select count(*) from gl join pg_attribute a on a.attrelid = to_regclass('public.' || gl.t) and a.attname = 'apartment_id' and not a.attisdropped) = 28 and (select count(*) from ll join pg_attribute a on a.attrelid = to_regclass('public.' || ll.t) and a.attname = 'apartment_id' and not a.attisdropped) = 15 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the ledger is balanced', case when not exists (select 1 from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'the strict reconciliation to be stored is the committed R49 script (its SHA-256 is fixed in the package and checked by the table itself)', 'INFO', 'a9bda2a7989a3b921cf3e12826636f9dc4e45aaff053bd3f42790e9205d7f6d1'
  union all
  select 80, 'informational: the lifecycle each apartment will have once installed (nothing is activated by installing)', 'INFO',
    (select 'with earlier records=' || count(*) filter (where earlier) || ' legacy=' || count(*) filter (where not posted and not migrating and not (settings and not earlier)) || ' migrating=' || count(*) filter (where migrating and not posted) || ' openings_posted=' || count(*) filter (where posted) || ' active(new, nothing to migrate)=' || count(*) filter (where settings and not earlier and not migrating and not posted) from st)
  union all
  select 90, 'LIFECYCLE GATE: no apartment that already posts ordinary transactions in the new ledger would stop being able to (every such apartment comes out active)',
    case when not exists (select 1 from st where operating and not (settings and not earlier and not migrating and not posted)) then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(id::text, ', ') from st where operating and not (settings and not earlier and not migrating and not posted)), '')
  union all
  select 100, 'informational: size of the ledger, to compare afterwards', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: lifecycle-activation pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
