-- LIVING PACKAGE 7l (20261231999700): RESIDENT EXPENSE CLAIMS (R55). 17 December 2026. PROPOSED; local only until a separate approval.
-- The owner's decisions of 17 December ("Final Development and Security Completion" §4), all option (a):
--   1. Duplicates. A resident-funded claim is FLAGGED (never silently rejected) as a suspected duplicate when, on submission, another expense of the apartment has
--      the same paying flat, the same amount and an expense date within 7 days; or the same vendor (trimmed, case ignored), the same amount and a date within 7 days;
--      or the same document (SHA-256); or it is the claim's linked earlier claim. Approval waits until an administrator or treasurer who may decide the claim records a
--      review: "not a duplicate" (approval may then proceed) or "duplicate" (the claim is rejected, finally). A document already attached to a live expense (draft,
--      submitted, returned, approved, recognised) cannot be attached to a resident claim, nor a resident claim's document to another expense. A document of a REJECTED or
--      VOIDED expense can be used again only by the person who made that expense: the new claim is then linked to it (previous_claim_id) and flagged, so the person
--      deciding sees the earlier claim and its history. Recognition, liabilities and settlement keep their per-claim keys: a claim recognises once and every settlement
--      posts once, whatever happens to it before.
--   2. Who decides. For a resident-funded claim, nobody may approve, return, reject or review it who made it, submitted it, or holds a current membership or flat
--      relationship on the paying flat (the new system's relationships or the earlier memberships). Auditors and reviewers keep no approval power (administrator and
--      treasurer only, unchanged). When nobody eligible remains, the claim waits; waiting never approves. The approval policies (6a, 6y) apply unchanged to the eligible.
--   3. Rejection is final. Return for correction (new state `returned`) is the way to fix a claim. Rejected claims and their history are kept and never reopened or
--      overwritten. A later claim that follows a rejected one is linked to it: by the claimant (biz_update_expense_claim), by reusing its document, or automatically on
--      submission when the earlier claim matches.
--   Receipts. A claim made by a resident needs its bill or receipt before submission. A resident-funded expense recorded by an administrator or treasurer who may post
--      keeps its earlier behaviour (no receipt required), so existing management workflows are not changed by this package.
-- WHAT CHANGES
--   biz_expenses: state `returned`; columns claim_round (1 for every existing expense), suspected_duplicate (false), previous_claim_id, returned_by/at/reason.
--   biz_expense_approvals: column round (1 for every existing row); the unique key becomes (expense, approver, decision, round). Approvals of an earlier round never count.
--   New append-only tables: biz_expense_events (the claim's history), biz_expense_duplicate_matches, biz_expense_duplicate_reviews, biz_expense_round_policies (the
--   approval policy applied to a resubmission: the first round keeps biz_expense_policy_applied, which stays immutable).
--   Replaced, same signatures: biz_submit_expense (draft or returned; a resident claim needs a document; new round; duplicate detection), biz_approve_expense (round,
--   eligibility, duplicate review), biz_reject_expense (round, eligibility; also a returned claim), biz_add_expense_document (cross-expense document rules),
--   biz_expense_doc_access and biz_remove_expense_document (the `returned` state).
--   New: biz_return_expense, biz_update_expense_claim, biz_review_duplicate, biz_claim_decision_status (for signed-in users); biz_i_claim_block, biz_i_claim_event,
--   biz_i_claim_detect (internal). Views: biz_v_my_expense_claims, biz_v_my_claim_settlements, biz_v_my_claim_events (the resident's own flat), biz_v_expense_claim_review
--   (managers). The views use the per-row membership helpers (fnd_is_member, fnd_my_flat_ids, fnd_is_manager), present with or without the R46 set helpers.
-- NOTHING POSTS. Creating, submitting, returning, updating, rejecting, reviewing and approving write no ledger transaction; recognition and settlement are unchanged.
do $$
begin
  if to_regclass('public.biz_expense_events') is not null then raise exception 'this migration has already been applied'; end if;
  if to_regclass('public.biz_apartment_activations') is null then raise exception 'package 7k must be applied first'; end if;
  if md5((select prosrc from pg_proc where oid = 'public.biz_submit_expense(uuid)'::regprocedure)) <> 'c9ca2a4452bd3c16a21bbf4980a344e2'
     or md5((select prosrc from pg_proc where oid = 'public.biz_approve_expense(uuid)'::regprocedure)) <> '6ea1c07a3578f61a37a69e5bf9a09f99'
     or md5((select prosrc from pg_proc where oid = 'public.biz_reject_expense(uuid,text)'::regprocedure)) <> 'c559dc8dc900f36ee57f6ba0a78695ed'
     or md5((select prosrc from pg_proc where oid = 'public.biz_add_expense_document(uuid,text,text,text,bigint)'::regprocedure)) <> '110e1f9fba4d3bb7f43873351987ab1d'
     or md5((select prosrc from pg_proc where oid = 'public.biz_expense_doc_access(text,boolean)'::regprocedure)) <> '8112242aca4e31d5c90598ac4a4424a5'
     or md5((select prosrc from pg_proc where oid = 'public.biz_remove_expense_document(uuid,text)'::regprocedure)) <> '566f97427b8872334ab6c6e566dc0592'
  then raise exception 'an expense function is not the expected version: this package replaces exactly the reviewed versions'; end if;
  if (select count(*) from pg_constraint where conname in ('biz_expenses_status_check', 'biz_expense_approvals_expense_id_approver_decision_key')) <> 2 then raise exception 'the expected expense constraints are missing'; end if;
end $$;

-- ═══ 1. Columns and states ═══
alter table public.biz_expenses
  add column claim_round int not null default 1 check (claim_round >= 1),
  add column suspected_duplicate boolean not null default false,
  add column previous_claim_id uuid,
  add column returned_by uuid,
  add column returned_at timestamptz,
  add column returned_reason text check (returned_reason is null or length(trim(returned_reason)) between 10 and 300);
alter table public.biz_expenses add constraint biz_expenses_previous_claim_fk foreign key (previous_claim_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict;
alter table public.biz_expenses add constraint biz_expenses_previous_claim_not_self check (previous_claim_id is null or previous_claim_id <> id);
alter table public.biz_expenses drop constraint biz_expenses_status_check;
alter table public.biz_expenses add constraint biz_expenses_status_check check (status in ('draft', 'submitted', 'returned', 'approved', 'rejected', 'recognised', 'voided'));
alter table public.biz_expenses add constraint biz_expenses_returned_check check (status <> 'returned' or (returned_at is not null and returned_reason is not null));

alter table public.biz_expense_approvals add column round int not null default 1 check (round >= 1);
alter table public.biz_expense_approvals drop constraint biz_expense_approvals_expense_id_approver_decision_key;
alter table public.biz_expense_approvals add constraint biz_expense_approvals_round_key unique (expense_id, approver, decision, round);

-- ═══ 2. Append-only tables ═══
create table public.biz_expense_events (
  id bigint generated always as identity primary key,
  apartment_id uuid not null,
  expense_id uuid not null,
  round int not null check (round >= 1),
  action text not null check (action in ('submitted', 'resubmitted', 'returned', 'claim_updated', 'approval_recorded', 'approved', 'rejected', 'document_reused', 'duplicate_flagged', 'duplicate_cleared', 'duplicate_confirmed')),
  actor uuid,
  reason text,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict
);
create index biz_expense_events_expense on public.biz_expense_events (expense_id, id);

create table public.biz_expense_duplicate_matches (
  expense_id uuid not null,
  apartment_id uuid not null,
  round int not null check (round >= 1),
  matched_expense_id uuid not null,
  rule text not null check (rule in ('same_flat_amount_7d', 'same_vendor_amount_7d', 'same_document', 'previous_claim')),
  created_at timestamptz not null default now(),
  primary key (expense_id, round, matched_expense_id, rule),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  foreign key (matched_expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  check (matched_expense_id <> expense_id)
);

create table public.biz_expense_duplicate_reviews (
  id bigint generated always as identity primary key,
  expense_id uuid not null,
  apartment_id uuid not null,
  round int not null check (round >= 1),
  decision text not null check (decision in ('not_duplicate', 'duplicate')),
  reason text not null check (length(trim(reason)) between 10 and 300),
  reviewed_by uuid not null,
  reviewed_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict
);
create index biz_expense_duplicate_reviews_expense on public.biz_expense_duplicate_reviews (expense_id, round, id);

create table public.biz_expense_round_policies (
  expense_id uuid not null,
  apartment_id uuid not null,
  round int not null check (round >= 2),
  policy_id uuid,
  mode text not null check (mode in ('legacy', 'single', 'maker_checker', 'threshold')),
  threshold numeric,
  required_approvals int not null check (required_approvals in (1, 2)),
  applied_at timestamptz not null default now(),
  primary key (expense_id, round),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  foreign key (policy_id, apartment_id) references public.biz_approval_policies (id, apartment_id) on delete restrict
);

do $$
declare t text;
begin
  foreach t in array array['biz_expense_events', 'biz_expense_duplicate_matches', 'biz_expense_duplicate_reviews', 'biz_expense_round_policies'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.biz_i_forbid_change()', t || '_immutable', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.biz_i_forbid_change()', t || '_no_truncate', t);
  end loop;
end $$;

-- ═══ 3. Internal helpers ═══
-- why p_user may not decide this claim (null: they may, as far as the claim is concerned; the administrator or treasurer role is checked by the caller)
create function public.biz_i_claim_block(p_expense uuid, p_user uuid) returns text language sql stable security definer set search_path = '' as $$
  select case
    when e.id is null or e.paid_by_flat_id is null then null
    when p_user = e.created_by then 'the person who made this claim cannot decide it'
    when p_user = e.submitted_by then 'the person who submitted this claim cannot decide it'
    when exists (select 1 from public.fnd_flat_relationships r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                 where r.apartment_id = e.apartment_id and r.flat_id = e.paid_by_flat_id and m.user_id = p_user and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date)
      or exists (select 1 from public.living_memberships l where l.apartment_id = e.apartment_id and l.flat_id = e.paid_by_flat_id and l.user_id = p_user)
      then 'a member of the flat that paid cannot decide this claim: it needs an administrator or treasurer from outside the flat'
    else null end
  from (select 1) one left join public.biz_expenses e on e.id = p_expense
$$;

create function public.biz_i_claim_event(p_apartment uuid, p_expense uuid, p_round int, p_action text, p_reason text, p_detail jsonb) returns void language sql volatile security definer set search_path = '' as $$
  insert into public.biz_expense_events (apartment_id, expense_id, round, action, actor, reason, detail) values (p_apartment, p_expense, p_round, p_action, auth.uid(), p_reason, coalesce(p_detail, '{}'::jsonb))
$$;

-- duplicate detection for the claim's CURRENT round: records the matches and links an earlier rejected or voided claim of the same person or flat; returns the number of matching expenses
create function public.biz_i_claim_detect(p_expense uuid) returns int language plpgsql volatile security definer set search_path = '' as $$
declare e public.biz_expenses; v_prev uuid; n int;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null or e.paid_by_flat_id is null then return 0; end if;
  -- candidates: every other expense of the apartment, except the voided original this claim corrects (biz_correct_expense)
  create temporary table if not exists pg_temp.claim_match (matched uuid, rule text) on commit drop;
  delete from pg_temp.claim_match;
  insert into pg_temp.claim_match
  select o.id, 'same_flat_amount_7d' from public.biz_expenses o
   where o.apartment_id = e.apartment_id and o.id <> e.id and o.paid_by_flat_id = e.paid_by_flat_id and o.amount = e.amount and abs(o.expense_date - e.expense_date) <= 7
  union
  select o.id, 'same_vendor_amount_7d' from public.biz_expenses o
   where o.apartment_id = e.apartment_id and o.id <> e.id and nullif(lower(trim(e.vendor_name)), '') is not null and lower(trim(o.vendor_name)) = lower(trim(e.vendor_name)) and o.amount = e.amount and abs(o.expense_date - e.expense_date) <= 7
  union
  select distinct o.expense_id, 'same_document' from public.biz_expense_documents d join public.biz_expense_documents o on o.apartment_id = d.apartment_id and o.sha256 = d.sha256 and o.expense_id <> d.expense_id
   where d.expense_id = e.id and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id);
  delete from pg_temp.claim_match m using public.biz_expense_corrections c where c.original_expense_id = m.matched and c.replacement_expense_id = e.id;
  -- decision 3: a later claim references the earlier rejected (or voided) claim it follows
  v_prev := e.previous_claim_id;
  if v_prev is null then
    select o.id into v_prev from pg_temp.claim_match m join public.biz_expenses o on o.id = m.matched
     where o.status in ('rejected', 'voided') and (o.created_by = e.created_by or o.paid_by_flat_id = e.paid_by_flat_id) order by o.created_at desc, o.id limit 1;
    if v_prev is not null then update public.biz_expenses set previous_claim_id = v_prev where id = e.id; end if;
  end if;
  if v_prev is not null and not exists (select 1 from public.biz_expense_corrections c where c.original_expense_id = v_prev and c.replacement_expense_id = e.id) then
    insert into pg_temp.claim_match values (v_prev, 'previous_claim');
  end if;
  insert into public.biz_expense_duplicate_matches (expense_id, apartment_id, round, matched_expense_id, rule)
  select distinct e.id, e.apartment_id, e.claim_round, m.matched, m.rule from pg_temp.claim_match m on conflict do nothing;
  select count(distinct matched)::int into n from pg_temp.claim_match;
  return n;
end $$;

-- ═══ 4. Replaced functions (same signatures) ═══
create or replace function public.biz_submit_expense(p_expense uuid) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; pol jsonb; v_round int; n int := 0;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (e.created_by = auth.uid() or public.fnd_can_post(e.apartment_id)) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status not in ('draft', 'returned') then raise exception 'only a draft or a claim returned for correction can be submitted' using errcode = '55000'; end if;
  if e.funding = 'resident' and not public.biz_i_is_poster(e.apartment_id, e.created_by) and not exists (select 1 from public.biz_expense_documents d where d.expense_id = e.id and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id)) then
    raise exception 'attach the bill or receipt before submitting the claim' using errcode = '55000';
  end if;
  v_round := case when e.status = 'returned' then e.claim_round + 1 else e.claim_round end;
  update public.biz_expenses set status = 'submitted', submitted_by = auth.uid(), submitted_at = now(), claim_round = v_round, suspected_duplicate = false where id = e.id;
  pol := public.biz_i_policy_for(e.apartment_id, e.amount);
  if v_round = 1 then
    insert into public.biz_expense_policy_applied (expense_id, apartment_id, policy_id, mode, threshold, required_approvals)
    values (e.id, e.apartment_id, (pol->>'policy_id')::uuid, pol->>'mode', (pol->>'threshold')::numeric, (pol->>'required')::int);
  else
    insert into public.biz_expense_round_policies (expense_id, apartment_id, round, policy_id, mode, threshold, required_approvals)
    values (e.id, e.apartment_id, v_round, (pol->>'policy_id')::uuid, pol->>'mode', (pol->>'threshold')::numeric, (pol->>'required')::int);
  end if;
  perform public.fnd_audit(e.apartment_id, 'expense_submitted', 'expense', e.id::text, jsonb_build_object('policy', pol->>'mode', 'required_approvals', (pol->>'required')::int, 'round', v_round));
  perform public.biz_i_claim_event(e.apartment_id, e.id, v_round, case when v_round = 1 then 'submitted' else 'resubmitted' end, null, jsonb_build_object('amount', e.amount));
  if e.funding = 'resident' then
    n := public.biz_i_claim_detect(e.id);
    if n > 0 then
      update public.biz_expenses set suspected_duplicate = true where id = e.id;
      perform public.biz_i_claim_event(e.apartment_id, e.id, v_round, 'duplicate_flagged', null, jsonb_build_object('matches', n));
      perform public.fnd_audit(e.apartment_id, 'expense_duplicate_flagged', 'expense', e.id::text, jsonb_build_object('round', v_round, 'matches', n));
    end if;
  end if;
end $$;

create or replace function public.biz_approve_expense(p_expense uuid) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_mode text; v_req int; v_threshold numeric; v_count int; v_block text; v_rev public.biz_expense_duplicate_reviews;
begin
  select * into e from public.biz_expenses where id = p_expense for update;     -- one approval at a time per expense: concurrent approvals queue here
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'submitted' then raise exception 'only a submitted expense can be approved' using errcode = '55000'; end if;
  if e.recovery_decision = 'undecided' then raise exception 'an explicit recovery treatment (none or recover) is required before approval' using errcode = '55000'; end if;
  v_block := public.biz_i_claim_block(e.id, auth.uid());
  if v_block is not null then raise exception '%', v_block using errcode = '42501'; end if;
  if e.suspected_duplicate then
    select * into v_rev from public.biz_expense_duplicate_reviews where expense_id = e.id and round = e.claim_round order by id desc limit 1;
    if v_rev.id is null or v_rev.decision <> 'not_duplicate' or exists (select 1 from public.biz_expense_duplicate_matches m where m.expense_id = e.id and m.round = e.claim_round and m.created_at > v_rev.reviewed_at) then
      raise exception 'this claim may duplicate another expense: an administrator or treasurer who may decide it must review it first' using errcode = '55000';
    end if;
  end if;
  if e.claim_round = 1 then select mode, required_approvals, threshold into v_mode, v_req, v_threshold from public.biz_expense_policy_applied where expense_id = e.id;
  else select mode, required_approvals, threshold into v_mode, v_req, v_threshold from public.biz_expense_round_policies where expense_id = e.id and round = e.claim_round; end if;
  v_mode := coalesce(v_mode, 'legacy'); v_req := coalesce(v_req, 1);
  if exists (select 1 from public.biz_expense_approvals where expense_id = e.id and approver = auth.uid() and decision = 'approve' and round = e.claim_round) then raise exception 'you have already approved this expense' using errcode = '23505'; end if;
  -- who may approve: the submitter only where the policy allows it (a resident claim's submitter never: biz_i_claim_block)
  if e.submitted_by = auth.uid() then
    if v_mode = 'maker_checker' or (v_mode = 'threshold' and v_req = 2) then raise exception 'an expense cannot be approved by the person who submitted it under this approval policy' using errcode = '42501'; end if;
    if v_mode = 'legacy' and not public.biz_i_alone_ok(e.apartment_id) then raise exception 'an expense cannot be approved by the person who submitted it' using errcode = '42501'; end if;
  end if;
  select count(*)::int into v_count from public.biz_expense_approvals where expense_id = e.id and decision = 'approve' and round = e.claim_round;
  insert into public.biz_expense_approvals (apartment_id, expense_id, approver, decision, policy_mode, threshold, required_approvals, approval_no, round) values (e.apartment_id, e.id, auth.uid(), 'approve', v_mode, v_threshold, v_req, v_count + 1, e.claim_round);
  -- approvals from people who can no longer approve, or may not decide this claim, do not count towards completion
  if (select count(*) from public.biz_expense_approvals x where x.expense_id = e.id and x.decision = 'approve' and x.round = e.claim_round and public.biz_i_is_poster(e.apartment_id, x.approver) and public.biz_i_claim_block(e.id, x.approver) is null) >= v_req then
    update public.biz_expenses set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = e.id;
    perform public.fnd_audit(e.apartment_id, 'expense_approved', 'expense', e.id::text, jsonb_build_object('policy', v_mode, 'threshold', v_threshold, 'required_approvals', v_req, 'approvals', v_count + 1, 'round', e.claim_round));
    perform public.biz_i_claim_event(e.apartment_id, e.id, e.claim_round, 'approved', null, jsonb_build_object('approvals', v_count + 1));
  else
    perform public.fnd_audit(e.apartment_id, 'expense_approval_recorded', 'expense', e.id::text, jsonb_build_object('policy', v_mode, 'required_approvals', v_req, 'approvals', v_count + 1, 'round', e.claim_round));
    perform public.biz_i_claim_event(e.apartment_id, e.id, e.claim_round, 'approval_recorded', null, jsonb_build_object('approvals', v_count + 1, 'required', v_req));
  end if;
end $$;

create or replace function public.biz_reject_expense(p_expense uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_mode text; v_req int; v_threshold numeric; v_block text;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status not in ('submitted', 'approved', 'returned') then raise exception 'only a submitted, returned or approved expense can be rejected (a recognised one is voided)' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  v_block := public.biz_i_claim_block(e.id, auth.uid());
  if v_block is not null then raise exception '%', v_block using errcode = '42501'; end if;
  if e.claim_round = 1 then select mode, required_approvals, threshold into v_mode, v_req, v_threshold from public.biz_expense_policy_applied where expense_id = e.id;
  else select mode, required_approvals, threshold into v_mode, v_req, v_threshold from public.biz_expense_round_policies where expense_id = e.id and round = e.claim_round; end if;
  update public.biz_expenses set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(), rejected_reason = p_reason where id = e.id;
  insert into public.biz_expense_approvals (apartment_id, expense_id, approver, decision, policy_mode, threshold, required_approvals, note, round) values (e.apartment_id, e.id, auth.uid(), 'reject', coalesce(v_mode, 'legacy'), v_threshold, coalesce(v_req, 1), p_reason, e.claim_round)
  on conflict (expense_id, approver, decision, round) do nothing;
  perform public.fnd_audit(e.apartment_id, 'expense_rejected', 'expense', e.id::text, jsonb_build_object('reason', p_reason, 'round', e.claim_round));
  perform public.biz_i_claim_event(e.apartment_id, e.id, e.claim_round, 'rejected', p_reason, '{}'::jsonb);
end $$;

create or replace function public.biz_add_expense_document(p_expense uuid, p_path text, p_sha256 text, p_mime text, p_bytes bigint) returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v uuid; o record; v_reused uuid;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (public.fnd_can_post(e.apartment_id) or e.created_by = auth.uid()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status in ('rejected', 'voided') then raise exception 'documents cannot be added to a % expense', e.status using errcode = '55000'; end if;
  if p_mime not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'only PDF, JPEG or PNG documents are accepted' using errcode = '22023'; end if;
  if p_bytes is null or p_bytes < 1 or p_bytes > 5242880 then raise exception 'a document must be between 1 byte and 5 MB' using errcode = '22023'; end if;
  if p_path is null or p_path !~ ('^' || e.apartment_id::text || '/' || e.id::text || '/[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$') then raise exception 'the storage path is not valid for this expense' using errcode = '22023'; end if;
  if (select count(*) from public.biz_expense_documents d where d.expense_id = e.id and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id)) >= 10 then raise exception 'at most 10 documents per expense' using errcode = '23514'; end if;
  if exists (select 1 from public.biz_expense_documents d where d.expense_id = e.id and d.sha256 = p_sha256 and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id)) then raise exception 'that document is already attached' using errcode = '23505'; end if;
  -- the same document on another expense of the apartment (R55 decision 1): resident claims only, either side. A live expense keeps it; a rejected or voided expense lets
  -- only the person who made it use it again (its removed documents count too); the voided original of a correction passes its documents to the replacement.
  for o in select x.id, x.status, x.created_by, x.funding, exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id) as removed
             from public.biz_expense_documents d join public.biz_expenses x on x.id = d.expense_id
            where d.apartment_id = e.apartment_id and d.sha256 = p_sha256 and d.expense_id <> e.id
            order by x.created_at desc, x.id loop
    continue when e.funding <> 'resident' and o.funding <> 'resident';
    continue when exists (select 1 from public.biz_expense_corrections c where c.original_expense_id = o.id and c.replacement_expense_id = e.id);
    if o.status in ('rejected', 'voided') then
      if o.created_by is distinct from e.created_by then raise exception 'this document belongs to an expense that was % ; only the person who made that claim can use it again', o.status using errcode = '23505'; end if;
      v_reused := coalesce(v_reused, o.id);
    elsif not o.removed then
      raise exception 'this document is already attached to another expense in this apartment' using errcode = '23505';
    end if;
  end loop;
  if v_reused is not null then
    if e.status not in ('draft', 'returned', 'submitted') then raise exception 'a document of an earlier claim can be added only before the claim is approved' using errcode = '55000'; end if;
    if e.previous_claim_id is null then update public.biz_expenses set previous_claim_id = v_reused where id = e.id; end if;
    if e.status = 'submitted' then
      insert into public.biz_expense_duplicate_matches (expense_id, apartment_id, round, matched_expense_id, rule) values (e.id, e.apartment_id, e.claim_round, v_reused, 'same_document') on conflict do nothing;
      update public.biz_expenses set suspected_duplicate = true where id = e.id;
    end if;
  end if;
  insert into public.biz_expense_documents (apartment_id, expense_id, storage_path, sha256, mime_type, bytes, added_by) values (e.apartment_id, e.id, p_path, p_sha256, p_mime, p_bytes, auth.uid()) returning id into v;
  perform public.fnd_audit(e.apartment_id, 'expense_document_added', 'expense', e.id::text, jsonb_build_object('sha256', p_sha256, 'mime', p_mime, 'bytes', p_bytes, 'reused_from', v_reused));
  if v_reused is not null then perform public.biz_i_claim_event(e.apartment_id, e.id, e.claim_round, 'document_reused', null, jsonb_build_object('earlier_claim', v_reused)); end if;
  return v;
end $$;

create or replace function public.biz_expense_doc_access(p_path text, p_write boolean) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare parts text[]; v_ap uuid; v_ex uuid; e public.biz_expenses;
begin
  if auth.uid() is null or p_path is null then return false; end if;
  parts := string_to_array(p_path, '/');
  if array_length(parts, 1) <> 3 then return false; end if;
  begin v_ap := parts[1]::uuid; v_ex := parts[2]::uuid; exception when others then return false; end;
  select * into e from public.biz_expenses where id = v_ex and apartment_id = v_ap;
  if e.id is null then
    if not exists (select 1 from public.biz_money_entries m where m.id = v_ex and m.apartment_id = v_ap and m.status <> 'rejected') or not public.fnd_can_post(v_ap) then return false; end if;
    if p_write then return parts[3] ~ '^[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$'; end if;
    return exists (select 1 from public.biz_money_entry_documents d where d.storage_path = p_path and d.removed_at is null);
  end if;
  if not (public.fnd_can_post(v_ap) or e.created_by = auth.uid()) then return false; end if;
  if p_write then return e.status in ('draft', 'submitted', 'returned', 'approved', 'recognised') and parts[3] ~ '^[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$'; end if;
  return exists (select 1 from public.biz_expense_documents d where d.storage_path = p_path and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id));
