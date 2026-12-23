-- LIVING WHOLE MONTHS, SAFE UNDO, RECEIPT NUMBERS (package 7t, 20261231999950): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- Use it if something in 7t is suspected of being wrong. It does NOT bring the earlier functions back: they could make an advance negative, repeat a receipt number and leave the month of the water open. Instead it
-- PAUSES the changes this package is about, for signed-in people, with a clear message: billing periods (start, extend, publish, costs), dues and advances, transfers, payments of the earlier screens, and water
-- settings. Everything can still be read; meter readings, water costs, expenses and the new financial system are not paused. Nothing recorded is changed, and everything recorded since 7t stays valid.
-- Afterwards: correct the cause with a new forward package, then run whole-months-safe-undo-forward-recovery-reenable.sql. The cumulative verification reports FAIL while the pause is on. Idempotent; one transaction.
begin;
do $$ begin if to_regclass('public.living_period_extensions') is null then raise exception 'the package is not installed'; end if; end $$;
alter table public.living_maintenance_months enable trigger living_hold;
alter table public.living_flat_ledger enable trigger living_hold;
alter table public.living_advance_transfers enable trigger living_hold;
alter table public.living_payments enable trigger living_hold;
alter table public.living_slab_configs enable trigger living_hold;
commit;
