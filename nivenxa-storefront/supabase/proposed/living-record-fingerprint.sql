-- NIVENXA LIVING: RECORD FINGERPRINT of the existing (legacy) Living tables. READ-ONLY: one SELECT; gate-compliant for scripts/ops/production-readonly-run.cjs.
-- PURPOSE: migration verification only. Take it (a) on the database the staging snapshot was exported from, at the snapshot, and (b) again at the controlled
-- write freeze; scripts/ops/living-post-snapshot-report.cjs compares the two OFFLINE and lists every record created, modified or deleted in between.
-- It is NOT a migration mechanism: the production migration loads production's own records at the freeze (document 22); nothing is copied from these files.
-- OUTPUT per record: table, record id, apartment reference, md5 of the whole row (detects any change of value; reveals no value), creation time, last recorded
-- change time where the legacy table keeps one, financial effective date, status. NO name, contact, note, amount or document content is returned.
-- One extra row per table (record_type '__schema__') fingerprints the column list, so a structural change is never mistaken for a data change.
with mm as (select id, month from public.living_maintenance_months),
creator_apartment as (select m.user_id, min(m.apartment_id::text) as a from public.living_memberships m group by m.user_id),
f(record_type, record_id, apartment_ref, row_md5, created_at, changed_at, effective_date, status) as (
            select 'living_advance_transfers', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null::timestamptz, (select mm.month from mm where mm.id = x.maintenance_month_id), null::text from public.living_advance_transfers x
  union all select 'living_apartments', x.id::text, x.id::text, md5(row_to_json(x)::text), x.created_at, null, null::date, null from public.living_apartments x
  union all select 'living_bill_documents', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, x.month::date, null from public.living_bill_documents x
  union all select 'living_event_categories', x.id::text, (select ca.a from creator_apartment ca where ca.user_id = x.created_by), md5(row_to_json(x)::text), x.created_at, null, null, 'shared list' from public.living_event_categories x
  union all select 'living_event_collections', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, x.collected_date::date, x.method from public.living_event_collections x
  union all select 'living_event_expenses', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, x.expense_date::date, x.method from public.living_event_expenses x
  union all select 'living_events', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, x.event_date::date, null from public.living_events x
  union all select 'living_expense_categories', x.id::text, coalesce(x.apartment_id::text, 'global'), md5(row_to_json(x)::text), x.created_at, null, null, case when x.is_active then 'active' else 'inactive' end from public.living_expense_categories x
  union all select 'living_expenses', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, greatest(x.approved_at, x.voided_at), x.expense_date::date,
      case when x.voided_at is not null then 'voided' else coalesce(x.source, 'manual') end from public.living_expenses x
  union all select 'living_financial_statements', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.published_at, x.published_at, (select mm.month from mm where mm.id = x.maintenance_month_id), 'published' from public.living_financial_statements x
  union all select 'living_flat_claims', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.requested_at, x.decided_at, null, x.status from public.living_flat_claims x
  union all select 'living_flat_ledger', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.updated_at, (select mm.month from mm where mm.id = x.maintenance_month_id), null from public.living_flat_ledger x
  union all select 'living_flats', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, null, null from public.living_flats x
  union all select 'living_inventory_categories', x.id::text, (select ca.a from creator_apartment ca where ca.user_id = x.created_by), md5(row_to_json(x)::text), x.created_at, null, null, 'shared list' from public.living_inventory_categories x
  union all select 'living_inventory_items', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.updated_at, null, null from public.living_inventory_items x
  union all select 'living_inventory_units', x.id::text, (select ca.a from creator_apartment ca where ca.user_id = x.created_by), md5(row_to_json(x)::text), x.created_at, null, null, 'shared list' from public.living_inventory_units x
  union all select 'living_maintenance_months', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.published_at, x.month::date, x.status from public.living_maintenance_months x
  union all select 'living_meetings', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.updated_at, x.meeting_date::date, null from public.living_meetings x
  union all select 'living_memberships', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.consent_at, null, x.role from public.living_memberships x
  union all select 'living_notices', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, null, null from public.living_notices x
  union all select 'living_payments', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, x.payment_date::date, x.method from public.living_payments x
  union all select 'living_pending_items', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.updated_at, null, x.status from public.living_pending_items x
  union all select 'living_reimbursement_settlements', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, (select mm.month from mm where mm.id = x.maintenance_month_id), x.settlement_type from public.living_reimbursement_settlements x
  union all select 'living_requests', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.updated_at, null, x.status from public.living_requests x
  union all select 'living_service_providers', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.updated_at, null, null from public.living_service_providers x
  union all select 'living_service_types', x.id::text, (select ca.a from creator_apartment ca where ca.user_id = x.created_by), md5(row_to_json(x)::text), x.created_at, null, null, 'shared list' from public.living_service_types x
  union all select 'living_slab_configs', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, x.effective_from::date, null from public.living_slab_configs x
  union all select 'living_tanker_rates', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, null, x.effective_from::date, null from public.living_tanker_rates x
  union all select 'living_water_bill_snapshots', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, greatest(x.updated_at, x.adjustment_at), x.month::date, null from public.living_water_bill_snapshots x
  union all select 'living_water_readings', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.updated_at, x.month::date, null from public.living_water_readings x
  union all select 'living_water_supply_costs', x.id::text, x.apartment_id::text, md5(row_to_json(x)::text), x.created_at, x.updated_at, x.month::date, null from public.living_water_supply_costs x
  union all select '__schema__', c.table_name::text, null, md5(string_agg(c.column_name || ':' || c.data_type, ',' order by c.ordinal_position)), null, null, null, null
    from information_schema.columns c where c.table_schema = 'public' and c.table_name ~ '^living_' group by c.table_name
)
select record_type, record_id, apartment_ref, row_md5, created_at, changed_at, effective_date::text as effective_date, status, now() as fingerprint_taken_at from f order by record_type, record_id
