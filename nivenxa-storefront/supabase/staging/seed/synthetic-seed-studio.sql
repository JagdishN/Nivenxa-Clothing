-- SYNTHETIC SEED, Studio part. Runs only if the Studio launch-notification table exists (it is created by
-- supabase/migrations/20261022090300_studio_launch_notifications.sql, which is NOT in production as of 3 Dec 2026).
-- Every address is on the reserved .test domain and cannot receive mail.
do $$
begin
  if to_regclass('public.studio_launch_notifications') is null then
    raise notice 'studio_launch_notifications does not exist on this database: Studio seed skipped';
    return;
  end if;
  insert into public.studio_launch_notifications (email, product_id)
    select v.email, v.product_id from (values ('studio.notify1@nivenxa-staging.test', 'synthetic-product-1'), ('studio.notify2@nivenxa-staging.test', 'synthetic-product-1')) v(email, product_id)
    where not exists (select 1 from public.studio_launch_notifications s where s.email = v.email and s.product_id = v.product_id);
end $$;
