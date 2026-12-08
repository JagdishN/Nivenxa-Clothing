-- LIVING WATER EXTENSIONS (package 6, 20261215): RECONCILIATION. READ-ONLY: one SELECT. Run after the package is in use (and in the rehearsal) to prove the water figures agree: individual charges, common water, association-funded amounts, recovery gaps and carry-forwards are
-- each accounted for, common-area water is recovered once, and mappings and non-metered flats are consistent. Legacy-rule snapshots (no tariff recorded) are not part of these checks. Nothing is changed.
with tsnap as (select s.*, p.status as pstatus from public.biz_water_period_snapshots s join public.biz_maint_periods p on p.id = s.period_id where s.tariff_id is not null),
checks(seq, name, status, detail) as (
  select 10, 'every tariff-billed month reconciles: cost = individual charges + common water recovered + association-funded + recovery gap (months with a recorded cost)',
         case when (select count(*) from tsnap where total_cost > 0 and abs(total_cost - (individual_charges + common_recovered + association_funded + gap)) > 0.01) = 0 then 'PASS' else 'FAIL' end,
         (select coalesce(string_agg(to_char(month, 'YYYY-MM'), ','), '') from tsnap where total_cost > 0 and abs(total_cost - (individual_charges + common_recovered + association_funded + gap)) > 0.01)
  union all
  select 20, 'the water bills of every calculated or published tariff month total the individual charges plus any approved carry-forward (nothing else, never common water)',
         case when (select count(*) from tsnap t where t.pstatus <> 'draft' and abs(coalesce((select sum(b.total) from public.biz_maint_bills b where b.period_id = t.period_id), 0) - (t.individual_charges + t.carried_in)) > 0.01) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'common-area water is recovered once: no water bill carries a common-water line; every regular maintenance period that carries one agrees with the water snapshot of its month',
         case when (select count(*) from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.biz_maint_periods p on p.id = b.period_id where i.inputs->>'method' = 'common_water' and p.period_kind <> 'maintenance') = 0
               and (select count(*) from public.biz_maint_periods p where p.period_kind = 'maintenance' and p.seq = 1 and p.status in ('published', 'collection', 'closed')
                      and exists (select 1 from tsnap t where t.apartment_id = p.apartment_id and t.month = p.month and t.common_recovered > 0)
                      and abs(coalesce((select sum(i.amount) from public.biz_maint_bills b join public.biz_maint_bill_items i on i.bill_id = b.id where b.period_id = p.id and i.inputs->>'method' = 'common_water'), 0)
                              - (select t.common_recovered from tsnap t where t.apartment_id = p.apartment_id and t.month = p.month order by t.prepared_at desc limit 1)) > 0.01) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'no month recovers common water through maintenance unless its tariff says recover (no duplicate recovery where the tariff treats it as absorbed or not applicable)',
         case when (select count(*) from public.biz_maint_periods p join public.biz_maint_bills b on b.period_id = p.id join public.biz_maint_bill_items i on i.bill_id = b.id
                     where p.period_kind = 'maintenance' and i.inputs->>'method' = 'common_water'
                       and not exists (select 1 from public.biz_water_tariffs t where t.apartment_id = p.apartment_id and t.common_treatment = 'recover' and t.effective_from <= p.month)) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'carry-forwards: at most one live carry per source month, never more than the source gap, and an approved applied carry is on the period it names exactly once',
         case when (select count(*) from (select apartment_id, source_month from public.biz_water_gap_carryforwards where status in ('proposed', 'approved') group by 1, 2 having count(*) > 1) d) = 0
               and (select count(*) from public.biz_water_gap_carryforwards g join tsnap s on s.apartment_id = g.apartment_id and s.month = g.source_month where g.status in ('proposed', 'approved') and g.amount > s.gap + 0.005) = 0
               and (select count(*) from public.biz_water_gap_carryforwards g where g.status = 'approved' and g.applied_period_id is not null and not exists (select 1 from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = g.applied_period_id and i.description = 'Water recovery carried forward')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'mappings are exceptions only and whole-meter: every share is 1, every assigned flat belongs to the meter''s apartment, additional meters carry a reason',
         case when (select count(*) from public.biz_water_meter_mappings where share <> 1) = 0
               and (select count(*) from public.biz_water_meter_mappings x join public.biz_water_meters m on m.id = x.meter_id where x.flat_id is not null and not exists (select 1 from public.living_flats f where f.id = x.flat_id and f.apartment_id = m.apartment_id)) = 0
               and (select count(*) from public.biz_water_meters where additional and (exception_reason is null or length(trim(exception_reason)) < 3)) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'no reading was invented for a non-metered flat: a flat that is non-metered in a month has no reading attributed to its own meter in that month',
         case when (select count(*) from public.biz_water_readings r join public.biz_water_meters m on m.id = r.meter_id where m.scope = 'flat' and m.flat_id is not null
                      and coalesce((select mode from public.biz_water_flat_modes x where x.flat_id = m.flat_id and x.effective_from <= r.month order by x.effective_from desc limit 1), 'metered') = 'non_metered'
                      and not exists (select 1 from public.biz_water_meter_mappings mp where mp.meter_id = m.id and mp.effective_from <= r.month and mp.flat_id is not null)) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'informational: tariff-billed months, published carry-forwards and manual common-water estimates', 'INFO',
         'tariff_months=' || (select count(*) from tsnap) || ' carry_forwards=' || (select count(*) from public.biz_water_gap_carryforwards) || ' estimates=' || (select count(*) from public.biz_water_common_estimates)
)
select 0 as seq, 'OVERALL: water extensions reconciliation' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
