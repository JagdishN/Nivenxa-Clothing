-- LIVING APARTMENT-LOCAL DATES (package 7q, 20261231999920, DT-01 and DT-02): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- Use it only when the day worked out from the apartment's zone is suspected of being wrong. One function is replaced: from then on EVERY apartment's day is the UTC day, as before 7q, including its
-- known effect (in India, yesterday's date until 05:30). This is a deliberate, visible decision of the operator, never something the system does by itself: the cumulative verification reports it as
-- FAIL until the switch is turned back with local-dates-forward-recovery-reenable.sql. It changes no record. Idempotent; one transaction.
begin;
do $$ begin if to_regprocedure('public.fnd_i_zone(uuid, timestamptz)') is null then raise exception 'the package is not installed'; end if; end $$;
create or replace function public.fnd_i_zone(p_apartment uuid, p_at timestamptz, out tz text, out problem text) returns record language plpgsql stable security definer set search_path = '' as $$
begin
  tz := 'UTC';   -- EMERGENCY SWITCH (local-dates-forward-recovery.sql): the UTC day for every apartment
end $$;
commit;
