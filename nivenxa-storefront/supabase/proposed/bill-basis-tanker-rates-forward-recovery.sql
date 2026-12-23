-- LIVING BILL BASIS AND TANKER RATES (package 7s, 20261231999940): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- Use it only if 7s stops people from publishing a bill or saving tanker rates. It turns off the three refusals (rates missing at publication, rates of a closed month, direct writing of a rate line). What was kept
-- about past months, the states of the rates and the saving function stay. The cumulative verification reports the switch as FAIL until bill-basis-tanker-rates-forward-recovery-reenable.sql is run. Idempotent; one transaction.
begin;
do $$ begin if to_regclass('public.living_period_bill_basis') is null then raise exception 'the package is not installed'; end if; end $$;
alter table public.living_maintenance_months disable trigger living_records_rates;
alter table public.living_tanker_rates disable trigger living_records_guard;
alter table public.living_tanker_rates disable trigger living_tanker_rates_by_function;
commit;
