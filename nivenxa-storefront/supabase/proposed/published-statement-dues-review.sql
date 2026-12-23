-- REVIEW LIST FOR RV-01 (document 56). READ-ONLY: one SELECT; not a migration, changes nothing. Lists the published statements whose OUTSTANDING DUES may have been worked out with the wrong month's water:
-- those published after the month had ended and before the next period was started. The other four figures of a statement (opening, collections, expenses, closing) do not depend on water.
-- A listed statement is not necessarily wrong. Published statements are permanent: compare with the bills of that month and decide per statement. Needs package 7q (the apartment's own day; an apartment
-- without settings of its own has the zone of the 'IN' template, as in living_i_today).
select s.apartment_id, m.month as period_start, m.period_end, d.published_on, s.outstanding_dues
  from public.living_financial_statements s join public.living_maintenance_months m on m.id = s.maintenance_month_id
  cross join lateral (select (s.published_at at time zone coalesce((select z.tz from public.fnd_i_zone(m.apartment_id, s.published_at) z), (select t.timezone from public.fnd_regional_templates t where t.code = 'IN')))::date as published_on) d
 where d.published_on > m.period_end
   and not exists (select 1 from public.living_maintenance_months n where n.apartment_id = m.apartment_id and n.month > m.month and n.created_at <= s.published_at)
 order by s.apartment_id, m.month;
