-- LIVING INITIAL SETTINGS, APARTMENT LIFECYCLE AND ACTIVATION (package 7k, 20261231999500): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo).
-- It REVOKES EXECUTE on the three new client functions (activation, its preview, initial settings): no apartment can be activated and no historical first setting can be made while a defect is examined.
-- It deliberately leaves every lifecycle GUARD in place: switching a guard off would let a migrating apartment post ordinary transactions or let an active one write its earlier records. It deletes nothing and
-- changes no record; an activation already made stays. A defect in a guard itself needs a corrected migration, approved separately. To resume: lifecycle-activation-forward-recovery-reenable.sql. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_apartment_activations') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_activate_apartment(uuid,text,boolean)', 'public.biz_activation_preview(uuid)', 'public.fnd_apply_initial_settings(uuid,text,date,date,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', s);
  end loop;
end $$;
commit;