end $$;

create or replace function public.biz_remove_expense_document(p_document uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare d public.biz_expense_documents; e public.biz_expenses;
begin
  select * into d from public.biz_expense_documents where id = p_document;
  if d.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  select * into e from public.biz_expenses where id = d.expense_id;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (public.fnd_can_post(d.apartment_id) or (e.created_by = auth.uid() and e.status in ('draft', 'returned'))) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_expense_document_removals where document_id = d.id) then raise exception 'that document was already removed' using errcode = '23505'; end if;
  insert into public.biz_expense_document_removals (document_id, apartment_id, reason, removed_by) values (d.id, d.apartment_id, p_reason, auth.uid());
  perform public.fnd_audit(d.apartment_id, 'expense_document_removed', 'expense', d.expense_id::text, jsonb_build_object('document', d.id, 'reason', p_reason));
end $$;

-- ═══ 5. New client functions ═══
create function public.biz_return_expense(p_expense uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_block text;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  v_block := public.biz_i_claim_block(e.id, auth.uid());
  if v_block is not null then raise exception '%', v_block using errcode = '42501'; end if;
  if e.status <> 'submitted' then raise exception 'only a submitted claim can be returned for correction' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) not between 10 and 300 then raise exception 'say what needs correcting (10 to 300 characters)' using errcode = '22023'; end if;
  update public.biz_expenses set status = 'returned', returned_by = auth.uid(), returned_at = now(), returned_reason = trim(p_reason) where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'expense_returned', 'expense', e.id::text, jsonb_build_object('reason', trim(p_reason), 'round', e.claim_round));
  perform public.biz_i_claim_event(e.apartment_id, e.id, e.claim_round, 'returned', trim(p_reason), '{}'::jsonb);
