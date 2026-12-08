-- NIVENXA LIVING: EXPENSE ENTRY, SUPPORTING DOCUMENTS AND CORRECTIONS (v1). PROPOSED, NOT APPLIED to any database. A separate release (package 6b). Depends on 20261210 to 20261214; independent of package 6 (water, 20261215) and
-- of package 6a (approval policy, 20261216), but if 6a is installed its replaced functions are NOT touched here. It must be applied AFTER 20261212 and 20261213 (it uses their tables and functions) and it never replaces a function that
-- 6a or a later package replaced (it replaces only biz_add_expense_document, which no other package replaces). Fresh install order: 10, 11, 12, 13, 14, [15 water], 16 (6a), 17 (this). Incremental order is identical; any of 15, 16, 17 may be applied
-- later than the others because none of them redefines another's objects (tested both ways).
-- WHAT IT ADDS
--   1. The recovery plan chosen when an expense is entered: which billing cycle recovery starts in and over how many months (1 = one cycle; spread = 2 to 24). The cycle is validated AGAINST PUBLICATION STATE BY THE DATABASE at save time: a cycle that has been
--      published cannot be chosen; the caller is told (error code NXPUB) and may confirm the next open cycle instead. Published bills are never touched.
--   2. A manager-only view that tells the screen whether the current cycle is published and which cycle comes next, so the screen never asks the administrator.
--   3. Creation of the recovery schedule FROM the plan (the scheduled amounts sum exactly to the expense; the existing schedule function does the apportioning).
--   4. Supporting documents: a private storage bucket, storage policies, a stricter document registration function (type, size, path, count, duplicate checks), removal that is recorded (never a delete) and a document view.
--   5. Correction of a recognised expense: the original is voided (the existing void function reverses its ledger entry; payments and published recovery must be reversed first) and a replacement DRAFT is created, linked to the original, with the reason recorded.
-- NOT CHANGED: any earlier table; any function of an earlier package except biz_add_expense_document (same signature and return type, stricter checks).
do $$
begin
  if to_regclass('public.biz_expenses') is null then raise exception 'the business module migration must be applied first'; end if;
  if to_regprocedure('public.biz_create_recovery_schedule(uuid,jsonb,integer,date,text,uuid[],numeric)') is null then raise exception 'the payment allocation and water migration (20261213) must be applied first'; end if;
  if to_regclass('public.biz_expense_recovery_plans') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables (append-only or function-written; clients can only read) ═══
create table public.biz_expense_recovery_plans (
  expense_id uuid primary key,
  apartment_id uuid not null,
  first_cycle date not null check (first_cycle = date_trunc('month', first_cycle)::date),
  months int not null check (months between 1 and 24),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict
);
create table public.biz_expense_corrections (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  original_expense_id uuid not null unique references public.biz_expenses (id) on delete restrict,
  replacement_expense_id uuid not null unique references public.biz_expenses (id) on delete restrict,
  reason text not null check (length(trim(reason)) between 3 and 500),
  corrected_by uuid not null,
  corrected_at timestamptz not null default now()
);
create table public.biz_expense_document_removals (
  document_id uuid primary key references public.biz_expense_documents (id) on delete restrict,
  apartment_id uuid not null,
  reason text not null check (length(trim(reason)) between 3 and 300),
  removed_by uuid not null,
  removed_at timestamptz not null default now()
);
create trigger biz_corrections_immutable before update or delete on public.biz_expense_corrections for each row execute function public.biz_i_forbid_change();
create trigger biz_doc_removals_immutable before update or delete on public.biz_expense_document_removals for each row execute function public.biz_i_forbid_change();
create trigger biz_plans_no_delete before delete on public.biz_expense_recovery_plans for each row execute function public.biz_i_forbid_change();

-- ═══ 2. Cycle helpers ═══
-- (callable by signed-in members: a view cannot call an internal helper) the first billing month from p_from onward whose regular maintenance period has NOT been published (published, collection or closed all count as published)
create function public.biz_next_open_cycle(p_apartment uuid, p_from date) returns date language plpgsql stable security definer set search_path = '' as $$
declare m date := date_trunc('month', p_from)::date; n int := 0;
begin
  if auth.uid() is null or not public.fnd_is_member(p_apartment) then return null; end if;   -- not an internal helper: views call it as the signed-in user, so it checks membership itself
  while exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month = m and seq = 1 and status in ('published', 'collection', 'closed')) loop
    m := (m + interval '1 month')::date; n := n + 1;
    if n > 120 then raise exception 'no open billing cycle within ten years' using errcode = '55000'; end if;
  end loop;
  return m;
