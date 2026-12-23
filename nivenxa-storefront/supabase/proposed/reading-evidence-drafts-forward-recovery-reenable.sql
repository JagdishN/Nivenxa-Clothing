-- LIVING READING EVIDENCE (PHOTOGRAPHS), EXTRACTED ITEMS AND SHARED READING DRAFTS (package 6n, 20261228): RE-ENABLE after reading-evidence-drafts-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_reading_photos') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_reading_drafts', 'public.biz_reading_photo_events', 'public.biz_reading_photo_items', 'public.biz_reading_photos'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_extraction_usage', 'public.biz_v_reading_drafts', 'public.biz_v_reading_photo_events', 'public.biz_v_reading_photo_items', 'public.biz_v_reading_photos'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_reading_draft_discard(uuid,date,integer)', 'public.biz_reading_draft_save(uuid,date,jsonb,integer)', 'public.biz_reading_photo_access(text,boolean)', 'public.biz_reading_photo_failed(uuid,text,text,integer,integer,bigint)', 'public.biz_reading_photo_mark_uploaded(uuid)', 'public.biz_reading_photo_record(uuid,jsonb,text,text,integer,integer,bigint)', 'public.biz_reading_photo_register(uuid,date,text,text,text,bigint,text)', 'public.biz_reading_photo_reject_item(uuid,text)', 'public.biz_reading_photo_retry(uuid)', 'public.biz_water_bulk_confirm(uuid,date,jsonb,boolean)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
