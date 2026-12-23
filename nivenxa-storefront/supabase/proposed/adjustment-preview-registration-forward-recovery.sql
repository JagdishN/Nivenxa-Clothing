-- LIVING ADJUSTMENT PREVIEW AND REGISTRATION (package 7h, 20261231990000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231990000_living_adjustment_preview_registration.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 2 client function(s) from signed-in users: confirmed publication and one-step registration. It deletes nothing. The preview stays (it changes nothing); publication still works through biz_publish_month, and registration through living_create_apartment plus Getting started.
-- To resume: adjustment-preview-registration-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regprocedure('public.biz_publish_month_checked(uuid,date,text,text)') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_publish_month_checked(uuid,date,text,text)', 'public.living_register_apartment(text,text,text,text,integer,text[])']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