end $$;

-- one row per apartment the caller manages: is the current month's cycle published, and which cycle is the next open one
create view public.biz_v_expense_cycle with (security_barrier = true) as
  select a.id as apartment_id, date_trunc('month', current_date)::date as current_month,
         exists (select 1 from public.biz_maint_periods p where p.apartment_id = a.id and p.period_kind = 'maintenance' and p.month = date_trunc('month', current_date)::date and p.seq = 1 and p.status in ('published', 'collection', 'closed')) as current_published,
         public.biz_next_open_cycle(a.id, (date_trunc('month', current_date) + interval '1 month')::date) as next_month,
         public.biz_next_open_cycle(a.id, date_trunc('month', current_date)::date) as first_open_month
    from public.living_apartments a where public.fnd_is_manager(a.id);

-- ═══ 3. Recovery plan (validated at save time against publication state) ═══
create function public.biz_plan_expense_recovery(p_expense uuid, p_first_cycle date, p_months int default 1, p_confirm_shift boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_first date; v_open date; v_shifted boolean := false; v_months int := coalesce(p_months, 1);
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status in ('rejected', 'voided') then raise exception 'the expense is %', e.status using errcode = '55000'; end if;
  if e.recovery_decision = 'none' then raise exception 'this expense is borne by the apartment; choose recovery from flats first' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_recovery_schedules where expense_id = e.id and status in ('active', 'completed')) then raise exception 'a recovery schedule already exists for this expense' using errcode = '55000'; end if;
  if v_months < 1 or v_months > 24 then raise exception 'the number of months must be a whole number from 2 to 24 (or 1 for a single cycle)' using errcode = '22023'; end if;
  if p_first_cycle is null then raise exception 'the first billing cycle is required' using errcode = '22023'; end if;
  v_first := date_trunc('month', p_first_cycle)::date;
  v_open := public.biz_next_open_cycle(e.apartment_id, v_first);
  if v_open <> v_first then
    if not coalesce(p_confirm_shift, false) then raise exception 'the billing cycle % has already been published; recovery must start in % or later', to_char(v_first, 'YYYY-MM'), to_char(v_open, 'YYYY-MM') using errcode = 'NXPUB'; end if;
    v_first := v_open; v_shifted := true;
  end if;
  insert into public.biz_expense_recovery_plans (expense_id, apartment_id, first_cycle, months, set_by) values (e.id, e.apartment_id, v_first, v_months, auth.uid())
  on conflict (expense_id) do update set first_cycle = excluded.first_cycle, months = excluded.months, set_by = excluded.set_by, set_at = now();
  perform public.fnd_audit(e.apartment_id, 'recovery_planned', 'expense', e.id::text, jsonb_build_object('first_cycle', v_first, 'months', v_months, 'shifted', v_shifted));
  return jsonb_build_object('first_cycle', v_first, 'months', v_months, 'shifted', v_shifted);
end $$;

-- creates the schedule from the plan; the cycle is revalidated again (it may have been published since the plan was saved)
create function public.biz_create_planned_recovery_schedule(p_expense uuid, p_confirm_shift boolean default false) returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; pl public.biz_expense_recovery_plans; v_open date;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into pl from public.biz_expense_recovery_plans where expense_id = e.id;
  if pl.expense_id is null then raise exception 'no recovery plan has been saved for this expense' using errcode = '55000'; end if;
  v_open := public.biz_next_open_cycle(e.apartment_id, pl.first_cycle);
  if v_open <> pl.first_cycle then
    if not coalesce(p_confirm_shift, false) then raise exception 'the billing cycle % has been published since the plan was saved; recovery must start in % or later', to_char(pl.first_cycle, 'YYYY-MM'), to_char(v_open, 'YYYY-MM') using errcode = 'NXPUB'; end if;
    update public.biz_expense_recovery_plans set first_cycle = v_open, set_by = auth.uid(), set_at = now() where expense_id = e.id;
  end if;
  return public.biz_create_recovery_schedule(e.id, null, pl.months, v_open, 'equal', '{}'::uuid[], null);
