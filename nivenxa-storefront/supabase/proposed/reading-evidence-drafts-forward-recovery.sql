-- LIVING READING EVIDENCE (PHOTOGRAPHS), EXTRACTED ITEMS AND SHARED READING DRAFTS (package 6n, 20261228): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261228100000_living_reading_evidence_drafts.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 10 client function(s) and SELECT on its 4 table(s) and 5 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: reading-evidence-drafts-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_reading_photos') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_reading_draft_discard(uuid,date,integer)', 'public.biz_reading_draft_save(uuid,date,jsonb,integer)', 'public.biz_reading_photo_access(text,boolean)', 'public.biz_reading_photo_failed(uuid,text,text,integer,integer,bigint)', 'public.biz_reading_photo_mark_uploaded(uuid)', 'public.biz_reading_photo_record(uuid,jsonb,text,text,integer,integer,bigint)', 'public.biz_reading_photo_register(uuid,date,text,text,text,bigint,text)', 'public.biz_reading_photo_reject_item(uuid,text)', 'public.biz_reading_photo_retry(uuid)', 'public.biz_water_bulk_confirm(uuid,date,jsonb,boolean)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_reading_drafts', 'public.biz_reading_photo_events', 'public.biz_reading_photo_items', 'public.biz_reading_photos', 'public.biz_v_extraction_usage', 'public.biz_v_reading_drafts', 'public.biz_v_reading_photo_events', 'public.biz_v_reading_photo_items', 'public.biz_v_reading_photos'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_reading_draft_discard(uuid,date,integer)', 'public.biz_reading_draft_save(uuid,date,jsonb,integer)', 'public.biz_reading_photo_access(text,boolean)', 'public.biz_reading_photo_failed(uuid,text,text,integer,integer,bigint)', 'public.biz_reading_photo_mark_uploaded(uuid)', 'public.biz_reading_photo_record(uuid,jsonb,text,text,integer,integer,bigint)', 'public.biz_reading_photo_register(uuid,date,text,text,text,bigint,text)', 'public.biz_reading_photo_reject_item(uuid,text)', 'public.biz_reading_photo_retry(uuid)', 'public.biz_water_bulk_confirm(uuid,date,jsonb,boolean)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
