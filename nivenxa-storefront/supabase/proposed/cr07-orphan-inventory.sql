-- CR-07: stored-file reconciliation inventory for NIVENXA Living. READ ONLY: no statement here changes, moves or deletes anything.
-- Not in the migration manifest and never part of a release package. Running it against staging or production needs its own approval (owner instruction:
-- "Any existing orphan-file cleanup requires a separate inventory and approval"). Keep the output with the evidence; it is the input to that decision.
--
-- What it reports, per Living bucket:
--   unreferenced_objects : stored files that no Living record points to (an "orphan"). Counted, with the newest and oldest date and the total size; the paths are
--                          listed in section 2 so each one can be checked by hand. A path starts with the apartment id, so the apartment is visible.
--   missing_objects      : Living records whose file is not in storage (a "dangling" record; for meter evidence this is the gap CR-07 lets a retry complete).
-- Cross-apartment check: every path must start with the apartment id of the record that points to it; section 3 lists any that do not.
--
-- Buckets and the records that refer to them:
--   expense-documents  biz_expense_documents.storage_path, biz_money_entry_documents.storage_path   (no delete policy: evidence, kept)
--   reading-evidence   biz_reading_photos.storage_path (reading photographs, meter fault and replacement evidence)   (no delete policy: evidence, kept)
--   living-documents   living_bill_documents.file_path    (legacy)
--   expense-receipts   living_expenses.receipt_path       (legacy)

with refs as (
  select 'expense-documents'::text as bucket, d.storage_path as path, d.apartment_id::text as apartment from public.biz_expense_documents d
  union all select 'expense-documents', m.storage_path, m.apartment_id::text from public.biz_money_entry_documents m
  union all select 'reading-evidence', p.storage_path, p.apartment_id::text from public.biz_reading_photos p
  union all select 'living-documents', b.file_path, b.apartment_id::text from public.living_bill_documents b
  union all select 'expense-receipts', e.receipt_path, e.apartment_id::text from public.living_expenses e where e.receipt_path is not null
), objs as (
  select o.bucket_id as bucket, o.name as path, o.created_at, coalesce((o.metadata ->> 'size')::bigint, 0) as bytes
    from storage.objects o where o.bucket_id in ('expense-documents', 'reading-evidence', 'living-documents', 'expense-receipts')
)
-- @@ 1-summary
select b.bucket,
       (select count(*) from objs o where o.bucket = b.bucket) as stored_objects,
       (select count(distinct r.path) from refs r where r.bucket = b.bucket) as referenced_paths,
       (select count(*) from objs o where o.bucket = b.bucket and not exists (select 1 from refs r where r.bucket = o.bucket and r.path = o.path)) as unreferenced_objects,
       (select coalesce(sum(o.bytes), 0) from objs o where o.bucket = b.bucket and not exists (select 1 from refs r where r.bucket = o.bucket and r.path = o.path)) as unreferenced_bytes,
       (select min(o.created_at) from objs o where o.bucket = b.bucket and not exists (select 1 from refs r where r.bucket = o.bucket and r.path = o.path)) as oldest_unreferenced,
       (select max(o.created_at) from objs o where o.bucket = b.bucket and not exists (select 1 from refs r where r.bucket = o.bucket and r.path = o.path)) as newest_unreferenced,
       (select count(distinct r.path) from refs r where r.bucket = b.bucket and not exists (select 1 from objs o where o.bucket = r.bucket and o.path = r.path)) as missing_objects
  from (values ('expense-documents'), ('reading-evidence'), ('living-documents'), ('expense-receipts')) as b(bucket)
 order by b.bucket;

-- @@ 2-unreferenced-objects
with refs as (
  select 'expense-documents'::text as bucket, d.storage_path as path from public.biz_expense_documents d
  union all select 'expense-documents', m.storage_path from public.biz_money_entry_documents m
  union all select 'reading-evidence', p.storage_path from public.biz_reading_photos p
  union all select 'living-documents', b.file_path from public.living_bill_documents b
  union all select 'expense-receipts', e.receipt_path from public.living_expenses e where e.receipt_path is not null
)
select o.bucket_id as bucket, o.name as path, o.created_at, (o.metadata ->> 'size')::bigint as bytes
  from storage.objects o
 where o.bucket_id in ('expense-documents', 'reading-evidence', 'living-documents', 'expense-receipts')
   and not exists (select 1 from refs r where r.bucket = o.bucket_id and r.path = o.name)
 order by o.bucket_id, o.created_at;

-- @@ 3-missing-objects-and-isolation
with refs as (
  select 'expense-documents'::text as bucket, 'biz_expense_documents'::text as source, d.id::text as record, d.storage_path as path, d.apartment_id::text as apartment from public.biz_expense_documents d
  union all select 'expense-documents', 'biz_money_entry_documents', m.id::text, m.storage_path, m.apartment_id::text from public.biz_money_entry_documents m
  union all select 'reading-evidence', 'biz_reading_photos:' || p.purpose || ':' || p.status, p.id::text, p.storage_path, p.apartment_id::text from public.biz_reading_photos p
  union all select 'living-documents', 'living_bill_documents', b.id::text, b.file_path, b.apartment_id::text from public.living_bill_documents b
  union all select 'expense-receipts', 'living_expenses', e.id::text, e.receipt_path, e.apartment_id::text from public.living_expenses e where e.receipt_path is not null
)
select r.bucket, r.source, r.record, r.path,
       not exists (select 1 from storage.objects o where o.bucket_id = r.bucket and o.name = r.path) as object_missing,
       split_part(r.path, '/', 1) <> r.apartment as path_outside_apartment
  from refs r
 where not exists (select 1 from storage.objects o where o.bucket_id = r.bucket and o.name = r.path)
    or split_part(r.path, '/', 1) <> r.apartment
 order by r.bucket, r.source, r.record;
