-- LIVING APARTMENT-LOCAL DATES (package 7q, 20261231999920, DT-01 and DT-02): TURNS THE EMERGENCY SWITCH BACK (see local-dates-forward-recovery.sql): every apartment's day is worked out from its own zone again. Idempotent; one transaction.
begin;
do $$ begin if to_regprocedure('public.fnd_i_zone(uuid, timestamptz)') is null then raise exception 'the package is not installed'; end if; end $$;
create or replace function public.fnd_i_zone(p_apartment uuid, p_at timestamptz, out tz text, out problem text) returns record language plpgsql stable security definer set search_path = '' as $$
declare s record; v_first text; v text;
begin
  for s in select x.effective_from, x.timezone from public.fnd_apartment_settings x where x.apartment_id = p_apartment order by x.effective_from desc loop
    begin
      if s.effective_from <= (p_at at time zone s.timezone)::date then tz := s.timezone; return; end if;   -- the setting in force on the apartment's OWN day
    exception when invalid_parameter_value then problem := 'the time zone recorded for this apartment is not valid: correct its regional settings first'; return; end;
    v_first := s.timezone;
  end loop;
  if v_first is not null then tz := v_first; return; end if;   -- configured, but only from a later day: the zone is known all the same
  select t.timezone into v from public.fnd_audit_events e join public.fnd_regional_templates t on t.code = e.detail ->> 'template'
   where e.apartment_id = p_apartment and e.action in ('regional_template_applied', 'initial_settings_applied') order by e.at desc, e.id desc limit 1;
  if v is null then problem := 'this apartment has no time zone yet: complete its regional settings first'; return; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v) then problem := 'the time zone recorded for this apartment is not valid: correct its regional settings first'; return; end if;
  tz := v;
end $$;
-- with package 7t (RV-17) the zone is checked without the slow list of all zones: the same answer, put back in that form
do $$ begin
  if to_regprocedure('public.fnd_i_known_zone(text)') is not null then
    execute replace(pg_get_functiondef('public.fnd_i_zone(uuid,timestamptz)'::regprocedure), 'not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v)', 'not public.fnd_i_known_zone(v)'); end if;
end $$;
commit;
