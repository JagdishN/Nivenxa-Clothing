-- @@ fnd_tables
select string_agg(table_name, ' ' order by table_name) from information_schema.tables where table_schema='public' and table_name like 'fnd\_%' and table_type='BASE TABLE'
-- @@ roles
select 1
-- @@ role_enum
select e.enumlabel from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname ilike '%role%' or t.typname ilike '%relationship%' order by t.typname, e.enumsortorder
-- @@ flats
select * from public.living_flats order by apartment_id
-- @@ ledger_counts
select apartment_id, count(*) from public.fnd_ledger_entries group by 1
-- @@ activation
select apartment_id, activated_at::text, opening_batch_id from public.biz_apartment_activations
-- @@ mgmt_role_check
select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid='public.fnd_management_roles'::regclass and c.contype='c'
-- @@ relationships
select * from public.fnd_flat_relationships limit 20
-- @@ settings
select apartment_id, effective_from::text from public.fnd_apartment_settings
