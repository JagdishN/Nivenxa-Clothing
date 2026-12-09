-- LIVING BILLING TIMING (package 6g, 20261222): RECONCILIATION. READ-ONLY: one SELECT. Proves, for every period published since the package was installed (its publication date is stored): each published bill item is registered once in the billed-service register with the same
-- total; no flat is registered twice for the same regular charge, service month or instalment; no due date precedes its publication date; the current due date of every period equals the newest entry of its due-date history; and no historical (legacy) period was given
-- invented dates. Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'every period published since the package holds a billed-service total equal to its bill items',
         case when (select count(*) from public.biz_maint_periods p where p.publication_date is not null and p.status in ('published', 'collection', 'closed')
                     and abs(coalesce((select sum(i.amount) from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = p.id), 0) - coalesce((select sum(s.amount) from public.biz_billed_service s where s.period_id = p.id), 0)) > 0.001) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'no flat has two non-supplementary registrations of the same stream, service month and charge, and no recovery instalment is registered twice for a flat',
         case when (select count(*) from (select 1 from public.biz_billed_service where not supplementary and stream <> 'recovery' group by apartment_id, flat_id, stream, service_month, charge_key having count(*) > 1) x) = 0
               and (select count(*) from (select 1 from public.biz_billed_service where stream = 'recovery' group by apartment_id, flat_id, charge_key having count(*) > 1) y) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'no due date precedes its publication date', case when (select count(*) from public.biz_maint_periods where due_date is not null and publication_date is not null and due_date < publication_date) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the current due date of every period with a history equals the newest history entry, and every extension has a reason and a later date than before',
         case when (select count(*) from public.biz_maint_periods p where exists (select 1 from public.biz_due_date_history h where h.period_id = p.id)
                     and p.due_date is distinct from (select h.new_due_date from public.biz_due_date_history h where h.period_id = p.id order by h.changed_at desc, h.id desc limit 1)) = 0
               and (select count(*) from public.biz_due_date_history where kind = 'extension' and (reason is null or new_due_date <= old_due_date)) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'legacy periods (no stored publication date) carry no due date, no billing month and no billed-service rows: nothing was invented',
         case when (select count(*) from public.biz_maint_periods p where p.publication_date is null and (p.due_date is not null or p.billing_month is not null or exists (select 1 from public.biz_billed_service s where s.period_id = p.id))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'informational: periods with dates, legacy periods, registrations and due-date changes', 'INFO',
         'dated=' || (select count(*) from public.biz_maint_periods where publication_date is not null) || ' legacy=' || (select count(*) from public.biz_maint_periods where publication_date is null and status in ('published', 'collection', 'closed'))
         || ' registrations=' || (select count(*) from public.biz_billed_service) || ' due_changes=' || (select count(*) from public.biz_due_date_history where kind = 'extension')
)
select 0 as seq, 'OVERALL: billing timing reconciliation' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