end $$;

create function public.biz_update_expense_claim(p_expense uuid, p_amount numeric default null, p_expense_date date default null, p_category text default null, p_vendor_name text default null, p_description text default null, p_previous_claim uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; n public.biz_expenses; v_digits int;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if e.created_by is distinct from auth.uid() then raise exception 'only the person who made this claim can change it' using errcode = '42501'; end if;
  if e.status not in ('draft', 'returned') then raise exception 'a claim can be changed only as a draft or when returned for correction' using errcode = '55000'; end if;
  if p_amount is not null then
    if p_amount <= 0 then raise exception 'the amount must be greater than zero' using errcode = '22023'; end if;
    v_digits := public.biz_i_digits(e.apartment_id, coalesce(p_expense_date, e.recognition_date));
    if p_amount <> round(p_amount, v_digits) then raise exception 'the amount has more decimals than the currency allows' using errcode = '22023'; end if;
  end if;
  if p_expense_date is not null and p_expense_date > current_date + 1 then raise exception 'the date paid cannot be in the future' using errcode = '22023'; end if;
  if p_category is not null and not exists (select 1 from public.biz_expense_categories where code = p_category and active and (apartment_id is null or apartment_id = e.apartment_id)) then raise exception 'unknown expense category %', p_category using errcode = '22023'; end if;
  if p_description is not null and length(trim(p_description)) not between 1 and 500 then raise exception 'the description must be 1 to 500 characters' using errcode = '22023'; end if;
  if p_vendor_name is not null and e.party_id is not null then raise exception 'this expense names a registered vendor; its name cannot be typed over' using errcode = '22023'; end if;
  if p_previous_claim is not null and not exists (select 1 from public.biz_expenses o where o.id = p_previous_claim and o.apartment_id = e.apartment_id and o.id <> e.id and o.status in ('rejected', 'voided')
                                                   and (o.created_by = e.created_by or (e.paid_by_flat_id is not null and o.paid_by_flat_id = e.paid_by_flat_id))) then
    raise exception 'the earlier claim must be a rejected or voided claim of yours or of your flat in this apartment' using errcode = '22023';
  end if;
  update public.biz_expenses set
    amount = coalesce(p_amount, amount),
    recognition_date = case when p_expense_date is not null and recognition_date = expense_date then p_expense_date else recognition_date end,
    expense_date = coalesce(p_expense_date, expense_date),
    category_code = coalesce(p_category, category_code),
    vendor_name = case when p_vendor_name is null then vendor_name else nullif(trim(p_vendor_name), '') end,
    description = coalesce(trim(p_description), description),
    previous_claim_id = coalesce(p_previous_claim, previous_claim_id)
  where id = e.id returning * into n;
  perform public.fnd_audit(e.apartment_id, 'expense_claim_updated', 'expense', e.id::text, jsonb_build_object(
    'before', jsonb_build_object('amount', e.amount, 'expense_date', e.expense_date, 'category', e.category_code, 'vendor', e.vendor_name, 'description', e.description, 'previous_claim', e.previous_claim_id),
    'after', jsonb_build_object('amount', n.amount, 'expense_date', n.expense_date, 'category', n.category_code, 'vendor', n.vendor_name, 'description', n.description, 'previous_claim', n.previous_claim_id)));
  perform public.biz_i_claim_event(e.apartment_id, e.id, e.claim_round, 'claim_updated', null, jsonb_build_object('amount_before', e.amount, 'amount_after', n.amount));
end $$;

create function public.biz_review_duplicate(p_expense uuid, p_decision text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_block text;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  v_block := public.biz_i_claim_block(e.id, auth.uid());
  if v_block is not null then raise exception '%', v_block using errcode = '42501'; end if;
  if e.status <> 'submitted' or not e.suspected_duplicate then raise exception 'only a submitted claim flagged as a possible duplicate can be reviewed' using errcode = '55000'; end if;
  if p_decision not in ('not_duplicate', 'duplicate') then raise exception 'the decision is not_duplicate or duplicate' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) not between 10 and 300 then raise exception 'give the reason for the decision (10 to 300 characters)' using errcode = '22023'; end if;
  insert into public.biz_expense_duplicate_reviews (expense_id, apartment_id, round, decision, reason, reviewed_by) values (e.id, e.apartment_id, e.claim_round, p_decision, trim(p_reason), auth.uid());
  perform public.fnd_audit(e.apartment_id, 'expense_duplicate_reviewed', 'expense', e.id::text, jsonb_build_object('decision', p_decision, 'reason', trim(p_reason), 'round', e.claim_round));
  if p_decision = 'not_duplicate' then
    perform public.biz_i_claim_event(e.apartment_id, e.id, e.claim_round, 'duplicate_cleared', trim(p_reason), '{}'::jsonb);
  else
    perform public.biz_i_claim_event(e.apartment_id, e.id, e.claim_round, 'duplicate_confirmed', trim(p_reason), '{}'::jsonb);
    perform public.biz_reject_expense(e.id, 'Duplicate claim: ' || trim(p_reason));
  end if;
end $$;

-- for the manager screen: may the caller decide this claim, why not, and how many administrators or treasurers could
create function public.biz_claim_decision_status(p_expense uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e public.biz_expenses; v_block text; v_n int;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null or auth.uid() is null or not public.fnd_is_manager(e.apartment_id) then return null; end if;
  v_block := case when not public.fnd_can_post(e.apartment_id) then 'only an administrator or treasurer can decide expenses' else public.biz_i_claim_block(e.id, auth.uid()) end;
  select count(distinct m.user_id)::int into v_n from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
   where r.apartment_id = e.apartment_id and r.role in ('admin', 'treasurer') and r.valid_during @> current_date and m.status = 'active' and m.valid_during @> current_date and public.biz_i_claim_block(e.id, m.user_id) is null;
  return jsonb_build_object('may_decide', v_block is null, 'reason', v_block, 'eligible_deciders', v_n);
end $$;

-- ═══ 6. Views ═══
-- the caller's own claims: made by them, or paid by a flat they belong to, in an apartment they are a member of
create view public.biz_v_my_expense_claims with (security_barrier = true) as
select e.id as expense_id, e.apartment_id, e.paid_by_flat_id as flat_id, f.flat_no, e.category_code, e.vendor_name, e.description, e.amount, e.expense_date, e.status, e.claim_round,
       (e.status = 'submitted' and e.suspected_duplicate) as under_review, e.previous_claim_id, e.returned_reason, e.returned_at, e.rejected_reason, e.rejected_at,
       e.created_at, e.submitted_at, e.approved_at, e.recognised_at, e.voided_at, (e.created_by = auth.uid()) as made_by_me,
       (select count(*)::int from public.biz_expense_documents d where d.expense_id = e.id and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id)) as documents,
       coalesce((select sum(p.amount) from public.biz_expense_payments p where p.expense_id = e.id and p.status = 'posted' and p.kind = 'direct_reimbursement'), 0) as reimbursed,
       coalesce((select sum(p.amount) from public.biz_expense_payments p where p.expense_id = e.id and p.status = 'posted' and p.kind = 'bill_adjustment'), 0) as adjusted_against_bills,
       case when e.status = 'recognised' then e.amount - coalesce((select sum(p.amount) from public.biz_expense_payments p where p.expense_id = e.id and p.status = 'posted'), 0) else 0 end as outstanding
  from public.biz_expenses e join public.living_flats f on f.id = e.paid_by_flat_id
 where e.funding = 'resident'
   and public.fnd_is_member(e.apartment_id)
   and (e.created_by = auth.uid() or e.paid_by_flat_id in (select public.fnd_my_flat_ids(e.apartment_id)));

create view public.biz_v_my_claim_settlements with (security_barrier = true) as
select p.id as settlement_id, p.expense_id, p.apartment_id, p.kind, p.amount, p.paid_date, p.status, p.recorded_at
  from public.biz_expense_payments p join public.biz_expenses e on e.id = p.expense_id
 where e.funding = 'resident' and p.kind in ('direct_reimbursement', 'bill_adjustment')
   and public.fnd_is_member(e.apartment_id)
   and (e.created_by = auth.uid() or e.paid_by_flat_id in (select public.fnd_my_flat_ids(e.apartment_id)));

-- the claim's history for the claimant; who decided is not shown, and the duplicate flags carry no detail of other claims
create view public.biz_v_my_claim_events with (security_barrier = true) as
select v.id as event_id, v.expense_id, v.apartment_id, v.round, v.action, case when v.action in ('returned', 'rejected') then v.reason else null end as reason, v.at
  from public.biz_expense_events v join public.biz_expenses e on e.id = v.expense_id
 where e.funding = 'resident' and v.action in ('submitted', 'resubmitted', 'returned', 'claim_updated', 'approved', 'rejected', 'duplicate_flagged', 'duplicate_cleared', 'document_reused')
   and public.fnd_is_member(e.apartment_id)
   and (e.created_by = auth.uid() or e.paid_by_flat_id in (select public.fnd_my_flat_ids(e.apartment_id)));

-- managers (administrator, treasurer, secretary, auditor): every resident claim of their apartments, with its matches, earlier claim, history and whether the caller may decide it
create view public.biz_v_expense_claim_review with (security_barrier = true) as
select e.id as expense_id, e.apartment_id, e.paid_by_flat_id as flat_id, e.status, e.claim_round, e.amount, e.expense_date, e.vendor_name, e.description, e.suspected_duplicate,
       (select r.decision from public.biz_expense_duplicate_reviews r where r.expense_id = e.id and r.round = e.claim_round order by r.id desc limit 1) as review_decision,
       (e.status = 'submitted' and e.suspected_duplicate and not coalesce((select r.decision = 'not_duplicate' and not exists (select 1 from public.biz_expense_duplicate_matches m where m.expense_id = e.id and m.round = e.claim_round and m.created_at > r.reviewed_at)
                                                                         from public.biz_expense_duplicate_reviews r where r.expense_id = e.id and r.round = e.claim_round order by r.id desc limit 1), false)) as review_needed,
       coalesce((select jsonb_agg(jsonb_build_object('expense_id', o.id, 'rule', m.rule, 'status', o.status, 'amount', o.amount, 'expense_date', o.expense_date, 'flat_id', o.paid_by_flat_id, 'vendor_name', o.vendor_name, 'rejected_reason', o.rejected_reason) order by m.rule, o.expense_date)
                   from public.biz_expense_duplicate_matches m join public.biz_expenses o on o.id = m.matched_expense_id where m.expense_id = e.id and m.round = e.claim_round), '[]'::jsonb) as matches,
       case when e.previous_claim_id is null then null else (select jsonb_build_object('expense_id', o.id, 'status', o.status, 'amount', o.amount, 'expense_date', o.expense_date, 'description', o.description, 'rejected_reason', o.rejected_reason,
              'history', coalesce((select jsonb_agg(jsonb_build_object('round', v.round, 'action', v.action, 'reason', v.reason, 'at', v.at) order by v.id) from public.biz_expense_events v where v.expense_id = o.id), '[]'::jsonb))
            from public.biz_expenses o where o.id = e.previous_claim_id) end as previous_claim,
       coalesce((select jsonb_agg(jsonb_build_object('round', v.round, 'action', v.action, 'reason', v.reason, 'at', v.at) order by v.id) from public.biz_expense_events v where v.expense_id = e.id), '[]'::jsonb) as history,
       public.biz_claim_decision_status(e.id) as decision
  from public.biz_expenses e
 where e.funding = 'resident' and public.fnd_is_manager(e.apartment_id);

-- ═══ 7. Privileges ═══
do $$
declare s text;
begin
  foreach s in array array['public.biz_i_claim_block(uuid,uuid)', 'public.biz_i_claim_event(uuid,uuid,integer,text,text,jsonb)', 'public.biz_i_claim_detect(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', s);
  end loop;
  foreach s in array array['public.biz_return_expense(uuid,text)', 'public.biz_update_expense_claim(uuid,numeric,date,text,text,text,uuid)', 'public.biz_review_duplicate(uuid,text,text)', 'public.biz_claim_decision_status(uuid)',
                           'public.biz_submit_expense(uuid)', 'public.biz_approve_expense(uuid)', 'public.biz_reject_expense(uuid,text)', 'public.biz_add_expense_document(uuid,text,text,text,bigint)', 'public.biz_remove_expense_document(uuid,text)'] loop
    execute format('revoke all on function %s from public, anon', s);
    execute format('grant execute on function %s to authenticated', s);
  end loop;
  foreach s in array array['biz_v_my_expense_claims', 'biz_v_my_claim_settlements', 'biz_v_my_claim_events', 'biz_v_expense_claim_review'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', s);
    execute format('grant select on public.%I to authenticated', s);
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if has_function_privilege('anon', 'public.biz_expense_doc_access(text,boolean)', 'EXECUTE') then raise exception 'the document access check is callable by anonymous users'; end if;
end $$;
