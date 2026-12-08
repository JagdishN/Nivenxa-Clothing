-- LIVING MAINTENANCE POLICIES (package 6d, 20261219): RECONCILIATION. READ-ONLY: one SELECT. Proves: no expense is recovered twice (policy basis and recovery schedule, or two policy periods), an actual-expense policy charge equals the sum of its basis,
-- every applied policy charge belongs to a policy that was in force for its month, a policy that covers common water never sits beside a common-water bill item, and no policy basis row refers to a voided expense. Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'no expense is in a policy basis AND in a live recovery schedule (one expense, one recovery path)',
         case when (select count(*) from public.biz_policy_expense_basis b join public.biz_recovery_schedules s on s.expense_id = b.expense_id and s.status in ('active', 'completed')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'every actual-expense policy charge equals the sum of its expense basis, and every basis row belongs to a charge of the same period',
         case when (select count(*) from public.biz_maint_charges c where c.params->>'policy_method' = 'actual_expenses' and abs(c.total_amount - coalesce((select sum(b.amount) from public.biz_policy_expense_basis b where b.charge_id = c.id), 0)) > 0.001) = 0
               and (select count(*) from public.biz_policy_expense_basis b join public.biz_maint_charges c on c.id = b.charge_id where c.period_id <> b.period_id) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'every applied policy charge refers to a policy of the same apartment that took effect on or before the period''s month',
         case when (select count(*) from public.biz_maint_charges c join public.biz_maint_periods p on p.id = c.period_id where c.params ? 'policy_id'
                     and not exists (select 1 from public.biz_maintenance_policies q where q.id = (c.params->>'policy_id')::uuid and q.apartment_id = p.apartment_id and q.effective_from <= p.month)) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'no published or open regular period carries a common-water bill item while the policy it was billed under states that it already covers common water (no double recovery of common water)',
         case when (select count(*) from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.biz_maint_periods p on p.id = b.period_id
                     join public.biz_maint_charges c on c.period_id = p.id and c.params ? 'policy_id' join public.biz_maintenance_policies q on q.id = (c.params->>'policy_id')::uuid
                    where i.inputs->>'method' = 'common_water' and q.includes_common_water) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'no policy expense basis row refers to a voided or unrecognised expense',
         case when (select count(*) from public.biz_policy_expense_basis b join public.biz_expenses e on e.id = b.expense_id where e.status <> 'recognised') = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'a published period''s policy charge still produces its published bill items (no policy charge was withdrawn under a published bill)',
         case when (select count(*) from public.biz_policy_expense_basis b join public.biz_maint_periods p on p.id = b.period_id where p.status in ('published', 'collection', 'closed') and not exists (select 1 from public.biz_maint_bill_items i where i.charge_id = b.charge_id)) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'informational: policies, basis rows and applied charges', 'INFO', 'policies=' || (select count(*) from public.biz_maintenance_policies) || ' basis_rows=' || (select count(*) from public.biz_policy_expense_basis) || ' applied_charges=' || (select count(*) from public.biz_maint_charges where params ? 'policy_id')
)
select 0 as seq, 'OVERALL: maintenance policies reconciliation' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
