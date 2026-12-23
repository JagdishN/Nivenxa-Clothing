-- LIVING EXPENSE ENTRY, DOCUMENTS AND CORRECTIONS (package 6b, 20261217): RECONCILIATION. READ-ONLY: one SELECT. Proves: every correction links a voided original and a replacement of the same apartment, a voided original has no live payment,
-- recovery schedules created from a plan agree with it, and removed documents are recorded (never deleted). Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'every correction links a voided original and a replacement in the same apartment, and the original has no live (unreversed) payment',
         case when (select count(*) from public.biz_expense_corrections c join public.biz_expenses o on o.id = c.original_expense_id join public.biz_expenses r on r.id = c.replacement_expense_id
                     where o.status <> 'voided' or o.apartment_id <> c.apartment_id or r.apartment_id <> c.apartment_id or r.id = o.id) = 0
               and (select count(*) from public.biz_expense_corrections c join public.biz_expense_payments p on p.expense_id = c.original_expense_id where p.status = 'posted') = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'a recovery schedule from a plan has exactly the planned number of instalments and they add up to the schedule total',
         case when (select count(*) from public.biz_expense_recovery_plans pl join public.biz_recovery_schedules s on s.expense_id = pl.expense_id and s.status in ('active', 'completed')
                     where (select count(*) from public.biz_recovery_instalments i where i.schedule_id = s.id and i.status in ('scheduled', 'published')) <> pl.months
                        or abs((select coalesce(sum(i.amount), 0) from public.biz_recovery_instalments i where i.schedule_id = s.id and i.status in ('scheduled', 'published')) - s.total_amount) > 0.001) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'document removals are recorded against an existing document and no document row was deleted (every removal still resolves)',
         case when (select count(*) from public.biz_expense_document_removals r where not exists (select 1 from public.biz_expense_documents d where d.id = r.document_id)) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'no expense has more than 10 live documents or two live documents with the same content hash',
         case when (select count(*) from (select expense_id from public.biz_expense_documents d where not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id) group by expense_id having count(*) > 10) x) = 0
               and (select count(*) from (select expense_id, sha256 from public.biz_expense_documents d where not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id) group by 1, 2 having count(*) > 1) y) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'informational: plans, documents, removals and corrections', 'INFO', 'plans=' || (select count(*) from public.biz_expense_recovery_plans) || ' documents=' || (select count(*) from public.biz_expense_documents) || ' removals=' || (select count(*) from public.biz_expense_document_removals) || ' corrections=' || (select count(*) from public.biz_expense_corrections)
)
select 0 as seq, 'OVERALL: expense entry reconciliation' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