end $$;

-- ═══ 4. Documents ═══
-- stricter registration: allowed types, size limit, path must be <apartment>/<expense>/<uuid>-<name>, at most 10 live documents, no duplicate content on the same expense
create or replace function public.biz_add_expense_document(p_expense uuid, p_path text, p_sha256 text, p_mime text, p_bytes bigint) returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v uuid;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (public.fnd_can_post(e.apartment_id) or e.created_by = auth.uid()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status in ('rejected', 'voided') then raise exception 'documents cannot be added to a % expense', e.status using errcode = '55000'; end if;
  if p_mime not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'only PDF, JPEG or PNG documents are accepted' using errcode = '22023'; end if;
  if p_bytes is null or p_bytes < 1 or p_bytes > 5242880 then raise exception 'a document must be between 1 byte and 5 MB' using errcode = '22023'; end if;
  if p_path is null or p_path !~ ('^' || e.apartment_id::text || '/' || e.id::text || '/[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$') then raise exception 'the storage path is not valid for this expense' using errcode = '22023'; end if;
  if (select count(*) from public.biz_expense_documents d where d.expense_id = e.id and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id)) >= 10 then raise exception 'at most 10 documents per expense' using errcode = '23514'; end if;
  if exists (select 1 from public.biz_expense_documents d where d.expense_id = e.id and d.sha256 = p_sha256 and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id)) then raise exception 'that document is already attached' using errcode = '23505'; end if;
  insert into public.biz_expense_documents (apartment_id, expense_id, storage_path, sha256, mime_type, bytes, added_by) values (e.apartment_id, e.id, p_path, p_sha256, p_mime, p_bytes, auth.uid()) returning id into v;
  perform public.fnd_audit(e.apartment_id, 'expense_document_added', 'expense', e.id::text, jsonb_build_object('sha256', p_sha256, 'mime', p_mime, 'bytes', p_bytes));
  return v;
end $$;

-- removal is recorded, never a delete: the stored object and the registration remain for audit, and the document stops being listed or readable
create function public.biz_remove_expense_document(p_document uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare d public.biz_expense_documents; e public.biz_expenses;
begin
  select * into d from public.biz_expense_documents where id = p_document;
  if d.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  select * into e from public.biz_expenses where id = d.expense_id;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (public.fnd_can_post(d.apartment_id) or (e.created_by = auth.uid() and e.status = 'draft')) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_expense_document_removals where document_id = d.id) then raise exception 'that document was already removed' using errcode = '23505'; end if;
  insert into public.biz_expense_document_removals (document_id, apartment_id, reason, removed_by) values (d.id, d.apartment_id, p_reason, auth.uid());
  perform public.fnd_audit(d.apartment_id, 'expense_document_removed', 'expense', d.expense_id::text, jsonb_build_object('document', d.id, 'reason', p_reason));
end $$;

-- the storage policies call this as the SIGNED-IN USER (storage evaluates policies with the caller's rights): it reveals only whether the caller may use that path
create function public.biz_expense_doc_access(p_path text, p_write boolean) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare parts text[]; v_ap uuid; v_ex uuid; e public.biz_expenses;
begin
  if auth.uid() is null or p_path is null then return false; end if;
  parts := string_to_array(p_path, '/');
  if array_length(parts, 1) <> 3 then return false; end if;
  begin v_ap := parts[1]::uuid; v_ex := parts[2]::uuid; exception when others then return false; end;
  select * into e from public.biz_expenses where id = v_ex and apartment_id = v_ap;
  if e.id is null then return false; end if;
  if not (public.fnd_can_post(v_ap) or e.created_by = auth.uid()) then return false; end if;
  if p_write then return e.status in ('draft', 'submitted', 'approved', 'recognised') and parts[3] ~ '^[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$'; end if;
  return exists (select 1 from public.biz_expense_documents d where d.storage_path = p_path and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id));
end $$;

create view public.biz_v_expense_documents with (security_barrier = true) as
  select d.id as document_id, d.apartment_id, d.expense_id, d.storage_path, d.mime_type, d.bytes, d.sha256, d.added_by, d.added_at
    from public.biz_expense_documents d join public.biz_expenses e on e.id = d.expense_id
   where not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id) and (public.fnd_is_manager(d.apartment_id) or e.created_by = auth.uid());

