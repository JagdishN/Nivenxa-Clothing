-- NIVENXA LIVING: PRE-MIGRATION ASSESSMENT OF THE EXISTING (legacy) APARTMENT DATA. READ-ONLY: one SELECT, no functions that write, no lock beyond a read.
-- Run it on a RESTORED COPY of a backup first (never import from, and never open the legacy bill screens against, the live database: those screens write while they display).
-- It prints COUNTS and apartment ids only: no name, contact or reference text. Result: PASS = nothing to resolve; REVIEW = a person must decide, case by case, before that apartment is migrated; BLOCK = that apartment cannot be migrated until it is corrected; INFO = size.
-- It proves nothing about correctness of past amounts: the existing app does not store a flat's maintenance amount, it recalculates it each time (see the migration plan, "the missing figure").
with m as (
  select mm.*, case when jsonb_typeof(mm.line_items) = 'array' then mm.line_items else '[]'::jsonb end as items from public.living_maintenance_months mm
), li as (
  select m.id, m.apartment_id, e.value as v from m cross join lateral jsonb_array_elements(m.items) e
), per as (
  select *, lead(month) over (partition by apartment_id order by month) as next_start from public.living_maintenance_months
), st as (
  select s.*, mm.month, lag(s.closing_balance) over (partition by s.apartment_id order by mm.month) as prev_closing from public.living_financial_statements s join public.living_maintenance_months mm on mm.id = s.maintenance_month_id
), settled as (
  select expense_id, sum(amount) as total from public.living_reimbursement_settlements group by expense_id
), f(seq, level, apartment_id, name) as (
  -- structure
            select 110, 'BLOCK', f.apartment_id, 'a flat is merged into a flat of another apartment, or into itself' from public.living_flats f join public.living_flats t on t.id = f.merged_into_flat_id where t.apartment_id <> f.apartment_id or t.id = f.id
  union all select 111, 'REVIEW', f.apartment_id, 'a flat is merged into a flat that is itself merged or excluded' from public.living_flats f join public.living_flats t on t.id = f.merged_into_flat_id where t.merged_into_flat_id is not null or t.excluded_from_billing
  union all select 112, 'REVIEW', apartment_id, 'flat numbers that differ only by case or spaces' from public.living_flats group by apartment_id, upper(regexp_replace(flat_no, '\s', '', 'g')) having count(*) > 1
  union all select 113, 'REVIEW', apartment_id, 'a flat has a share override (the new module has no equivalent)' from public.living_flats where share_override is not null
  union all select 114, 'REVIEW', f.apartment_id, 'the apartment shares by area but a billable flat has no area' from public.living_flats f join public.living_apartments a on a.id = f.apartment_id where a.flat_split = 'weighted' and f.sq_ft is null and not f.excluded_from_billing and f.merged_into_flat_id is null
  union all select 115, 'REVIEW', a.id, 'the shared-cost divisor differs from the number of billable flats' from public.living_apartments a where a.shared_cost_divisor is not null and a.shared_cost_divisor <> (select count(*) from public.living_flats f where f.apartment_id = a.id and not f.excluded_from_billing and f.merged_into_flat_id is null)
  union all select 116, 'REVIEW', a.id, 'no opening cash balance is recorded (the existing app treats it as zero)' from public.living_apartments a where a.opening_cash_balance is null and exists (select 1 from public.living_maintenance_months mm where mm.apartment_id = a.id)
  -- people and roles
  union all select 120, 'BLOCK', mb.apartment_id, 'a member is linked to a flat of another apartment' from public.living_memberships mb join public.living_flats f on f.id = mb.flat_id where f.apartment_id <> mb.apartment_id
  union all select 121, 'BLOCK', a.id, 'the apartment has no administrator' from public.living_apartments a where not exists (select 1 from public.living_memberships mb where mb.apartment_id = a.id and mb.role = 'admin')
  union all select 122, 'REVIEW', apartment_id, 'an owner is not linked to a flat' from public.living_memberships where role = 'owner' and flat_id is null
  union all select 123, 'REVIEW', apartment_id, 'a join request is still waiting' from public.living_flat_claims where status = 'pending'
  -- maintenance JSON
  union all select 130, 'BLOCK', apartment_id, 'the maintenance items of a month are not a list' from public.living_maintenance_months where jsonb_typeof(line_items) <> 'array'
  union all select 131, 'BLOCK', apartment_id, 'a maintenance item has no numeric amount' from li where coalesce(jsonb_typeof(v->'amount'), 'none') <> 'number'
  union all select 132, 'REVIEW', apartment_id, 'a maintenance item has no description' from li where coalesce(trim(v->>'description'), '') = ''
  union all select 133, 'REVIEW', apartment_id, 'a maintenance item is negative' from li where jsonb_typeof(v->'amount') = 'number' and (v->>'amount')::numeric < 0
  union all select 134, 'REVIEW', apartment_id, 'a maintenance item has more than two decimals' from li where jsonb_typeof(v->'amount') = 'number' and (v->>'amount')::numeric <> round((v->>'amount')::numeric, 2)
  union all select 135, 'REVIEW', apartment_id, 'two billing periods overlap' from per where next_start is not null and period_end >= next_start
  union all select 136, 'REVIEW', apartment_id, 'a billing period does not start on the first of a month or is not one calendar month' from public.living_maintenance_months where month <> date_trunc('month', month)::date or period_end <> (date_trunc('month', month) + interval '1 month' - interval '1 day')::date
  union all select 137, 'REVIEW', apartment_id, 'a published period has no publication time' from public.living_maintenance_months where status = 'published' and published_at is null
  union all select 138, 'REVIEW', apartment_id, 'a draft period exists (it is not migrated unless published first)' from public.living_maintenance_months where status = 'draft'
  -- dues, advances, payments
  union all select 140, 'BLOCK', l.apartment_id, 'a ledger row points to a period or flat of another apartment' from public.living_flat_ledger l join public.living_maintenance_months mm on mm.id = l.maintenance_month_id join public.living_flats f on f.id = l.flat_id where mm.apartment_id <> l.apartment_id or f.apartment_id <> l.apartment_id
  union all select 141, 'REVIEW', apartment_id, 'a ledger row holds both an advance and an earlier due' from public.living_flat_ledger where advance_payment > 0 and previous_due > 0
  union all select 142, 'REVIEW', apartment_id, 'a ledger row holds a negative amount' from public.living_flat_ledger where advance_payment < 0 or previous_due < 0 or late_fee < 0
  union all select 143, 'REVIEW', apartment_id, 'a late fee was charged (confirm how it is carried over)' from public.living_flat_ledger where late_fee <> 0
  union all select 144, 'BLOCK', p.apartment_id, 'a payment points to a period or flat of another apartment' from public.living_payments p join public.living_maintenance_months mm on mm.id = p.maintenance_month_id join public.living_flats f on f.id = p.flat_id where mm.apartment_id <> p.apartment_id or f.apartment_id <> p.apartment_id
  union all select 145, 'REVIEW', p.apartment_id, 'a payment is recorded against an unpublished period' from public.living_payments p join public.living_maintenance_months mm on mm.id = p.maintenance_month_id where mm.status <> 'published'
  union all select 146, 'REVIEW', apartment_id, 'two payments look the same (flat, date, amount, method)' from public.living_payments group by apartment_id, flat_id, payment_date, amount, method having count(*) > 1
  union all select 147, 'REVIEW', apartment_id, 'a payment uses the method "advance" (it moves an advance; it is not new money)' from public.living_payments where method = 'advance'
  union all select 148, 'REVIEW', p.apartment_id, 'a payment belongs to a flat that is excluded or merged' from public.living_payments p join public.living_flats f on f.id = p.flat_id where f.excluded_from_billing or f.merged_into_flat_id is not null
  union all select 149, 'REVIEW', apartment_id, 'an advance was transferred between flats' from public.living_advance_transfers
  -- expenses, recovery, reimbursements
  union all select 150, 'REVIEW', apartment_id, 'an expense was created automatically from maintenance or water (it may repeat a cost already counted)' from public.living_expenses where source <> 'manual' and voided_at is null
  union all select 151, 'REVIEW', apartment_id, 'an expense paid by a resident does not say which flat' from public.living_expenses where paid_by = 'resident' and resident_flat_id is null and voided_at is null
  union all select 152, 'REVIEW', apartment_id, 'an expense is being recovered over several months (the remaining amount must be confirmed)' from public.living_expenses where coalesce(carry_forward_remaining, 0) > 0 and voided_at is null
  union all select 153, 'REVIEW', apartment_id, 'the months left to recover are more than the months planned' from public.living_expenses where coalesce(carry_forward_remaining, 0) > coalesce(carry_forward_months, 0) and voided_at is null
  union all select 154, 'REVIEW', apartment_id, 'two expenses look the same (date, amount, description)' from public.living_expenses where voided_at is null group by apartment_id, expense_date, amount, lower(trim(description)) having count(*) > 1
  union all select 155, 'REVIEW', e.apartment_id, 'a resident was reimbursed more than the expense' from settled s join public.living_expenses e on e.id = s.expense_id where s.total > e.amount
  union all select 156, 'REVIEW', e.apartment_id, 'a reimbursement was settled for a voided expense or one the association paid' from settled s join public.living_expenses e on e.id = s.expense_id where e.voided_at is not null or e.paid_by <> 'resident'
  union all select 157, 'REVIEW', apartment_id, 'a reimbursement adjusts itself each time a bill is viewed (freeze its amount before migrating)' from public.living_reimbursement_settlements where settlement_type = 'bill_adjustment' and note ilike '%auto%'
  union all select 158, 'REVIEW', apartment_id, 'a voided expense has no reason' from public.living_expenses where voided_at is not null and coalesce(trim(void_reason), '') = ''
  -- water
  union all select 160, 'REVIEW', apartment_id, 'a meter reading is lower than the previous one' from public.living_water_readings where current_reading < previous_reading
  union all select 161, 'REVIEW', r.apartment_id, 'a reading does not continue from the previous month''s closing reading' from (select *, lag(current_reading) over (partition by flat_id order by month) as last_closing from public.living_water_readings) r where r.previous_reading is not null and r.last_closing is not null and r.previous_reading <> r.last_closing
  union all select 162, 'REVIEW', apartment_id, 'a reading is flagged or has an open dispute' from public.living_water_readings where flagged or dispute->>'status' = 'open'
  union all select 163, 'REVIEW', apartment_id, 'a stored water charge is not its calculation plus its adjustment' from public.living_water_bill_snapshots where final_charge <> computed_charge + manual_adjustment
  union all select 164, 'REVIEW', mm.apartment_id, 'a published month has a flat reading but no stored water charge (the amount shown can still change)' from public.living_maintenance_months mm join public.living_water_readings r on r.apartment_id = mm.apartment_id and date_trunc('month', r.month) = date_trunc('month', mm.month) where mm.status = 'published' and not exists (select 1 from public.living_water_bill_snapshots s where s.flat_id = r.flat_id and s.month = r.month)
  union all select 165, 'REVIEW', apartment_id, 'the slab definition of a water configuration is not a list' from public.living_slab_configs where slabs is not null and jsonb_typeof(slabs) <> 'array'
  -- statements
  union all select 170, 'REVIEW', apartment_id, 'a published statement does not add up (opening + collections - expenses <> closing)' from st where opening_balance + collections - expenses <> closing_balance
  union all select 171, 'REVIEW', apartment_id, 'a statement does not open with the previous statement''s closing balance' from st where prev_closing is not null and prev_closing <> opening_balance
), catalogue(seq, level, name) as (values
  (110,'BLOCK','flats merged across apartments'),(111,'REVIEW','chained merged flats'),(112,'REVIEW','near-duplicate flat numbers'),(113,'REVIEW','share overrides'),(114,'REVIEW','missing areas'),(115,'REVIEW','shared-cost divisor'),(116,'REVIEW','opening cash balance missing'),
  (120,'BLOCK','member linked to another apartment''s flat'),(121,'BLOCK','apartment without an administrator'),(122,'REVIEW','owner without a flat'),(123,'REVIEW','join requests waiting'),
  (130,'BLOCK','maintenance items not a list'),(131,'BLOCK','maintenance item without an amount'),(132,'REVIEW','maintenance item without a description'),(133,'REVIEW','negative maintenance item'),(134,'REVIEW','maintenance item beyond two decimals'),(135,'REVIEW','overlapping periods'),(136,'REVIEW','period not a calendar month'),(137,'REVIEW','published without a time'),(138,'REVIEW','draft periods'),
  (140,'BLOCK','ledger row across apartments'),(141,'REVIEW','advance and due together'),(142,'REVIEW','negative ledger amount'),(143,'REVIEW','late fees'),(144,'BLOCK','payment across apartments'),(145,'REVIEW','payment on an unpublished period'),(146,'REVIEW','possible duplicate payments'),(147,'REVIEW','payments by advance'),(148,'REVIEW','payment by an excluded or merged flat'),(149,'REVIEW','advance transfers'),
  (150,'REVIEW','automatic expenses'),(151,'REVIEW','resident-paid expense without a flat'),(152,'REVIEW','recovery in progress'),(153,'REVIEW','recovery months inconsistent'),(154,'REVIEW','possible duplicate expenses'),(155,'REVIEW','over-reimbursed expense'),(156,'REVIEW','reimbursement of a voided or association-paid expense'),(157,'REVIEW','self-adjusting reimbursements'),(158,'REVIEW','void without a reason'),
  (160,'REVIEW','reading below the previous one'),(161,'REVIEW','reading chain broken'),(162,'REVIEW','flagged or disputed readings'),(163,'REVIEW','water charge does not add up'),(164,'REVIEW','water charge not stored'),(165,'REVIEW','slab definition not a list'),
  (170,'REVIEW','statement does not add up'),(171,'REVIEW','statement chain broken')
), res(seq, name, status, detail) as (
  select c.seq, c.name, case when count(f.seq) = 0 then 'PASS' else c.level end, case when count(f.seq) = 0 then '' else max(f.name) || ': ' || count(f.seq) || ' case(s); apartments: ' || string_agg(distinct f.apartment_id::text, ', ') end
    from catalogue c left join f on f.seq = c.seq group by c.seq, c.name, c.level
  union all select 500 + row_number() over (order by t), t, 'INFO', n::text || ' rows' from (values
    ('apartments', (select count(*) from public.living_apartments)), ('flats', (select count(*) from public.living_flats)), ('members', (select count(*) from public.living_memberships)), ('maintenance months', (select count(*) from public.living_maintenance_months)),
    ('flat ledger rows', (select count(*) from public.living_flat_ledger)), ('payments', (select count(*) from public.living_payments)), ('expenses', (select count(*) from public.living_expenses)), ('reimbursement settlements', (select count(*) from public.living_reimbursement_settlements)),
    ('water readings', (select count(*) from public.living_water_readings)), ('water charges stored', (select count(*) from public.living_water_bill_snapshots)), ('statements', (select count(*) from public.living_financial_statements)), ('documents', (select count(*) from public.living_bill_documents)), ('receipts on expenses', (select count(*) from public.living_expenses where receipt_path is not null))) x(t, n)
)
select 0 as seq, 'OVERALL: legacy pre-migration assessment' as check_name, case when exists (select 1 from res where status = 'BLOCK') then 'BLOCK' when exists (select 1 from res where status = 'REVIEW') then 'REVIEW' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from res order by seq;
