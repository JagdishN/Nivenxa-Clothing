-- LIVING BILL BASIS AND TANKER RATES (package 7s, 20261231999940): TURNS THE EMERGENCY SWITCH BACK (see bill-basis-tanker-rates-forward-recovery.sql): the three refusals again. Nothing recorded meanwhile is changed. Idempotent; one transaction.
begin;
do $$ begin if to_regclass('public.living_period_bill_basis') is null then raise exception 'the package is not installed'; end if; end $$;
alter table public.living_maintenance_months enable trigger living_records_rates;
alter table public.living_tanker_rates enable trigger living_records_guard;
alter table public.living_tanker_rates enable trigger living_tanker_rates_by_function;
commit;
