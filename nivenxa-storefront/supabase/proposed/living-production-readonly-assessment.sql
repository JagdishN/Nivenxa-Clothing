-- NIVENXA LIVING: PRODUCTION READ-ONLY ASSESSMENT (15 Dec 2026). Scope approved by the owner: Living schema metadata, Living migration history, L1 prerequisites,
-- Living RLS policies, grants and function execution privileges, the shared Living list structures, apartment record counts and aggregate Living record counts.
-- Run ONLY through scripts/ops/production-readonly-run.cjs (hash-pinned, strict TLS, BEGIN READ ONLY, target identity verified, always rolled back).
-- ONE SELECT. It returns catalogue facts, COUNTS, apartment identifiers and dates. It returns NO name, address, contact, note, amount, reading, document
-- content or individual financial transaction. It reads no Chess or tournament table. Function bodies are compared by md5 only.
-- Every row: section, item, detail (jsonb).
with lt as (
  select c.oid, c.relname as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname ~ '^living_'
),
legacy(t) as (select unnest(array['living_advance_transfers','living_apartments','living_bill_documents','living_event_categories','living_event_collections','living_event_expenses',
    'living_events','living_expense_categories','living_expenses','living_financial_statements','living_flat_claims','living_flat_ledger','living_flats',
    'living_inventory_categories','living_inventory_items','living_inventory_units','living_maintenance_months','living_meetings','living_memberships','living_notices',
    'living_payments','living_pending_items','living_reimbursement_settlements','living_requests','living_service_providers','living_service_types','living_slab_configs',
    'living_tanker_rates','living_water_bill_snapshots','living_water_readings','living_water_supply_costs'])),
