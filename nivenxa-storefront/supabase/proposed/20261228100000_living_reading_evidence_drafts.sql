-- NIVENXA LIVING: READING EVIDENCE (PHOTOS), EXTRACTED ITEMS AND SHARED READING DRAFTS (package 6n, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261227 (package 6m). It edits no earlier file.
-- WHAT IT ADDS (owner instructions of Dec 2026)
--   1. Photo evidence for meter readings: biz_reading_photos (one row per original photograph: private storage path, sha256, type, size, processing status, attempts, provider, token usage and cost) and biz_reading_photo_items (every value the extractor read: the label as written, the value as written, the number, uncertainty, the suggested meter or the candidates, the decimal check, and what the user finally confirmed). biz_reading_photo_events is the append-only history (extracted, retried, rejected, confirmed with any correction).
--   2. An extraction NEVER writes a reading. Its items go to the same review grid as typed and uploaded readings; the same biz_water_bulk_readings validation runs; only biz_water_bulk_confirm enters readings (through the same biz_water_enter_reading) and, in the same transaction, records which photo items were confirmed. A meter is suggested ONLY for a certain label that matches exactly one meter in service; an uncertain or ambiguous label gets candidates and no suggestion, and the confirmation then requires the meter to be named by the user. An uncertain value (or a suspected decimal misreading) needs the row to be marked reviewed.
--   3. Duplicate photographs (same content) are detected at registration, per apartment, and not processed again. A photograph already extracted is never extracted again unless a failed attempt is retried.
--   4. Extraction usage per apartment and month (photos, items, attempts, tokens, cost in micro-USD): biz_v_extraction_usage. Recorded only; there is no limit or charge.
--   5. Shared reading drafts: biz_reading_drafts keeps the grid's unsaved rows per apartment and month on the server so they resume on any authorised device. A draft is NOT a reading: nothing in billing reads it, it cannot overwrite a confirmed reading (confirmation re-validates every row and its concurrency baseline), saving uses a version check so two sessions cannot silently overwrite each other, and creating and discarding a draft is audited.
--   6. Private storage bucket 'reading-evidence' with policies that call biz_reading_photo_access (managers who may post, only for a registered photograph of that apartment); no update or delete policy.
do $$
begin
  if to_regclass('public.biz_change_impact') is null then raise exception 'the water configuration package (20261227200000, package 6m) must be applied first'; end if;
  if to_regclass('public.biz_reading_photos') is not null then raise exception 'this migration has already been applied'; end if;
end $$;
create table public.biz_reading_photos (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  storage_path text not null unique,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  bytes bigint not null check (bytes between 1 and 10485760),
  purpose text not null default 'reading' check (purpose in ('reading', 'fault', 'replacement')),   -- 'reading': a photograph for extraction; 'fault' and 'replacement': supporting evidence of a meter fault or its replacement (kept in the same private bucket)
  subject_id uuid,
  check (mime_type <> 'application/pdf' or purpose <> 'reading'),
  original_name text check (original_name is null or length(original_name) <= 120),
  status text not null default 'registered' check (status in ('registered', 'uploaded', 'extracted', 'failed')),
  attempts int not null default 0,
  last_error text check (last_error is null or length(last_error) <= 300),
  extractor text check (extractor is null or extractor in ('simulated', 'anthropic')),
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  cost_micro bigint not null default 0,
  uploaded_by uuid not null,
  uploaded_at timestamptz not null default now(),
  extracted_at timestamptz
);
create unique index biz_reading_photos_one_per_content on public.biz_reading_photos (apartment_id, sha256) where purpose = 'reading';
create table public.biz_reading_photo_items (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.biz_reading_photos (id) on delete restrict,
  apartment_id uuid not null,
  month date not null,
  seq int not null,
  raw_label text check (raw_label is null or length(raw_label) <= 60),
  raw_value text check (raw_value is null or length(raw_value) <= 40),
  value numeric(20, 3),
  label_uncertain boolean not null default false,
  value_uncertain boolean not null default false,
  decimal_suspect boolean not null default false,
  alt_value numeric(20, 3),
  note text check (note is null or length(note) <= 300),
  suggested_meter uuid references public.biz_water_meters (id) on delete restrict,
  candidates uuid[] not null default '{}',
  association text not null check (association in ('exact_serial', 'exact_flat', 'ambiguous', 'uncertain_label', 'none')),
  status text not null default 'pending' check (status in ('pending', 'rejected', 'confirmed')),
  confirmed_meter uuid references public.biz_water_meters (id) on delete restrict,
  confirmed_value numeric(20, 3),
  decided_by uuid,
  decided_at timestamptz,
  unique (photo_id, seq)
);
create table public.biz_reading_photo_events (
  id bigint generated always as identity primary key,
  apartment_id uuid not null,
  photo_id uuid not null,
  item_id uuid,
  event text not null check (event in ('registered', 'duplicate_seen', 'extracted', 'extraction_failed', 'retried', 'rejected', 'confirmed')),
  detail jsonb not null default '{}'::jsonb,
  actor uuid,
  at timestamptz not null default now()
);
create table public.biz_reading_drafts (
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  rows jsonb not null check (jsonb_typeof(rows) = 'array'),
  version int not null default 1,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key (apartment_id, month)
);
create trigger biz_reading_photo_events_immutable before update or delete on public.biz_reading_photo_events for each row execute function public.biz_i_forbid_change();
create trigger biz_reading_photos_no_delete before delete on public.biz_reading_photos for each row execute function public.biz_i_forbid_change();
create trigger biz_reading_items_no_delete before delete on public.biz_reading_photo_items for each row execute function public.biz_i_forbid_change();
create index biz_reading_photos_apartment on public.biz_reading_photos (apartment_id, month);
create index biz_reading_items_photo on public.biz_reading_photo_items (photo_id);

-- ═══ Registration: validates, detects a duplicate, records; the bytes are uploaded afterwards by the application (under the storage policy) ═══
create function public.biz_reading_photo_register(p_apartment uuid, p_month date, p_path text, p_sha256 text, p_mime text, p_bytes bigint, p_name text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; v uuid; d public.biz_reading_photos;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_mime not in ('image/jpeg', 'image/png', 'image/webp') then raise exception 'only JPEG, PNG or WebP photographs are accepted' using errcode = '22023'; end if;
  if p_bytes is null or p_bytes < 1 or p_bytes > 10485760 then raise exception 'a photograph must be between 1 byte and 10 MB' using errcode = '22023'; end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'the photograph hash is not valid' using errcode = '22023'; end if;
  if p_path is null or p_path !~ ('^' || p_apartment::text || '/[0-9]{6}/[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$') then raise exception 'the storage path is not valid for this apartment' using errcode = '22023'; end if;
  if (select count(*) from public.biz_reading_photos where apartment_id = p_apartment and month = v_month) >= 600 then raise exception 'at most 600 photographs per apartment and month' using errcode = '23514'; end if;
  select * into d from public.biz_reading_photos where apartment_id = p_apartment and sha256 = p_sha256 and purpose = 'reading';
  if d.id is not null then
    insert into public.biz_reading_photo_events (apartment_id, photo_id, event, detail, actor) values (p_apartment, d.id, 'duplicate_seen', jsonb_build_object('month', v_month, 'name', left(p_name, 120)), auth.uid());
    return jsonb_build_object('photo_id', d.id, 'duplicate', true, 'status', d.status, 'month', d.month);
  end if;
  insert into public.biz_reading_photos (apartment_id, month, storage_path, sha256, mime_type, bytes, original_name, uploaded_by) values (p_apartment, v_month, p_path, p_sha256, p_mime, p_bytes, left(p_name, 120), auth.uid()) returning id into v;
  insert into public.biz_reading_photo_events (apartment_id, photo_id, event, detail, actor) values (p_apartment, v, 'registered', jsonb_build_object('bytes', p_bytes, 'mime', p_mime), auth.uid());
  perform public.fnd_audit(p_apartment, 'reading_photo_added', 'water_readings', to_char(v_month, 'YYYY-MM'), jsonb_build_object('photo', v, 'sha256', p_sha256, 'bytes', p_bytes));
  return jsonb_build_object('photo_id', v, 'duplicate', false, 'status', 'registered', 'month', v_month);
end $$;

create function public.biz_reading_photo_mark_uploaded(p_photo uuid) returns void language plpgsql security definer set search_path = '' as $$
declare p public.biz_reading_photos;
begin
  select * into p from public.biz_reading_photos where id = p_photo;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null or not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status = 'registered' then update public.biz_reading_photos set status = 'uploaded' where id = p.id; end if;
end $$;

-- ═══ Recording an extraction: items are proposals, never readings ═══
-- p_items: [{label, value, label_uncertain?, value_uncertain?, note?}]. The value is kept as WRITTEN (text) and parsed only when it is a plain number; an unreadable value is stored as such and nothing is guessed. A meter is SUGGESTED only for a certain label that names exactly one meter in service (by serial, or by flat number when the flat has one meter); anything else gets candidates and no suggestion. The decimal check compares the number with the meter's last closing reading and recent consumption and, when a shift of the decimal point would fit far better, flags it and offers the alternative without applying it.
create function public.biz_reading_photo_record(p_photo uuid, p_items jsonb, p_extractor text, p_model text, p_tokens_in int, p_tokens_out int, p_cost_micro bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_reading_photos; it jsonb; k int := 0; v_label text; v_raw text; v_val numeric; v_lu boolean; v_vu boolean; v_ids uuid[]; v_assoc text; v_sug uuid; v_dec boolean; v_alt numeric; v_note text; v_last numeric; v_avg numeric; v_cnt int; v_norm text; c numeric;
begin
  select * into p from public.biz_reading_photos where id = p_photo;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null or not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_extractor not in ('simulated', 'anthropic') then raise exception 'unknown extractor' using errcode = '22023'; end if;
  if p.status = 'extracted' then raise exception 'this photograph has already been extracted; its items are on record' using errcode = '55000'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then raise exception 'zero to 200 extracted items are expected' using errcode = '22023'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    k := k + 1;
    if jsonb_typeof(it) <> 'object' then continue; end if;
    v_label := nullif(trim(left(it->>'label', 60)), ''); v_raw := nullif(trim(left(it->>'value', 40)), '');
    v_lu := coalesce(it->>'label_uncertain', 'false') in ('true', 't'); v_vu := coalesce(it->>'value_uncertain', 'false') in ('true', 't');
    v_note := nullif(left(it->>'note', 300), ''); v_val := null; v_dec := false; v_alt := null; v_sug := null; v_ids := '{}'; v_assoc := 'none';
    if v_raw ~ '^[0-9]+([.,][0-9]+)?$' then v_val := replace(v_raw, ',', '.')::numeric; else v_vu := true; v_note := coalesce(v_note || '; ', '') || 'the value could not be read as a number: enter it from the photograph'; end if;
    if v_label is not null then
      v_norm := lower(regexp_replace(v_label, '[^A-Za-z0-9]', '', 'g'));
      select coalesce(array_agg(m.id), '{}') into v_ids from public.biz_water_meters m where m.apartment_id = p.apartment_id and m.removed_on is null and lower(regexp_replace(m.serial, '[^A-Za-z0-9]', '', 'g')) = v_norm;
      if cardinality(v_ids) = 1 then v_assoc := 'exact_serial';
      elsif cardinality(v_ids) > 1 then v_assoc := 'ambiguous';
      else
        select coalesce(array_agg(m.id), '{}') into v_ids from public.biz_water_meters m join public.living_flats f on f.id = m.flat_id where m.apartment_id = p.apartment_id and m.removed_on is null and m.scope = 'flat' and lower(regexp_replace(f.flat_no, '[^A-Za-z0-9]', '', 'g')) = v_norm;
        if cardinality(v_ids) = 1 then v_assoc := 'exact_flat'; elsif cardinality(v_ids) > 1 then v_assoc := 'ambiguous'; end if;
      end if;
      if v_lu and v_assoc in ('exact_serial', 'exact_flat') then v_assoc := 'uncertain_label'; end if;     -- an uncertain label is never turned into an association
      if v_assoc in ('exact_serial', 'exact_flat') then v_sug := v_ids[1]; end if;
    end if;
    if v_sug is not null and v_val is not null then
      select closing into v_last from public.biz_water_readings where meter_id = v_sug and month < p.month order by month desc limit 1;
      select avg(cc), count(*) into v_avg, v_cnt from (select closing - opening as cc from public.biz_water_readings where meter_id = v_sug and month < p.month and not estimated order by month desc limit 3) h;
      if v_last is not null then
        v_avg := greatest(coalesce(v_avg, 0), 10);
        if v_val < v_last or v_val > v_last + 8 * v_avg then
          foreach c in array array[v_val * 10, v_val * 100, v_val / 10, v_val / 100] loop
            if c >= v_last and c <= v_last + 3 * v_avg then v_dec := true; v_alt := round(c, 3); exit; end if;
          end loop;
          if v_dec then v_vu := true; v_note := coalesce(v_note || '; ', '') || format('the decimal point may have been misread: %s would fit the meter (last reading %s)', v_alt, v_last); end if;
        end if;
      end if;
    end if;
    insert into public.biz_reading_photo_items (photo_id, apartment_id, month, seq, raw_label, raw_value, value, label_uncertain, value_uncertain, decimal_suspect, alt_value, note, suggested_meter, candidates, association)
    values (p.id, p.apartment_id, p.month, k, v_label, v_raw, v_val, v_lu, v_vu, v_dec, v_alt, v_note, v_sug, v_ids, v_assoc);
  end loop;
  update public.biz_reading_photos set status = 'extracted', attempts = attempts + 1, last_error = null, extractor = p_extractor, model = p_model, tokens_in = tokens_in + greatest(coalesce(p_tokens_in, 0), 0), tokens_out = tokens_out + greatest(coalesce(p_tokens_out, 0), 0), cost_micro = cost_micro + greatest(coalesce(p_cost_micro, 0), 0), extracted_at = now() where id = p.id;
  insert into public.biz_reading_photo_events (apartment_id, photo_id, event, detail, actor) values (p.apartment_id, p.id, 'extracted', jsonb_build_object('items', k, 'extractor', p_extractor, 'model', p_model), auth.uid());
  return jsonb_build_object('photo_id', p.id, 'items', k);
end $$;

create function public.biz_reading_photo_failed(p_photo uuid, p_error text, p_extractor text default null, p_tokens_in int default 0, p_tokens_out int default 0, p_cost_micro bigint default 0) returns void language plpgsql security definer set search_path = '' as $$
declare p public.biz_reading_photos;
begin
  select * into p from public.biz_reading_photos where id = p_photo;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null or not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status = 'extracted' then raise exception 'this photograph has already been extracted' using errcode = '55000'; end if;
  update public.biz_reading_photos set status = 'failed', attempts = attempts + 1, last_error = left(coalesce(p_error, 'extraction failed'), 300), extractor = coalesce(p_extractor, extractor), tokens_in = tokens_in + greatest(coalesce(p_tokens_in, 0), 0), tokens_out = tokens_out + greatest(coalesce(p_tokens_out, 0), 0), cost_micro = cost_micro + greatest(coalesce(p_cost_micro, 0), 0) where id = p.id;
  insert into public.biz_reading_photo_events (apartment_id, photo_id, event, detail, actor) values (p.apartment_id, p.id, 'extraction_failed', jsonb_build_object('error', left(coalesce(p_error, ''), 300), 'attempt', p.attempts + 1), auth.uid());
end $$;

-- a failed photograph may be tried again (selective retry); an extracted one may not (no repeated extraction of an unchanged image)
create function public.biz_reading_photo_retry(p_photo uuid) returns void language plpgsql security definer set search_path = '' as $$
declare p public.biz_reading_photos;
begin
  select * into p from public.biz_reading_photos where id = p_photo;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null or not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status <> 'failed' then raise exception 'only a photograph whose extraction failed can be retried (this one is %)', p.status using errcode = '55000'; end if;
  if p.attempts >= 5 then raise exception 'this photograph has failed five times; enter its readings by hand' using errcode = '55000'; end if;
  update public.biz_reading_photos set status = 'uploaded' where id = p.id;
  insert into public.biz_reading_photo_events (apartment_id, photo_id, event, detail, actor) values (p.apartment_id, p.id, 'retried', jsonb_build_object('after_attempts', p.attempts), auth.uid());
end $$;

-- a user discards an extracted value (kept on record, never deleted)
create function public.biz_reading_photo_reject_item(p_item uuid, p_reason text default null) returns void language plpgsql security definer set search_path = '' as $$
declare i public.biz_reading_photo_items;
begin
  select * into i from public.biz_reading_photo_items where id = p_item;
  if i.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null or not public.fnd_can_post(i.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if i.status <> 'pending' then raise exception 'this extracted value has already been % ', i.status using errcode = '55000'; end if;
  update public.biz_reading_photo_items set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = i.id;
  insert into public.biz_reading_photo_events (apartment_id, photo_id, item_id, event, detail, actor) values (i.apartment_id, i.photo_id, i.id, 'rejected', jsonb_build_object('reason', left(p_reason, 200)), auth.uid());
end $$;

-- ═══ Confirmed bulk save: the same validation and the same entry function as a typed batch, plus the evidence record, in ONE transaction ═══
-- rows may carry item (the extracted item) and reviewed (the user checked the value). A row from a photograph needs: an item of this apartment and month that is still pending; the meter named explicitly by the user unless the item's association was exact; reviewed = true when the item's label or value was uncertain or its decimal was suspect. The confirmation history records every difference between what was read and what was confirmed.
create function public.biz_water_bulk_confirm(p_apartment uuid, p_month date, p_rows jsonb, p_confirm_warnings boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; r jsonb; n int := 0; i public.biz_reading_photo_items; res jsonb; x jsonb; v_rows jsonb := '[]'::jsonb; v_meter uuid; v_close numeric; v_cnt int := 0;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'one to 500 reading rows are required' using errcode = '22023'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    n := n + 1;
    if nullif(r->>'item', '') is null then v_rows := v_rows || r; continue; end if;
    if (r->>'item') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'row %: the photograph item is not valid', n using errcode = '22023'; end if;
    select * into i from public.biz_reading_photo_items where id = (r->>'item')::uuid and apartment_id = p_apartment;
    if i.id is null then raise exception 'row %: the photograph item was not found in this apartment', n using errcode = '22023'; end if;
    if i.status <> 'pending' then raise exception 'row %: this extracted value has already been %', n, i.status using errcode = '55000'; end if;
    if i.month <> v_month then raise exception 'row %: the photograph was added for a different month', n using errcode = '22023'; end if;
    if i.association not in ('exact_serial', 'exact_flat') and nullif(r->>'meter', '') is null and nullif(trim(r->>'serial'), '') is null then raise exception 'row %: the meter of this photograph value is not certain; choose the meter yourself', n using errcode = '22023'; end if;
    if (i.label_uncertain or i.value_uncertain or i.decimal_suspect or i.association in ('ambiguous', 'uncertain_label')) and coalesce(r->>'reviewed', 'false') not in ('true', 't') then raise exception 'row %: this value was uncertain in the photograph and must be reviewed before it is confirmed', n using errcode = '22023'; end if;
    if i.association in ('exact_serial', 'exact_flat') and nullif(r->>'meter', '') is null and nullif(trim(r->>'serial'), '') is null and nullif(trim(r->>'flat_no'), '') is null then r := r || jsonb_build_object('meter', i.suggested_meter); end if;   -- an exact, certain suggestion names the meter when the user changed nothing
    v_rows := v_rows || r;
  end loop;
  res := public.biz_water_bulk_readings(p_apartment, v_month, v_rows, true, p_confirm_warnings);
  if (res->>'committed')::boolean then
    n := 0;
    for r in select value from jsonb_array_elements(p_rows) loop
      n := n + 1;
      if nullif(r->>'item', '') is null then continue; end if;
      select * into i from public.biz_reading_photo_items where id = (r->>'item')::uuid;
      x := (res->'rows')->(n - 1);
      v_meter := (x->>'meter_id')::uuid; v_close := (x->>'closing')::numeric;
      update public.biz_reading_photo_items set status = 'confirmed', confirmed_meter = v_meter, confirmed_value = v_close, decided_by = auth.uid(), decided_at = now() where id = i.id;
      insert into public.biz_reading_photo_events (apartment_id, photo_id, item_id, event, detail, actor)
      values (i.apartment_id, i.photo_id, i.id, 'confirmed', jsonb_build_object('meter', v_meter, 'suggested_meter', i.suggested_meter, 'meter_changed', i.suggested_meter is distinct from v_meter, 'extracted_value', i.value, 'confirmed_value', v_close, 'value_changed', i.value is distinct from v_close, 'raw_value', i.raw_value, 'reviewed', coalesce(r->>'reviewed', 'false')), auth.uid());
      v_cnt := v_cnt + 1;
    end loop;
  end if;
  return res || jsonb_build_object('items_confirmed', v_cnt);
end $$;

-- ═══ Shared drafts ═══
create function public.biz_reading_draft_save(p_apartment uuid, p_month date, p_rows jsonb, p_expected_version int default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; d public.biz_reading_drafts; v_new int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'a draft holds zero to 500 reading rows' using errcode = '22023'; end if;
  if pg_column_size(p_rows) > 400000 then raise exception 'the draft is too large' using errcode = '22023'; end if;
  select * into d from public.biz_reading_drafts where apartment_id = p_apartment and month = v_month for update;
  if d.apartment_id is null then
    if p_expected_version is not null and p_expected_version <> 0 then raise exception 'the draft was discarded by someone else: reload' using errcode = '55000'; end if;
    insert into public.biz_reading_drafts (apartment_id, month, rows, updated_by) values (p_apartment, v_month, p_rows, auth.uid());
    perform public.fnd_audit(p_apartment, 'reading_draft_saved', 'water_readings', to_char(v_month, 'YYYY-MM'), jsonb_build_object('rows', jsonb_array_length(p_rows), 'first', true));
    return jsonb_build_object('version', 1);
  end if;
  if p_expected_version is distinct from d.version then raise exception 'the draft was changed by someone else (version % is current): reload it and review', d.version using errcode = '55000'; end if;
  v_new := d.version + 1;
  update public.biz_reading_drafts set rows = p_rows, version = v_new, updated_by = auth.uid(), updated_at = now() where apartment_id = p_apartment and month = v_month;
  return jsonb_build_object('version', v_new);
end $$;

create function public.biz_reading_draft_discard(p_apartment uuid, p_month date, p_expected_version int default null) returns void language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; d public.biz_reading_drafts;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.biz_reading_drafts where apartment_id = p_apartment and month = v_month for update;
  if d.apartment_id is null then return; end if;
  if p_expected_version is not null and p_expected_version <> d.version then raise exception 'the draft was changed by someone else (version % is current): reload it first', d.version using errcode = '55000'; end if;
  delete from public.biz_reading_drafts where apartment_id = p_apartment and month = v_month;
  perform public.fnd_audit(p_apartment, 'reading_draft_discarded', 'water_readings', to_char(v_month, 'YYYY-MM'), jsonb_build_object('version', d.version, 'rows', jsonb_array_length(d.rows)));
end $$;

-- the storage policies call this as the signed-in user: a registered photograph of that apartment, for someone who may post readings
create function public.biz_reading_photo_access(p_path text, p_write boolean) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare p public.biz_reading_photos;
begin
  if auth.uid() is null or p_path is null then return false; end if;
  select * into p from public.biz_reading_photos where storage_path = p_path;
  if p.id is null then return false; end if;
  if not public.fnd_can_post(p.apartment_id) then return false; end if;
  if p_write then return p.status in ('registered', 'uploaded'); end if;
  return true;
end $$;

-- ═══ Views ═══
create view public.biz_v_reading_photos with (security_barrier = true) as
  select p.id as photo_id, p.apartment_id, p.month, p.storage_path, p.sha256, p.mime_type, p.bytes, p.original_name, p.status, p.attempts, p.last_error, p.extractor, p.model, p.tokens_in, p.tokens_out, p.cost_micro, p.uploaded_by, p.uploaded_at, p.extracted_at,
         (select count(*) from public.biz_reading_photo_items i where i.photo_id = p.id) as items,
         (select count(*) from public.biz_reading_photo_items i where i.photo_id = p.id and i.status = 'confirmed') as items_confirmed
    from public.biz_reading_photos p where p.purpose = 'reading' and public.fnd_can_post(p.apartment_id);
create view public.biz_v_reading_photo_items with (security_barrier = true) as
  select i.id as item_id, i.photo_id, i.apartment_id, i.month, i.seq, i.raw_label, i.raw_value, i.value, i.label_uncertain, i.value_uncertain, i.decimal_suspect, i.alt_value, i.note, i.suggested_meter, i.candidates, i.association, i.status, i.confirmed_meter, i.confirmed_value, i.decided_by, i.decided_at,
         m.serial as suggested_serial, f.flat_no as suggested_flat, (select o.original_name from public.biz_reading_photos o where o.id = i.photo_id) as photo_name
    from public.biz_reading_photo_items i left join public.biz_water_meters m on m.id = i.suggested_meter left join public.living_flats f on f.id = m.flat_id where public.fnd_can_post(i.apartment_id);
create view public.biz_v_reading_photo_events with (security_barrier = true) as
  select e.id as event_id, e.apartment_id, e.photo_id, e.item_id, e.event, e.detail, e.actor, e.at from public.biz_reading_photo_events e where public.fnd_can_post(e.apartment_id);
create view public.biz_v_extraction_usage with (security_barrier = true) as
  select p.apartment_id, p.month, count(*) as photos, count(*) filter (where p.status = 'extracted') as extracted, count(*) filter (where p.status = 'failed') as failed, sum(p.attempts) as attempts,
         coalesce(sum((select count(*) from public.biz_reading_photo_items i where i.photo_id = p.id)), 0) as items, sum(p.tokens_in) as tokens_in, sum(p.tokens_out) as tokens_out, sum(p.cost_micro) as cost_micro
    from public.biz_reading_photos p where p.purpose = 'reading' and public.fnd_can_post(p.apartment_id) group by p.apartment_id, p.month;
create view public.biz_v_reading_drafts with (security_barrier = true) as
  select d.apartment_id, d.month, d.rows, d.version, d.updated_by, d.updated_at from public.biz_reading_drafts d where public.fnd_can_post(d.apartment_id);

-- ═══ Privileges, row security, storage ═══
do $$
declare t text; f record;
begin
  foreach t in array array['biz_reading_photos', 'biz_reading_photo_items', 'biz_reading_photo_events', 'biz_reading_drafts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_can_post(apartment_id))', t || '_read', t);
    if has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'unexpected privileges on %', t; end if;
  end loop;
  foreach t in array array['biz_v_reading_photos', 'biz_v_reading_photo_items', 'biz_v_reading_photo_events', 'biz_v_extraction_usage', 'biz_v_reading_drafts'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_reading_photo_register', 'biz_reading_photo_mark_uploaded', 'biz_reading_photo_record', 'biz_reading_photo_failed', 'biz_reading_photo_retry', 'biz_reading_photo_reject_item', 'biz_water_bulk_confirm', 'biz_reading_draft_save', 'biz_reading_draft_discard', 'biz_reading_photo_access') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if has_function_privilege('anon', 'public.biz_reading_photo_access(text,boolean)', 'EXECUTE') then raise exception 'anon must not use the photograph access check'; end if;
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise notice 'storage schema not present: the reading-evidence bucket and its policies are NOT created here';
  else
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('reading-evidence', 'reading-evidence', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) on conflict (id) do nothing;
    execute 'create policy biz_reading_evidence_read on storage.objects for select to authenticated using (bucket_id = ''reading-evidence'' and public.biz_reading_photo_access(name, false))';
    execute 'create policy biz_reading_evidence_insert on storage.objects for insert to authenticated with check (bucket_id = ''reading-evidence'' and public.biz_reading_photo_access(name, true))';
    -- deliberately NO update or delete policy: stored photographs are immutable evidence
  end if;
end $$;
