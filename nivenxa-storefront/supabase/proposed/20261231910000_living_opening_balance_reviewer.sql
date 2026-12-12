-- NIVENXA LIVING: INDEPENDENT REVIEW OF OPENING BALANCES (package 6z, v2). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 6y. It edits no earlier file and changes no financial record.
-- Owner decision (Dec 2026): an apartment may invite an independent owner, accountant or authorised representative to check its opening balances.
--   1. An administrator invites a named person by email for ONE batch of opening balances. The invitation is a single-use secret shown once
--      (only its hash is stored), expires (1 to 30 days), can be revoked, and is accepted only by a signed-in account with that email address.
--   2. The reviewer is NOT a member of the apartment and gets no role. They can read only the batch they were invited for: its items, the
--      evidence written against each item, and a list of the earlier records loaded for the move (amounts and labels, never the stored rows).
--      They can comment, approve or return the batch. They cannot change an amount, record expenses or payments, publish bills, change any
--      setting, manage residents or permissions, or see another apartment.
--   3. Independence: a reviewer who prepared any part of the batch (started it, decided an item, submitted it) or who can approve money in
--      the apartment is refused. Approval is for the exact items submitted (their fingerprint); any change sends it back.
--   4. The person who submitted the opening balances can no longer approve them, even where they are the only administrator: another
--      manager or an invited reviewer approves them. Everything is recorded in the audit history and in an append-only review log.
--   5. The apartment vouches for the reviewer (v2): the administrator who invites states who authorised the reviewer (for example "committee
--      resolution of 12 Oct" or "owners' meeting, 3 Nov") and confirms that the reviewer is independent of whoever prepared the figures. Both are
--      stored with the invitation, shown to every manager and written to the audit history. This is the apartment's statement, not a proof.
--   LIMITATION (recorded, not solved here): the database knows an account and its email address, not the human being. An administrator who
--   controls a second email address could invite themselves. Safeguards: the reviewer's name, capacity and email are shown to every manager
--   and in the audit history, the invitation and every action are logged, and the release checklist asks the apartment to confirm who the reviewer is.
do $$
begin
  if to_regclass('public.biz_governance_requests') is null then raise exception 'package 6y must be applied first'; end if;
  if to_regclass('public.biz_opening_reviewers') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables ═══
create table public.biz_opening_reviewers (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null, batch_id uuid not null,
  name text not null check (length(trim(name)) between 2 and 120),
  capacity text not null check (capacity in ('owner', 'accountant', 'representative')),
  email text not null check (email ~ '^[^@\s]+@[^@\s]+$'),
  token_hash text not null unique,
  status text not null default 'invited' check (status in ('invited', 'active', 'revoked', 'finished')),
  expires_at timestamptz not null,
  invited_by uuid not null, invited_at timestamptz not null default now(),
  user_id uuid references auth.users (id) on delete restrict, accepted_at timestamptz,
  revoked_by uuid, revoked_at timestamptz, revoke_reason text,
  authorised_by text not null check (length(trim(authorised_by)) between 5 and 300),   -- who in the apartment authorised this reviewer
  independence_confirmed boolean not null check (independence_confirmed),              -- the inviting administrator confirmed the reviewer is independent
  foreign key (batch_id, apartment_id) references public.biz_opening_batches (id, apartment_id) on delete restrict,
  check ((status = 'invited') = (user_id is null)),
  check ((status = 'revoked') = (revoked_at is not null)),
  check (email = lower(email))
);
create unique index biz_opening_reviewers_one_per_person on public.biz_opening_reviewers (batch_id, email) where status in ('invited', 'active');
create table public.biz_opening_review_log (
  id bigint generated always as identity primary key,
  reviewer_id uuid not null references public.biz_opening_reviewers (id) on delete restrict,
  apartment_id uuid not null, batch_id uuid not null, item_id uuid,
  action text not null check (action in ('comment', 'approved', 'returned')),
  note text not null check (length(trim(note)) between 2 and 2000),
  items_hash text, at timestamptz not null default now()
);
create index biz_opening_review_log_batch on public.biz_opening_review_log (batch_id, at);
create trigger biz_opening_review_log_immutable before update or delete on public.biz_opening_review_log for each row execute function public.biz_i_forbid_change();
create trigger biz_opening_reviewers_no_delete before delete on public.biz_opening_reviewers for each row execute function public.biz_i_forbid_change();

-- ═══ 2. Helpers ═══
-- the caller's active assignment for this batch (null if none)
create function public.biz_i_my_review(p_batch uuid) returns public.biz_opening_reviewers language sql stable security definer set search_path = '' as $$
  select * from public.biz_opening_reviewers where batch_id = p_batch and user_id = auth.uid() and status = 'active' and expires_at > now() limit 1
$$;
-- did this person prepare any part of the batch, or can they approve money in the apartment?
create function public.biz_i_opening_preparer(p_batch uuid, p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.biz_opening_batches b where b.id = p_batch and p_user in (b.created_by, b.submitted_by))
      or exists (select 1 from public.biz_opening_items i where i.batch_id = p_batch and i.decided_by = p_user)
      or public.biz_i_is_poster((select apartment_id from public.biz_opening_batches where id = p_batch), p_user)
$$;

-- ═══ 3. Administrators: invite and revoke ═══
create function public.biz_opening_invite_reviewer(p_batch uuid, p_name text, p_capacity text, p_email text, p_days int default 14, p_authorised_by text default null, p_independent boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.biz_opening_batches; v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v uuid; v_email text := lower(trim(p_email));
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into b from public.biz_opening_batches where id = p_batch;
  if b.id is null or not public.fnd_is_manager(b.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_is_admin(b.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if b.status in ('posted', 'cancelled') then raise exception 'these opening balances are %', b.status using errcode = '55000'; end if;
  if p_capacity not in ('owner', 'accountant', 'representative') then raise exception 'say whether the reviewer is an owner, an accountant or an authorised representative' using errcode = '22023'; end if;
  if p_name is null or length(trim(p_name)) < 2 then raise exception 'give the reviewer''s name' using errcode = '22023'; end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+$' then raise exception 'give the reviewer''s email address' using errcode = '22023'; end if;
  if p_days is null or p_days < 1 or p_days > 30 then raise exception 'the invitation lasts between 1 and 30 days' using errcode = '22023'; end if;
  if p_authorised_by is null or length(trim(p_authorised_by)) not between 5 and 300 then raise exception 'say who in the apartment authorised this reviewer (for example the committee resolution and its date)' using errcode = '22023'; end if;
  if p_independent is not true then raise exception 'confirm that the reviewer is independent of the people who prepared these opening balances' using errcode = '22023'; end if;
  if exists (select 1 from auth.users u where lower(u.email) = v_email and public.biz_i_opening_preparer(b.id, u.id)) then raise exception 'that person prepared these opening balances or can approve money here, so they cannot review them independently' using errcode = '42501'; end if;
  insert into public.biz_opening_reviewers (apartment_id, batch_id, name, capacity, email, token_hash, expires_at, invited_by, authorised_by, independence_confirmed)
  values (b.apartment_id, b.id, trim(p_name), p_capacity, v_email, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), now() + make_interval(days => p_days), auth.uid(), trim(p_authorised_by), true) returning id into v;
  perform public.fnd_audit(b.apartment_id, 'opening_reviewer_invited', 'opening_reviewer', v::text, jsonb_build_object('batch', b.id, 'name', trim(p_name), 'capacity', p_capacity, 'email', v_email, 'days', p_days,
    'authorised_by', trim(p_authorised_by), 'statement', 'The inviting administrator confirmed that this reviewer was authorised by the apartment and is independent of the people who prepared these opening balances.'));
  return jsonb_build_object('reviewer_id', v, 'token', v_token, 'expires_at', now() + make_interval(days => p_days));   -- the token is shown once; only its hash is stored
end $$;
create function public.biz_opening_revoke_reviewer(p_reviewer uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare r public.biz_opening_reviewers;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into r from public.biz_opening_reviewers where id = p_reviewer for update;
  if r.id is null or not public.fnd_is_manager(r.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_is_admin(r.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if r.status not in ('invited', 'active') then raise exception 'this reviewer is already %', r.status using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 5 then raise exception 'a reason is required' using errcode = '22023'; end if;
  update public.biz_opening_reviewers set status = 'revoked', revoked_by = auth.uid(), revoked_at = now(), revoke_reason = trim(p_reason) where id = r.id;
  perform public.fnd_audit(r.apartment_id, 'opening_reviewer_revoked', 'opening_reviewer', r.id::text, jsonb_build_object('reason', trim(p_reason)));
end $$;

-- ═══ 4. The reviewer: accept, comment, decide ═══
create function public.biz_opening_accept_review(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.biz_opening_reviewers; v_email text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into r from public.biz_opening_reviewers where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') for update;
  if r.id is null or r.status <> 'invited' then raise exception 'this invitation is not valid' using errcode = '22023'; end if;
  if r.expires_at < now() then raise exception 'this invitation has expired' using errcode = '22023'; end if;
  select lower(email) into v_email from auth.users where id = auth.uid();
  if v_email is distinct from r.email then raise exception 'this invitation was issued to a different email address' using errcode = '42501'; end if;
  if public.biz_i_opening_preparer(r.batch_id, auth.uid()) then raise exception 'you prepared these opening balances or can approve money in this apartment, so you cannot review them independently' using errcode = '42501'; end if;
  update public.biz_opening_reviewers set status = 'active', user_id = auth.uid(), accepted_at = now() where id = r.id;
  perform public.fnd_audit(r.apartment_id, 'opening_reviewer_accepted', 'opening_reviewer', r.id::text, jsonb_build_object('batch', r.batch_id));
  return jsonb_build_object('reviewer_id', r.id, 'batch_id', r.batch_id, 'apartment_id', r.apartment_id);
end $$;
create function public.biz_opening_review_comment(p_batch uuid, p_item uuid, p_note text) returns bigint language plpgsql security definer set search_path = '' as $$
declare r public.biz_opening_reviewers := public.biz_i_my_review(p_batch); v bigint;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if p_note is null or length(trim(p_note)) < 2 then raise exception 'write a comment' using errcode = '22023'; end if;
  if p_item is not null and not exists (select 1 from public.biz_opening_items where id = p_item and batch_id = p_batch) then raise exception 'that item is not in this batch' using errcode = '22023'; end if;
  insert into public.biz_opening_review_log (reviewer_id, apartment_id, batch_id, item_id, action, note) values (r.id, r.apartment_id, p_batch, p_item, 'comment', trim(p_note)) returning id into v;
  perform public.fnd_audit(r.apartment_id, 'opening_review_comment', 'opening_batch', p_batch::text, jsonb_build_object('reviewer', r.id, 'item', p_item));
  return v;
end $$;
create function public.biz_opening_review_decide(p_batch uuid, p_approve boolean, p_note text, p_confirm boolean) returns text language plpgsql security definer set search_path = '' as $$
declare r public.biz_opening_reviewers := public.biz_i_my_review(p_batch); b public.biz_opening_batches; v text[]; h text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if p_approve is null or p_confirm is distinct from true then raise exception 'confirm the decision explicitly' using errcode = '22023'; end if;
  if p_note is null or length(trim(p_note)) < 10 then raise exception 'a decision note of at least 10 characters is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || r.apartment_id::text, 0));
  select * into b from public.biz_opening_batches where id = p_batch for update;
  if b.status <> 'submitted' then raise exception 'the opening balances are %; only submitted balances can be reviewed', b.status using errcode = '55000'; end if;
  if public.biz_i_opening_preparer(b.id, auth.uid()) then raise exception 'you prepared these opening balances or can approve money here, so you cannot review them independently' using errcode = '42501'; end if;
  h := public.biz_i_opening_hash(b.id);
  if p_approve then
    if b.items_hash is distinct from h then raise exception 'the items changed after they were submitted' using errcode = '40001'; end if;
    v := public.biz_i_opening_problems(b.id);
    if array_length(v, 1) > 0 then raise exception 'not ready: %', array_to_string(v, '; ') using errcode = '55000'; end if;
  end if;
  update public.biz_opening_batches set status = case when p_approve then 'approved' else 'draft' end, decided_by = auth.uid(), decided_at = now(),
         decision_note = 'Independent review by ' || r.name || ' (' || r.capacity || '): ' || trim(p_note) where id = b.id;
  insert into public.biz_opening_review_log (reviewer_id, apartment_id, batch_id, action, note, items_hash) values (r.id, r.apartment_id, b.id, case when p_approve then 'approved' else 'returned' end, trim(p_note), h);
  perform public.fnd_audit(r.apartment_id, case when p_approve then 'opening_approved' else 'opening_returned' end, 'opening_batch', b.id::text, jsonb_build_object('reviewer', r.id, 'name', r.name, 'capacity', r.capacity, 'note', trim(p_note), 'totals', public.biz_i_opening_totals(b.id)));
  return case when p_approve then 'approved' else 'returned' end;
end $$;

-- ═══ 5. The person who submitted can no longer approve their own opening balances ═══
do $$
declare f text := pg_get_functiondef('public.biz_opening_decide(uuid,boolean,text,boolean)'::regprocedure);
  old text := 'if auth.uid() = b.submitted_by and not (rule->>''mode'' <> ''maker_checker'' and coalesce((rule->>''self'')::boolean, false) and public.biz_i_sole_decider(b.apartment_id, rule)) then raise exception ''a different person must approve the opening balances'' using errcode = ''42501''; end if;';
begin
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'biz_opening_decide is not the expected version'; end if;
  execute replace(f, old, 'if auth.uid() = b.submitted_by then raise exception ''the person who submitted the opening balances cannot approve them: another manager, or an independent reviewer you invite, approves them'' using errcode = ''42501''; end if;');
end $$;
-- a finished batch ends every review of it
create function public.biz_i_trg_opening_review_finish() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('posted', 'cancelled') and old.status is distinct from new.status then
    update public.biz_opening_reviewers set status = 'finished' where batch_id = new.id and status in ('invited', 'active');
  end if;
  return null;
end $$;
create trigger biz_opening_batches_review_finish after update on public.biz_opening_batches for each row execute function public.biz_i_trg_opening_review_finish();

-- ═══ 6. Views ═══
-- managers: who was invited, and the review log
create view public.biz_v_opening_reviewers with (security_barrier = true) as
  select r.id as reviewer_id, r.apartment_id, r.batch_id, r.name, r.capacity, r.email, case when r.status in ('invited', 'active') and r.expires_at <= now() then 'expired' else r.status end as status,
         r.expires_at, r.invited_by, r.invited_at, r.accepted_at, r.revoked_at, r.revoke_reason, r.authorised_by, r.independence_confirmed
    from public.biz_opening_reviewers r where public.fnd_is_manager(r.apartment_id);
create view public.biz_v_opening_review_log with (security_barrier = true) as
  select l.id, l.apartment_id, l.batch_id, l.item_id, i.label as item_label, r.name as reviewer_name, r.capacity, l.action, l.note, l.at
    from public.biz_opening_review_log l join public.biz_opening_reviewers r on r.id = l.reviewer_id left join public.biz_opening_items i on i.id = l.item_id
   where public.fnd_is_manager(l.apartment_id) or (r.user_id = auth.uid() and r.status = 'active' and r.expires_at > now());
-- the reviewer: only the batch they were invited for
create view public.biz_v_my_reviews with (security_barrier = true) as
  select r.id as reviewer_id, r.batch_id, r.apartment_id, a.name as apartment_name, r.name, r.capacity, r.expires_at, b.cutover_date, b.status as batch_status, b.submitted_at,
         (select coalesce(jsonb_object_agg(kind, jsonb_build_object('items', n, 'total', s)), '{}') from (select kind, count(*) n, sum(amount) s from public.biz_opening_items where batch_id = b.id and decision = 'confirmed' and kind <> 'meter_reading' group by kind) q) as totals,
         (select count(*) from public.biz_opening_items i where i.batch_id = b.id) as items
    from public.biz_opening_reviewers r join public.biz_opening_batches b on b.id = r.batch_id join public.living_apartments a on a.id = r.apartment_id
   where r.user_id = auth.uid() and r.status = 'active' and r.expires_at > now();
create view public.biz_v_review_items with (security_barrier = true) as
  select i.id as item_id, i.batch_id, i.apartment_id, i.kind, i.label, f.flat_no, i.party_name, i.fund_code, i.basis, i.proposed_amount, i.decision, i.amount, i.evidence, i.decided_at
    from public.biz_opening_items i left join public.living_flats f on f.id = i.flat_id
   where exists (select 1 from public.biz_opening_reviewers r where r.batch_id = i.batch_id and r.user_id = auth.uid() and r.status = 'active' and r.expires_at > now());
create view public.biz_v_review_earlier_records with (security_barrier = true) as
  select x.id, b.id as batch_id, b.apartment_id, f.flat_no, x.record_type, x.month, x.occurred_on, x.amount, x.amount_basis, x.label, x.evidence
    from public.biz_legacy_records x join public.biz_opening_batches b on b.run_id = x.run_id left join public.living_flats f on f.id = x.flat_id
   where exists (select 1 from public.biz_opening_reviewers r where r.batch_id = b.id and r.user_id = auth.uid() and r.status = 'active' and r.expires_at > now());

-- ═══ 7. Privileges and assertions ═══
do $$
declare t text; f record;
begin
  foreach t in array array['biz_opening_reviewers', 'biz_opening_review_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach t in array array['biz_v_opening_reviewers', 'biz_v_opening_review_log', 'biz_v_my_reviews', 'biz_v_review_items', 'biz_v_review_earlier_records'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
      'biz_i_my_review', 'biz_i_opening_preparer', 'biz_i_trg_opening_review_finish', 'biz_opening_invite_reviewer', 'biz_opening_revoke_reviewer', 'biz_opening_accept_review', 'biz_opening_review_comment', 'biz_opening_review_decide', 'biz_opening_decide') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
