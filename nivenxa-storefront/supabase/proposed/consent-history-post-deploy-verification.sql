-- LIVING CONSENT HISTORY (package 7r, 20261231999930): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. Counts only, no names. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if OVERALL is PASS.
-- The behaviour is proved by the DB test living-consent-history-test.
with checks(seq, name, status, detail) as (
  select 10, 'exactly one version is current, and its two English texts have the archived checksums', case when (select count(*) from public.living_legal_versions where is_current) = 1
    and (select count(*) from public.living_legal_documents where (document, language, sha256) in (('privacy_policy', 'en', 'f65918ad4bc1667efd954769103f6e886b7fc26488fd5dfbb8e9ea60257a8cc2'), ('terms_of_use', 'en', '86ea8ac24bdcddaa7b16875505825c3d2d01f644164a1a9f99d57fc386e8cd5d')) and version = '2026-10-22-terms') = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'every consent on a membership is in the history with the same person, date and version', case when not exists (select 1 from public.living_memberships m where m.consent_at is not null and not exists (select 1 from public.living_consents c where c.user_id = m.user_id and c.membership_id = m.id and c.accepted_at = m.consent_at and c.version is not distinct from m.consent_policy_version)) then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'nothing is filled in for copied consents: no language and no text reference', case when not exists (select 1 from public.living_consents where recorded_how = 'carried_over' and (language is not null or terms_document_id is not null or privacy_document_id is not null)) then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'lines cannot be changed or removed: all six guards are on, and nobody has write rights', case when (select count(*) from pg_trigger t where t.tgname in ('living_consents_immutable', 'living_legal_versions_immutable', 'living_legal_documents_immutable', 'living_consents_no_truncate', 'living_legal_versions_no_truncate', 'living_legal_documents_no_truncate') and t.tgenabled = 'O') = 6
    and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['public.living_consents', 'public.living_legal_versions', 'public.living_legal_documents']) t, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p where has_table_privilege(r, t, p)) then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'a person reads only their own consents; visitors read nothing', case when (select count(*) from pg_class c where c.oid in ('public.living_consents'::regclass, 'public.living_legal_versions'::regclass, 'public.living_legal_documents'::regclass) and c.relrowsecurity) = 3
    and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'living_consents') = 1 and exists (select 1 from pg_policies where policyname = 'living_consents_read_own' and cmd = 'SELECT' and qual like '%user_id = %auth.uid()%')
    and not has_table_privilege('anon', 'public.living_consents', 'SELECT') then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'only the consent functions record a consent: signed-in people may call them, visitors may not, and a membership''s consent columns are guarded', case when (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.living_accept_terms(text,text)'), to_regprocedure('public.living_record_consent(text)'), to_regprocedure('public.living_my_current_consent()')) and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')) = 3
    and (select prosrc from pg_proc where oid = to_regprocedure('public.living_accept_terms(text,text)')) like '%is not the current version of the terms%'
    and exists (select 1 from pg_trigger where tgname = 'living_memberships_consent' and tgenabled = 'O') then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'the application can ask for the level of this database', case when public.living_database_level() >= 1 and has_function_privilege('authenticated', 'public.living_database_level()', 'EXECUTE') and not has_function_privilege('anon', 'public.living_database_level()', 'EXECUTE') then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: package 7r post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
