-- @@ lifecycle
select a.id::text, public.biz_i_lifecycle(a.id) lifecycle, (select string_agg(source,',') from public.biz_earlier_record_marks m where m.apartment_id=a.id) marks, (select count(*) from public.biz_apartment_activations x where x.apartment_id=a.id)::int activations from public.living_apartments a order by 1
-- @@ history_new
select package_key, file_name, sha256, status, approval_ref, started_at::text, finished_at::text from nivenxa_ops.migration_history order by started_at desc limit 2
-- @@ history_count
select count(*)::int entries, count(*) filter (where status='committed')::int committed from nivenxa_ops.migration_history
-- @@ object_counts
select (select count(*) from pg_proc where pronamespace='public'::regnamespace)::int functions, (select count(*) from pg_policies where schemaname='public')::int policies, (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and not t.tgisinternal)::int triggers, (select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r')::int tables, (select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='v')::int views, (select count(*) from pg_indexes where schemaname='public')::int indexes
-- @@ guards
select tgname, count(*)::int n, count(*) filter (where tgenabled='O')::int enabled from pg_trigger where not tgisinternal and tgname in ('biz_activation_guard','biz_lifecycle_guard','living_lifecycle_guard','biz_opening_lifecycle_guard','living_lifecycle_mark') group by 1 order by 1
-- @@ recon_def
select sha256, label from public.biz_recon_definitions

-- @@ policy_fingerprint
select count(*)::int policies, count(*) filter (where not p.polpermissive)::int restrictive, md5(string_agg(c.relname||'.'||p.polname||':'||p.polcmd::text||':'||array_to_string(array(select rolname from pg_roles r where r.oid = any(p.polroles) order by 1),','), '|' order by c.relname, p.polname)) fp, (select md5(string_agg(c2.relname||':'||coalesce(array_to_string(c2.reloptions,','),''), '|' order by c2.relname)) from pg_class c2 where c2.relnamespace='public'::regnamespace and c2.relkind='v') view_opts from pg_policy p join pg_class c on c.oid=p.polrelid where c.relnamespace='public'::regnamespace

-- @@ definition_hash
select md5(string_agg(x, '|' order by x)) h, count(*)::int n from (select 'P:'||c.relname||'.'||p.polname||':'||coalesce(pg_get_expr(p.polqual,p.polrelid),'')||':'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'') x from pg_policy p join pg_class c on c.oid=p.polrelid where c.relnamespace='public'::regnamespace union all select 'V:'||c.relname||':'||pg_get_viewdef(c.oid)||':'||coalesce(array_to_string(c.reloptions,','),'') from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='v') s

-- @@ r46_helpers
select proname, pg_get_userbyid(proowner) owner, prosecdef, md5(prosrc) body from pg_proc where pronamespace='public'::regnamespace and proname in ('fnd_managed_apartment_ids','fnd_posting_apartment_ids','fnd_admin_apartment_ids','fnd_member_apartment_ids','fnd_my_flats') order by 1
