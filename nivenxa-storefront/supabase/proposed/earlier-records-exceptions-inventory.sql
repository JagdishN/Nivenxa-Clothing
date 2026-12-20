-- INVENTORY OF EXCEPTIONS IN THE EARLIER SYSTEM'S RECORDS (findings RV-01, RV-03, RV-04, RV-05, RV-07, RV-11, RV-15, RV-16 of document 56). READ-ONLY: one SELECT; not a migration, changes nothing. One line per record,
-- by its id; no names and no flat numbers. Works before and after packages 7s and 7t. A line is a record to look at, not proof of a wrong amount. Nothing here may be corrected automatically: published records stay as
-- they are, and where the original facts were not recorded the exception is reported, not filled in.
with p as (select m.*, extract(day from m.month) = 1 and m.period_end = (m.month + interval '1 month - 1 day')::date as whole, exists (select 1 from public.living_financial_statements s where s.maintenance_month_id = m.id) as closed from public.living_maintenance_months m),
n as (select p.*, lead(p.month) over (partition by p.apartment_id order by p.month) as next_start from p),
zone as (select a.id, coalesce((select z.tz from public.fnd_i_zone(a.id, now()) z), (select t.timezone from public.fnd_regional_templates t where t.code = 'IN')) as tz from public.living_apartments a),
x(kind, apartment_id, record_id, detail) as (
  select '01 period is not a whole calendar month (which month''s water it contains is not recorded)', apartment_id, id, month || ' to ' || period_end || ', ' || case when closed then 'statement published' when status = 'published' then 'bill published' else 'open: can be extended once to the end of the month' end from p where not whole
  union all
  select '02 periods overlap', a.apartment_id, a.id, a.month || ' to ' || a.period_end || ' and ' || b.month || ' to ' || b.period_end from p a join p b on b.apartment_id = a.apartment_id and b.month > a.month and b.month <= a.period_end
  union all
  select '03 days between two periods belong to neither', apartment_id, id, (period_end + 1) || ' to ' || (next_start - 1) from n where next_start > period_end + 1
  union all
  select '04 negative advance', apartment_id, id, advance_payment::text from public.living_flat_ledger where advance_payment < 0
  union all
  select '05 receipt number used more than once', d.apartment_id, d.id, d.receipt_no_masked || ' used ' || d.c || ' times' from (select q.apartment_id, q.id, left(q.receipt_no, 11) || '..' || right(q.receipt_no, 4) as receipt_no_masked, count(*) over (partition by q.apartment_id, q.receipt_no) c from public.living_payments q where q.receipt_no is not null) d where d.c > 1
  union all
  select '06 payment without a receipt number', apartment_id, id, payment_date::text from public.living_payments where receipt_no is null and method <> 'advance'
  union all
  select '07 published statement whose dues may contain another month''s water (RV-01)', p.apartment_id, s.id, 'period ended ' || p.period_end || ', published ' || (s.published_at at time zone z.tz)::date from public.living_financial_statements s join p on p.id = s.maintenance_month_id join zone z on z.id = p.apartment_id
   where (s.published_at at time zone z.tz)::date > p.period_end and not exists (select 1 from p q where q.apartment_id = p.apartment_id and q.month > p.month and q.created_at <= s.published_at)
  union all
  select '08 published statement whose dues may be reduced by other flats'' advances (RV-11)', s.apartment_id, s.id, 'dues ' || s.outstanding_dues from public.living_financial_statements s
   where s.outstanding_dues < 0 or exists (select 1 from public.living_flat_ledger l where l.maintenance_month_id = s.maintenance_month_id and l.advance_payment > 0)
  union all
  select '09 synced water expense recorded in another month than its period (RV-03)', e.apartment_id, e.id, 'period from ' || p.month || ', recorded ' || (e.created_at at time zone z.tz)::date from public.living_expenses e join p on p.id = e.maintenance_month_id join zone z on z.id = e.apartment_id
   where e.source = 'water_sync' and date_trunc('month', e.created_at at time zone z.tz)::date <> date_trunc('month', p.month)::date
  union all
  select '10 tankers counted while no rate line was in force', c.apartment_id, c.id, c.month::text from public.living_water_supply_costs c where c.small_tanker_count + c.large_tanker_count + c.xlarge_tanker_count + c.govt_small_tanker_count + c.govt_large_tanker_count > 0
     and not exists (select 1 from public.living_tanker_rates r where r.apartment_id = c.apartment_id and r.effective_from <= c.month)
  union all
  select '11 Majeera amount without connections and without tankers (the water could not be priced)', c.apartment_id, c.id, c.month::text from public.living_water_supply_costs c where c.majeera_amount + case when c.majeera_extra_enabled then coalesce(c.majeera_extra_amount, 0) else 0 end > 0 and c.majeera_connection_count = 0
     and c.small_tanker_count + c.large_tanker_count + c.xlarge_tanker_count + c.govt_small_tanker_count + c.govt_large_tanker_count = 0
  union all
  select '12 faulty meter in a month without any water settings (billed 0)', w.apartment_id, w.id, w.month::text from public.living_water_readings w where w.flagged and w.flagged_since is not null and not exists (select 1 from public.living_slab_configs s where s.apartment_id = w.apartment_id and s.effective_from <= w.month)
  union all
  select '13 slab billing without slabs (billed at the standard rate)', s.apartment_id, s.id, s.effective_from::text from public.living_slab_configs s where s.water_billing_method = 'slab' and (s.slabs is null or jsonb_typeof(s.slabs) <> 'array' or jsonb_array_length(s.slabs) = 0)
)
select kind, apartment_id, record_id, detail from x order by kind, apartment_id, detail, record_id;
