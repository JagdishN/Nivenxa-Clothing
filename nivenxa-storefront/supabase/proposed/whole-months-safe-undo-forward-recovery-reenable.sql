-- LIVING WHOLE MONTHS, SAFE UNDO, RECEIPT NUMBERS (package 7t, 20261231999950): ENDS THE PAUSE (see whole-months-safe-undo-forward-recovery.sql). Nothing recorded is changed. Idempotent; one transaction.
begin;
do $$ begin if to_regclass('public.living_period_extensions') is null then raise exception 'the package is not installed'; end if; end $$;
alter table public.living_maintenance_months disable trigger living_hold;
alter table public.living_flat_ledger disable trigger living_hold;
alter table public.living_advance_transfers disable trigger living_hold;
alter table public.living_payments disable trigger living_hold;
alter table public.living_slab_configs disable trigger living_hold;
commit;