-- ═══ 5. Correction of a recognised expense (void and replace, both on the record) ═══
create function public.biz_correct_expense(p_expense uuid, p_reason text, p_amount numeric default null, p_description text default null, p_category text default null, p_expense_date date default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_new uuid; v_void jsonb; pl public.biz_expense_recovery_plans;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'recognised' then raise exception 'only a recognised expense is corrected this way (edit a draft; reject a submitted one)' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_expense_corrections where original_expense_id = e.id) then raise exception 'this expense has already been corrected' using errcode = '23505'; end if;
  v_void := public.biz_void_expense(e.id, 'Correction: ' || p_reason, current_date);
  v_new := public.biz_create_expense(e.apartment_id, coalesce(p_category, e.category_code), e.party_id, e.vendor_name, coalesce(p_description, e.description), coalesce(p_amount, e.amount), coalesce(p_expense_date, e.expense_date), coalesce(p_expense_date, e.recognition_date),
                                     e.treatment, e.funding, e.paid_by_flat_id, e.fund_code);
  select * into pl from public.biz_expense_recovery_plans where expense_id = e.id;
  insert into public.biz_expense_corrections (apartment_id, original_expense_id, replacement_expense_id, reason, corrected_by) values (e.apartment_id, e.id, v_new, p_reason, auth.uid());
  perform public.fnd_audit(e.apartment_id, 'expense_corrected', 'expense', e.id::text, jsonb_build_object('replacement', v_new, 'reason', p_reason));
  return jsonb_build_object('replacement_expense_id', v_new, 'void_txn_id', v_void->>'txn_id', 'had_recovery_plan', pl.expense_id is not null);
end $$;

create view public.biz_v_expense_corrections with (security_barrier = true) as
  select c.id as correction_id, c.apartment_id, c.original_expense_id, c.replacement_expense_id, c.reason, c.corrected_by, c.corrected_at
    from public.biz_expense_corrections c where public.fnd_is_manager(c.apartment_id);

-- ═══ 6. Row-level security and privileges ═══
do $$
declare t text; v text; f record;
begin
  foreach t in array array['biz_expense_recovery_plans', 'biz_expense_corrections', 'biz_expense_document_removals'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_expense_cycle', 'biz_v_expense_documents', 'biz_v_expense_corrections'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_next_open_cycle', 'biz_plan_expense_recovery', 'biz_create_planned_recovery_schedule', 'biz_add_expense_document', 'biz_remove_expense_document', 'biz_expense_doc_access', 'biz_correct_expense') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname like 'biz\_i\_%' then execute format('revoke all on function %s from authenticated', f.sig); else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if has_function_privilege('anon', 'public.biz_next_open_cycle(uuid,date)', 'EXECUTE') then raise exception 'anon must not call the cycle helper'; end if;
  if has_function_privilege('anon', 'public.biz_expense_doc_access(text,boolean)', 'EXECUTE') then raise exception 'anon must not use the document access check'; end if;
end $$;

-- ═══ 7. Storage bucket and policies (only where Supabase Storage exists; a plain PostgreSQL test database creates a stand-in first) ═══
do $$
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise notice 'storage schema not present: bucket and storage policies are NOT created here';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('expense-documents', 'expense-documents', false, 5242880, array['application/pdf', 'image/jpeg', 'image/png']) on conflict (id) do nothing;
  execute 'create policy biz_expense_documents_read on storage.objects for select to authenticated using (bucket_id = ''expense-documents'' and public.biz_expense_doc_access(name, false))';
  execute 'create policy biz_expense_documents_insert on storage.objects for insert to authenticated with check (bucket_id = ''expense-documents'' and public.biz_expense_doc_access(name, true))';
  -- deliberately NO update or delete policy: stored documents are immutable evidence
end $$;

-- ═══ 8. Assertions ═══
do $$
declare t text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'biz\_%' loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'RLS is not enabled on %', t; end if;
    if has_table_privilege('anon', ('public.' || t)::regclass, 'SELECT, INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'unexpected privileges on %', t; end if;
  end loop;
end $$;