shared(t) as (select unnest(array['living_event_categories','living_inventory_categories','living_inventory_units','living_service_types'])),
-- Reference body hashes (CR-stripped md5), computed locally on 15 Dec 2026 from the production-state baseline and from the proposed packages.
fref(sig, legacy_md5, patched_md5, package) as (values
  ('living_raise_dispute(uuid,text)', '5d01c198f2d8574893410e0ccede14b8', 'eb81b364780ce1d7f1fe8d533ebac998', 'NXP-018'),
  ('living_set_reading_note(uuid,text)', '6bc7185cb55663abb64ea0fb07da67f0', '07a5a38d56667b33699a8ce036605ff5', 'NXP-018'),
  ('living_approve_claim(uuid)', 'f878b1902edde5ab88c386e4ad20f1fb', '022106268c9848d3c67de25e0bfc15ac', 'NXP-020..023'),
  ('living_reject_claim(uuid)', '152c4a0d7e770c76ec30e0fffb9dd705', '0612dd76aec8fe775a259f6c5ecc31ef', 'NXP-020..023'),
  ('living_resolve_dispute(uuid,text,text)', 'f3b4479a13127790c27ecd4b8e7c3e38', '0d7af045178273f064e3427af1bb1a38', 'NXP-020..023'),
  ('living_record_consent(text)', '00268bbe10fd065e079a45a2d4e1ffb6', '2fab3016b0be4fd676d61b7d9225abb7', 'NXP-020..023'),
  ('living_apartment_has_members(uuid)', 'c4f440f6747e6b5b9702c11d5b9d36d3', null, 'L1 (privileges only)'),
  ('living_auto_claim_by_contact()', 'b691daa8fcb7a938e161e3603c13b5b3', null, 'L1 (privileges only)'),
  ('living_create_apartment(text,text,text,text)', 'c1731ee67f6c58df5d6846f0cdfaf7cc', null, 'L1 (privileges only)'),
  ('living_create_apartment(text,text,text,text,integer)', '2250e986d60de2fa3515352ce56af0fc', null, 'L1 (privileges only)'),
  ('living_enforce_admin_cap()', '8b16ea162a23d88e5a95b0221fc9ebc2', null, 'L1 (privileges only)'),
  ('living_generate_join_code()', '953feb2dacdc9a7d880e63ea7af18706', null, 'L1 (privileges only)'),
  ('living_join_apartment(text,text)', '8b7d64124cb4888c0cad23d7c9490df2', null, 'L1 (privileges only)'),
  ('living_my_apartment_id()', '068f4a1a468896c2972ee18571fe69c1', null, 'policy helper'),
  ('living_my_role()', '50c4e58e16b348bca8f422a28fff8c4a', null, 'policy helper'),
  ('living_owner_flat_id()', 'bdaf737c9052f45f9baa16ae2c2f18a0', null, 'policy helper')
),
fn as (
  select p.oid, p.oid::regprocedure::text as sig, p.prosecdef as sd, coalesce(array_to_string(p.proconfig, ' '), '') as cfg,
         md5(replace(p.prosrc, chr(13), '')) as m, length(replace(p.prosrc, chr(13), ''))::int as l
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^living_'
),
counts(t, n) as (
            select 'living_advance_transfers', count(*) from public.living_advance_transfers
  union all select 'living_apartments', count(*) from public.living_apartments
  union all select 'living_bill_documents', count(*) from public.living_bill_documents
  union all select 'living_event_categories', count(*) from public.living_event_categories
  union all select 'living_event_collections', count(*) from public.living_event_collections
  union all select 'living_event_expenses', count(*) from public.living_event_expenses
  union all select 'living_events', count(*) from public.living_events
  union all select 'living_expense_categories', count(*) from public.living_expense_categories
  union all select 'living_expenses', count(*) from public.living_expenses
  union all select 'living_financial_statements', count(*) from public.living_financial_statements
  union all select 'living_flat_claims', count(*) from public.living_flat_claims
  union all select 'living_flat_ledger', count(*) from public.living_flat_ledger
  union all select 'living_flats', count(*) from public.living_flats
  union all select 'living_inventory_categories', count(*) from public.living_inventory_categories
  union all select 'living_inventory_items', count(*) from public.living_inventory_items
  union all select 'living_inventory_units', count(*) from public.living_inventory_units
  union all select 'living_maintenance_months', count(*) from public.living_maintenance_months
  union all select 'living_meetings', count(*) from public.living_meetings
  union all select 'living_memberships', count(*) from public.living_memberships
  union all select 'living_notices', count(*) from public.living_notices
  union all select 'living_payments', count(*) from public.living_payments
  union all select 'living_pending_items', count(*) from public.living_pending_items
  union all select 'living_reimbursement_settlements', count(*) from public.living_reimbursement_settlements
  union all select 'living_requests', count(*) from public.living_requests
  union all select 'living_service_providers', count(*) from public.living_service_providers
  union all select 'living_service_types', count(*) from public.living_service_types
  union all select 'living_slab_configs', count(*) from public.living_slab_configs
  union all select 'living_tanker_rates', count(*) from public.living_tanker_rates
  union all select 'living_water_bill_snapshots', count(*) from public.living_water_bill_snapshots
  union all select 'living_water_readings', count(*) from public.living_water_readings
  union all select 'living_water_supply_costs', count(*) from public.living_water_supply_costs
),
-- Per-apartment activity: (apartment, table, created_at) for every apartment-scoped table with a creation time.
act(a, t, at) as (
            select apartment_id, 'advance_transfers', created_at from public.living_advance_transfers
  union all select apartment_id, 'bill_documents', created_at from public.living_bill_documents
  union all select apartment_id, 'event_collections', created_at from public.living_event_collections
  union all select apartment_id, 'event_expenses', created_at from public.living_event_expenses
  union all select apartment_id, 'events', created_at from public.living_events
  union all select apartment_id, 'expense_categories', created_at from public.living_expense_categories
  union all select apartment_id, 'expenses', created_at from public.living_expenses
  union all select apartment_id, 'financial_statements', published_at from public.living_financial_statements
  union all select apartment_id, 'flat_claims', requested_at from public.living_flat_claims
  union all select apartment_id, 'flat_ledger', created_at from public.living_flat_ledger
  union all select apartment_id, 'flats', created_at from public.living_flats
  union all select apartment_id, 'inventory_items', created_at from public.living_inventory_items
  union all select apartment_id, 'maintenance_months', created_at from public.living_maintenance_months
  union all select apartment_id, 'meetings', created_at from public.living_meetings
  union all select apartment_id, 'memberships', created_at from public.living_memberships
  union all select apartment_id, 'notices', created_at from public.living_notices
  union all select apartment_id, 'payments', created_at from public.living_payments
  union all select apartment_id, 'pending_items', created_at from public.living_pending_items
  union all select apartment_id, 'reimbursement_settlements', created_at from public.living_reimbursement_settlements
  union all select apartment_id, 'requests', created_at from public.living_requests
  union all select apartment_id, 'service_providers', created_at from public.living_service_providers
  union all select apartment_id, 'slab_configs', created_at from public.living_slab_configs
  union all select apartment_id, 'tanker_rates', created_at from public.living_tanker_rates
  union all select apartment_id, 'water_bill_snapshots', created_at from public.living_water_bill_snapshots
  union all select apartment_id, 'water_readings', created_at from public.living_water_readings
  union all select apartment_id, 'water_supply_costs', created_at from public.living_water_supply_costs
),
-- Shared-list entries with the apartments their creator belongs to (no names returned).
sl(t, id, created_by) as (
            select 'living_event_categories', id, created_by from public.living_event_categories
  union all select 'living_inventory_categories', id, created_by from public.living_inventory_categories
  union all select 'living_inventory_units', id, created_by from public.living_inventory_units
  union all select 'living_service_types', id, created_by from public.living_service_types
),
slm as (
  select sl.t, sl.id, sl.created_by, (select count(distinct m.apartment_id) from public.living_memberships m where m.user_id = sl.created_by) as apts
    from sl
),
out(section, item, detail) as (
  -- 1. identity and scope
  select '01 identity', 'server', jsonb_build_object('database', current_database(), 'role', current_user, 'server_version', current_setting('server_version'),
      'transaction_read_only', current_setting('transaction_read_only'), 'timezone', current_setting('TimeZone'), 'read_at_utc', now(),
      'public_base_tables', (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')),
      'living_tables', (select count(*) from lt), 'legacy_tables_expected', 31, 'legacy_tables_present', (select count(*) from legacy l join lt on lt.t = l.t),
      'other_living_named_tables', coalesce((select jsonb_agg(lt.t order by lt.t) from lt where lt.t not in (select t from legacy)), '[]'::jsonb),
      'new_module_tables_biz_fnd', (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname ~ '^(biz|fnd)_'))
  -- 2. migration history (production has had none; reported, not assumed)
  union all select '02 migration history', 'history stores', jsonb_build_object(
      'supabase_migrations_schema', to_regnamespace('supabase_migrations') is not null,
      'supabase_migrations_table', to_regclass('supabase_migrations.schema_migrations') is not null,
      'nivenxa_ops_schema', to_regnamespace('nivenxa_ops') is not null,
      'nivenxa_ops_history_table', to_regclass('nivenxa_ops.migration_history') is not null)
  union all select '02 migration history', 'supabase_migrations rows', case when to_regclass('supabase_migrations.schema_migrations') is not null
      then to_jsonb(query_to_xml('select version, name from supabase_migrations.schema_migrations order by version', false, true, '')::text) else 'null'::jsonb end
  union all select '02 migration history', 'nivenxa_ops rows', case when to_regclass('nivenxa_ops.migration_history') is not null
      then to_jsonb(query_to_xml('select file_name, left(sha256, 16) as sha16, status, target, started_at from nivenxa_ops.migration_history order by started_at', false, true, '')::text) else 'null'::jsonb end
  -- 3. Living tables: protection, grants, size
  union all select '03 living tables', lt.t, jsonb_build_object(
      'rls', c.relrowsecurity, 'force_rls', c.relforcerowsecurity, 'owner', pg_get_userbyid(c.relowner),
      'policies', (select count(*) from pg_policy p where p.polrelid = lt.oid),
      'anon', coalesce((select string_agg(g.privilege_type, ',' order by g.privilege_type) from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = lt.t and g.grantee = 'anon'), ''),
      'authenticated', coalesce((select string_agg(g.privilege_type, ',' order by g.privilege_type) from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = lt.t and g.grantee = 'authenticated'), ''),
      'public', coalesce((select string_agg(g.privilege_type, ',' order by g.privilege_type) from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = lt.t and g.grantee = 'PUBLIC'), ''),
      'column_grants_anon_auth', (select count(*) from information_schema.column_privileges cp where cp.table_schema = 'public' and cp.table_name = lt.t and cp.grantee in ('anon', 'authenticated')
          and (cp.table_name, cp.grantee, cp.privilege_type) not in (select g.table_name, g.grantee, g.privilege_type from information_schema.role_table_grants g where g.table_schema = 'public')),
      'columns', (select count(*) from pg_attribute a where a.attrelid = lt.oid and a.attnum > 0 and not a.attisdropped),
      'rows', (select n from counts where counts.t = lt.t))
    from lt join pg_class c on c.oid = lt.oid
  -- 4. Living columns (structure only)
  union all select '04 living columns', lt.t, (select jsonb_agg(jsonb_build_array(a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)) order by a.attnum)
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = lt.oid and a.attnum > 0 and not a.attisdropped) from lt
  -- 5. Living policies (full condition text) and the Living-related storage policies
  union all select '05 living policies', c.relname || '.' || p.polname, jsonb_build_object('cmd', case p.polcmd when 'r' then 'select' when 'a' then 'add' when 'w' then 'change' when 'd' then 'remove' else 'all' end,
      'permissive', p.polpermissive, 'roles', coalesce((select string_agg(r.rolname, ',' order by r.rolname) from pg_roles r where r.oid = any (p.polroles)), 'public'),
      'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid))
    from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'public'::regnamespace and c.relname ~ '^living_'
  union all select '05 storage policies (Living)', p.polname, jsonb_build_object('cmd', case p.polcmd when 'r' then 'select' when 'a' then 'add' when 'w' then 'change' when 'd' then 'remove' else 'all' end,
      'roles', coalesce((select string_agg(r.rolname, ',' order by r.rolname) from pg_roles r where r.oid = any (p.polroles)), 'public'),
      'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid))
    from pg_policy p where p.polrelid = to_regclass('storage.objects')
      and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') ~ '(living|expense-receipts)'
  -- 6. Living functions: execution privileges and body identity
  union all select '06 living functions', fn.sig, jsonb_build_object('definer_rights', fn.sd, 'config', fn.cfg, 'md5', fn.m, 'length', fn.l,
      'anon', has_function_privilege('anon', fn.oid, 'execute'), 'authenticated', has_function_privilege('authenticated', fn.oid, 'execute'),
      'public', exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where p.oid = fn.oid and x.grantee = 0 and x.privilege_type = 'EXECUTE'),
      'reference', coalesce((select fref.package from fref where fref.sig = fn.sig), 'not in the reference list'),
      'body_state', coalesce((select case when fn.m = fref.legacy_md5 then 'legacy body' when fn.m = fref.patched_md5 then 'patched body' else 'unknown body' end from fref where fref.sig = fn.sig), 'not compared'))
    from fn
  union all select '06 living functions', 'reference functions missing', coalesce((select jsonb_agg(fref.sig) from fref where fref.sig not in (select sig from fn)), '[]'::jsonb)
  -- 7. triggers on Living tables
  union all select '07 living triggers', c.relname || '.' || t.tgname, jsonb_build_object('function', p.proname, 'enabled', t.tgenabled)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and c.relnamespace = 'public'::regnamespace and c.relname ~ '^living_'
  -- 8. L1 preconditions, exactly as the L1 package checks them
  union all select '08 L1 preconditions', 'summary', jsonb_build_object(
      'postgres_17_or_later', current_setting('server_version_num')::int >= 170000,
      'legacy_tables_present', (select count(*) from legacy where to_regclass('public.' || legacy.t) is not null),
      'legacy_tables_with_rls', (select count(*) from legacy join pg_class c on c.oid = to_regclass('public.' || legacy.t) where c.relrowsecurity),
      'required_functions_missing', coalesce((select jsonb_agg(s) from unnest(array['public.living_create_apartment(text,text,text,text)','public.living_join_apartment(text,text)',
          'public.living_auto_claim_by_contact()','public.living_apartment_has_members(uuid)','public.living_generate_join_code()','public.living_enforce_admin_cap()',
          'public.living_my_apartment_id()','public.living_my_role()','public.living_owner_flat_id()']) s where to_regprocedure(s) is null), '[]'::jsonb))
  union all select '08 L1 preconditions', 'shared list ' || shared.t, jsonb_build_object(
      'legacy_write_policy', (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p where p.polrelid = to_regclass('public.' || shared.t) and p.polname = shared.t || '_write'),
      'legacy_write_policy_is_known_rule', coalesce((select pg_get_expr(p.polqual, p.polrelid) = '(living_my_role() = ANY (ARRAY[''admin''::text, ''treasurer''::text]))'
          from pg_policy p where p.polrelid = to_regclass('public.' || shared.t) and p.polname = shared.t || '_write'), false),
      'hardened_policies_present', (select count(*) from pg_policy p where p.polrelid = to_regclass('public.' || shared.t) and p.polname in (shared.t || '_add', shared.t || '_change', shared.t || '_remove')),
      'all_policy_names', (select jsonb_agg(p.polname order by p.polname) from pg_policy p where p.polrelid = to_regclass('public.' || shared.t)))
    from shared
  -- 9. shared list structure and ownership (counts only)
  union all select '09 shared lists', slm.t, jsonb_build_object('entries', count(*), 'creator_missing', count(*) filter (where slm.created_by is null),
      'creator_in_no_apartment', count(*) filter (where slm.created_by is not null and slm.apts = 0), 'creator_in_one_apartment', count(*) filter (where slm.apts = 1),
      'creator_in_several_apartments', count(*) filter (where slm.apts > 1),
      'creator_without_sign_in_account', count(*) filter (where slm.created_by is not null and not exists (select 1 from auth.users u where u.id = slm.created_by)))
    from slm group by slm.t
  union all select '09 shared lists', 'entries by creating apartment', coalesce((select jsonb_agg(jsonb_build_object('apartment_id', x.a, 'entries', x.n) order by x.n desc) from (
      select m.apartment_id as a, count(distinct slm.t || slm.id::text) as n from slm join public.living_memberships m on m.user_id = slm.created_by group by m.apartment_id) x), '[]'::jsonb)
  -- 10. every apartment record: identity, dates and per-table counts (no name, address or contact)
  union all select '10 apartments', a.id::text, jsonb_build_object('created_at', a.created_at,
      'flats', (select count(*) from public.living_flats f where f.apartment_id = a.id),
      'members_by_role', coalesce((select jsonb_object_agg(r.role, r.n) from (select m.role, count(*) as n from public.living_memberships m where m.apartment_id = a.id group by m.role) r), '{}'::jsonb),
      'maintenance_months_by_status', coalesce((select jsonb_object_agg(r.status, r.n) from (select mm.status, count(*) as n from public.living_maintenance_months mm where mm.apartment_id = a.id group by mm.status) r), '{}'::jsonb),
      'first_month', (select min(mm.month) from public.living_maintenance_months mm where mm.apartment_id = a.id),
      'last_month', (select max(mm.month) from public.living_maintenance_months mm where mm.apartment_id = a.id),
      'records_by_table', coalesce((select jsonb_object_agg(r.t, r.n) from (select act.t, count(*) as n from act where act.a = a.id group by act.t) r), '{}'::jsonb),
      'last_record_created_at', (select max(act.at) from act where act.a = a.id),
      'records_last_30_days', (select count(*) from act where act.a = a.id and act.at > now() - interval '30 days'),
      'records_last_180_days', (select count(*) from act where act.a = a.id and act.at > now() - interval '180 days'))
    from public.living_apartments a
  union all select '10 apartments', 'records without a known apartment', jsonb_build_object(
      'rows_whose_apartment_is_missing', (select count(*) from act where not exists (select 1 from public.living_apartments a where a.id = act.a)))
  -- 11. sign-in linkage of members (counts only)
  union all select '11 member accounts', 'linkage', jsonb_build_object('memberships', (select count(*) from public.living_memberships),
      'distinct_member_accounts', (select count(distinct user_id) from public.living_memberships),
      'members_in_several_apartments', (select count(*) from (select user_id from public.living_memberships group by user_id having count(distinct apartment_id) > 1) x),
      'memberships_without_sign_in_account', (select count(*) from public.living_memberships m where not exists (select 1 from auth.users u where u.id = m.user_id)))
  -- 12. Living documents in storage (counts only; no object is opened)
  union all select '12 living storage', b.id, jsonb_build_object('public', b.public, 'objects', (select count(*) from storage.objects o where o.bucket_id = b.id),
      'top_level_folders', (select count(distinct split_part(o.name, '/', 1)) from storage.objects o where o.bucket_id = b.id),
      'bytes', (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o where o.bucket_id = b.id))
    from storage.buckets b where b.id in ('living-documents', 'expense-receipts')
  -- 13. platform defaults that decide the privileges of new tables and functions
  union all select '13 platform defaults', 'default privileges', coalesce((select jsonb_agg(jsonb_build_array(pg_get_userbyid(d.defaclrole), coalesce(n.nspname, '(all)'), d.defaclobjtype, d.defaclacl::text))
      from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace), '[]'::jsonb)
  union all select '13 platform defaults', 'event triggers', coalesce((select jsonb_agg(jsonb_build_array(e.evtname, e.evtevent, e.evtenabled, p.proname)) from pg_event_trigger e join pg_proc p on p.oid = e.evtfoid), '[]'::jsonb)
  union all select '13 platform defaults', 'extensions', coalesce((select jsonb_agg(jsonb_build_array(e.extname, e.extversion) order by e.extname) from pg_extension e), '[]'::jsonb)
)
select section, item, detail from out order by section, item
