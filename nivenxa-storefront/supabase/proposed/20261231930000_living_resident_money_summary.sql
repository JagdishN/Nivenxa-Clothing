-- NIVENXA LIVING: A FLAT'S MONEY AT A GLANCE (package 7b, v1). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 7a. READ-ONLY: one new view and one view narrowed for residents (water summary); no table, no change to any record.
-- Release blocker (Dec 2026): the old resident home page worked out a resident's bill from the old tables and showed "Paid 0.00" to a flat
-- billed by the new system. The resident page now reads this view, built only from the authoritative records (published bills, the ledger,
-- payments, receipts and deposits). It keeps apart what must not be added together:
--   current month's bills | earlier months still unpaid | other amounts owed that are not on a bill (adjustments) | the TOTAL OWED, which is
--   the flat's balance in the ledger and therefore the sum of the three | payments confirmed | advance held (shown, never subtracted twice)
--   | money owed back to the flat (reimbursements) | adjustments | refundable deposits held | the last payment and its receipt.
-- Late charges are not in use (no rule is approved), so none can appear. A resident sees only their own flat; managers see every flat.
do $$
begin
  if to_regclass('public.biz_deposits') is null then raise exception 'package 7a must be applied first'; end if;
  if to_regclass('public.biz_v_flat_money_summary') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

create view public.biz_v_flat_money_summary with (security_barrier = true) as
  select fp.apartment_id, fp.flat_id, fp.flat_no,
         cur.month as current_month, coalesce(cur.billed, 0) as current_billed, coalesce(cur.paid, 0) as current_paid, coalesce(cur.outstanding, 0) as current_outstanding, cur.due_date as current_due_date,
         coalesce(prev.outstanding, 0) as previous_outstanding, coalesce(prev.bills, 0) as previous_bills_unpaid,
         fp.outstanding - coalesce(cur.outstanding, 0) - coalesce(prev.outstanding, 0) as other_outstanding,
         fp.outstanding as total_outstanding,
         fp.payments_received as payments_confirmed, fp.advance_applied_to_bills, fp.reimbursement_applied_to_bills,
         fp.advance_balance as advance_available, fp.pending_reimbursement as owed_to_flat,
         coalesce(adj.credited, 0) as adjustments_credited, coalesce(adj.charged, 0) as adjustments_charged,
         false as late_charges_in_use, 0::numeric as late_charges,
         coalesce(dep.held, 0) as deposits_held, coalesce(dep.n, 0) as deposits,
         lp.paid_date as last_payment_date, lp.amount as last_payment_amount, lp.payment_id as last_payment_id, lp.receipt_no as last_receipt_no, lp.receipt_id as last_receipt_id,
         coalesce(od.n, 0) as overdue_bills
    from public.biz_v_flat_position fp
    left join lateral (select d.billing_month as month, sum(d.total) as billed, sum(d.paid) as paid, sum(d.outstanding) as outstanding, max(d.due_date) as due_date from public.biz_v_bill_dues d
                        where d.flat_id = fp.flat_id and d.billing_month = (select max(x.billing_month) from public.biz_v_bill_dues x where x.flat_id = fp.flat_id) group by d.billing_month) cur on true
    left join lateral (select sum(d.outstanding) as outstanding, count(*) filter (where d.outstanding > 0) as bills from public.biz_v_bill_dues d where d.flat_id = fp.flat_id and d.billing_month < cur.month) prev on true
    left join lateral (select sum(l.amount) filter (where l.line_type = 'adjustment_credit') as credited, sum(l.amount) filter (where l.line_type = 'adjustment_debit') as charged from public.biz_v_flat_ledger l where l.flat_id = fp.flat_id and l.head = 'receivable') adj on true
    left join lateral (select sum(v.held) as held, count(*) filter (where v.held > 0) as n from public.biz_v_deposits v where v.flat_id = fp.flat_id) dep on true
    left join lateral (select p.id as payment_id, p.paid_date, p.amount, (select r.receipt_no from public.biz_receipts r where r.payment_id = p.id) as receipt_no, (select r.id from public.biz_receipts r where r.payment_id = p.id) as receipt_id from public.biz_resident_payments p
                        where p.flat_id = fp.flat_id and p.status = 'posted' and p.method not in ('advance', 'reimbursement_adjustment') order by p.paid_date desc, p.recorded_at desc limit 1) lp on true
    left join lateral (select count(*) as n from public.biz_v_bill_dues d where d.flat_id = fp.flat_id and d.due_status = 'overdue') od on true;

-- Privacy (Dec 2026 review): the water summary of a published month listed every flat's meters, units and charge to every resident. The old application showed a
-- resident only their own readings. Managers still see every flat; a resident now sees the building totals and only their own flat's entries.
create or replace view public.biz_v_water_billing_detail with (security_barrier = true) as
  select s.apartment_id, s.month, p.status as period_status, s.tariff_id, s.rule, s.total_cost, s.individual_charges, s.common_value, s.common_recovered, s.association_funded, s.common_estimated, s.gap, s.carried_in, s.common_units, s.estimated_readings,
         case when public.fnd_is_manager(s.apartment_id) or jsonb_typeof(s.flat_detail) is distinct from 'array' then s.flat_detail
              else coalesce((select jsonb_agg(e) from jsonb_array_elements(s.flat_detail) e where (e->>'flat') in (select f::text from public.fnd_my_flat_ids(s.apartment_id) f)), '[]'::jsonb) end as flat_detail
    from public.biz_water_period_snapshots s join public.biz_maint_periods p on p.id = s.period_id
   where public.fnd_is_manager(s.apartment_id) or (public.fnd_is_member(s.apartment_id) and p.status <> 'draft');

revoke all on public.biz_v_flat_money_summary from public, anon, authenticated;
grant select on public.biz_v_flat_money_summary to authenticated;
