-- NIVENXA LIVING: FINANCIAL POSTING PERMISSIONS (package 6v, v1). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 6u. It edits no earlier file and changes no financial record.
--   1. The seven low-level posting functions (fnd_post_*) were callable by every signed-in manager. Calling one directly skipped expense approval, payment rules and every other business check. They become internal: only the business functions, which run as the owner and make their own checks, may use them.
--   2. One administrator could switch the expense approval rule to "single", approve their own expense and switch it back. When more than one person can approve, making the rule weaker now needs a second authorised person. Making it stricter stays immediate. Where only one person can approve there is nobody to ask, so nothing changes.
--   3. The recovery decision (whether flats pay for the expense) could be changed after the expense was approved. It is now fixed by the approval.
do $$
begin
  if to_regclass('public.biz_opening_batches') is null then raise exception 'package 6u must be applied first'; end if;
  if to_regclass('public.biz_approval_policy_requests') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Low-level posting is internal ═══
do $$
declare f record; r text; n int := 0;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fnd\_post\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    foreach r in array array['service_role'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if; end loop;
    n := n + 1;
  end loop;
  if n <> 7 then raise exception 'expected 7 low-level posting functions, found %', n; end if;
end $$;

-- ═══ 2. Weakening the expense approval rule needs a second person ═══
create table public.biz_approval_policy_requests (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  base_policy_id uuid,                                   -- the rule in force when it was asked for (null: none set yet)
  mode text not null check (mode in ('single', 'maker_checker', 'threshold')),
  threshold numeric(20, 3) check (threshold is null or threshold > 0),
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected', 'withdrawn')),
  requested_by uuid not null, requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text, policy_id uuid,
  check ((mode = 'threshold') = (threshold is not null)),
  check ((status = 'waiting') = (decided_at is null)),
  check ((status = 'approved') = (policy_id is not null)),
  check (status not in ('approved', 'rejected') or decided_by <> requested_by),
  foreign key (base_policy_id, apartment_id) references public.biz_approval_policies (id, apartment_id) on delete restrict,
  foreign key (policy_id, apartment_id) references public.biz_approval_policies (id, apartment_id) on delete restrict
);
create unique index biz_approval_policy_requests_one_waiting on public.biz_approval_policy_requests (apartment_id) where status = 'waiting';
create trigger biz_approval_policy_requests_no_delete before delete on public.biz_approval_policy_requests for each row execute function public.biz_i_forbid_change();

create function public.biz_i_policy_current(p_apartment uuid) returns public.biz_approval_policies language sql stable security definer set search_path = '' as $$
  select * from public.biz_approval_policies where apartment_id = p_apartment order by set_at desc, id desc limit 1
$$;
-- true unless the new rule is at least as strict as the one in force for EVERY amount. No rule set yet means: the submitter may not approve while two or more people can.
create function public.biz_i_policy_weaker(p_apartment uuid, p_mode text, p_threshold numeric) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c public.biz_approval_policies := public.biz_i_policy_current(p_apartment);
begin
  if c.id is null then return p_mode <> 'maker_checker'; end if;
  if c.mode = 'single' then return false; end if;
  if c.mode = 'maker_checker' then return p_mode <> 'maker_checker'; end if;
  return not (p_mode = 'threshold' and p_threshold <= c.threshold);
end $$;
create function public.biz_i_policy_check(p_apartment uuid, p_mode text, p_threshold numeric, p_reason text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p_mode, '') not in ('single', 'maker_checker', 'threshold') then raise exception 'the mode must be single, maker_checker or threshold' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if (p_mode = 'threshold') <> (p_threshold is not null) or (p_threshold is not null and p_threshold <= 0) then raise exception 'a threshold amount (greater than zero) is required for the threshold policy and for no other' using errcode = '22023'; end if;
  if p_threshold is not null and p_threshold <> round(p_threshold, public.biz_i_digits(p_apartment, current_date)) then raise exception 'the threshold has more decimals than the currency allows' using errcode = '22023'; end if;
end $$;
create function public.biz_i_policy_install(p_apartment uuid, p_mode text, p_threshold numeric, p_reason text, p_by uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if p_mode in ('maker_checker', 'threshold') and public.biz_i_posters(p_apartment) < 2 then raise exception 'at least two people who can approve are needed before independent approval can be required' using errcode = '55000'; end if;
  -- clock_timestamp: two rules set in one transaction must still have an order
  insert into public.biz_approval_policies (apartment_id, mode, threshold, reason, set_by, set_at) values (p_apartment, p_mode, p_threshold, trim(p_reason), p_by, clock_timestamp()) returning id into v;
  perform public.fnd_audit(p_apartment, 'approval_policy_set', 'approval_policy', v::text, jsonb_build_object('mode', p_mode, 'threshold', p_threshold, 'reason', trim(p_reason)));
  return v;
end $$;
create or replace function public.biz_set_approval_policy(p_apartment uuid, p_mode text, p_threshold numeric, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform public.biz_i_policy_check(p_apartment, p_mode, p_threshold, p_reason);
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if public.biz_i_posters(p_apartment) > 1 and public.biz_i_policy_weaker(p_apartment, p_mode, p_threshold) then
    raise exception 'making expense approval less strict needs a second person: ask for the change, and another administrator or treasurer approves it' using errcode = '55000'; end if;
  return public.biz_i_policy_install(p_apartment, p_mode, p_threshold, p_reason, auth.uid());
end $$;
create function public.biz_propose_approval_policy(p_apartment uuid, p_mode text, p_threshold numeric, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; c public.biz_approval_policies;
begin
  perform public.biz_i_policy_check(p_apartment, p_mode, p_threshold, p_reason);
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if public.biz_i_posters(p_apartment) < 2 then raise exception 'nobody else can approve here; set the rule directly' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_approval_policy_requests where apartment_id = p_apartment and status = 'waiting') then raise exception 'a change to the approval rule is already waiting for a decision' using errcode = '55000'; end if;
  c := public.biz_i_policy_current(p_apartment);
  insert into public.biz_approval_policy_requests (apartment_id, base_policy_id, mode, threshold, reason, requested_by) values (p_apartment, c.id, p_mode, p_threshold, trim(p_reason), auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'approval_policy_requested', 'approval_policy_request', v::text, jsonb_build_object('mode', p_mode, 'threshold', p_threshold, 'reason', trim(p_reason)));
  return v;
end $$;
create function public.biz_decide_approval_policy(p_request uuid, p_approve boolean, p_note text) returns text language plpgsql security definer set search_path = '' as $$
declare q public.biz_approval_policy_requests; c public.biz_approval_policies; v uuid;
begin
  select * into q from public.biz_approval_policy_requests where id = p_request;
  if q.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(q.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'say whether you approve' using errcode = '22023'; end if;
  if p_note is null or length(trim(p_note)) < 3 then raise exception 'a note is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_approval_policy_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  if q.requested_by = auth.uid() then
    if p_approve then raise exception 'a different person must approve this change' using errcode = '42501'; end if;
    update public.biz_approval_policy_requests set status = 'withdrawn', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'approval_policy_withdrawn', 'approval_policy_request', q.id::text, '{}'::jsonb);
    return 'withdrawn';
  end if;
  if not p_approve then
    update public.biz_approval_policy_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'approval_policy_rejected', 'approval_policy_request', q.id::text, '{}'::jsonb);
    return 'rejected';
  end if;
  c := public.biz_i_policy_current(q.apartment_id);
  if c.id is distinct from q.base_policy_id then raise exception 'the approval rule has changed since this was asked for; ask again' using errcode = '55000'; end if;
  if not exists (select 1 from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id where m.apartment_id = q.apartment_id and m.user_id = q.requested_by and r.role = 'admin' and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date) then
    raise exception 'the person who asked for this is no longer an administrator; ask again' using errcode = '55000'; end if;
  v := public.biz_i_policy_install(q.apartment_id, q.mode, q.threshold, q.reason, q.requested_by);
  update public.biz_approval_policy_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note), policy_id = v where id = q.id;
  perform public.fnd_audit(q.apartment_id, 'approval_policy_approved', 'approval_policy_request', q.id::text, jsonb_build_object('policy', v));
  return 'approved';
end $$;
create view public.biz_v_approval_policy_requests with (security_barrier = true) as
  select q.id as request_id, q.apartment_id, q.mode, q.threshold, q.reason, q.status, q.requested_by, q.requested_at, q.decided_by, q.decided_at, q.decision_note, (q.requested_by = auth.uid()) as mine
    from public.biz_approval_policy_requests q where public.fnd_is_manager(q.apartment_id);

-- ═══ 3. The recovery decision is fixed by the approval ═══
do $$
declare f text := pg_get_functiondef('public.biz_decide_recovery(uuid,text)'::regprocedure); old text := 'if e.status = ''recognised'' and e.recovery_decision <> ''undecided'' then raise exception ''the recovery decision of a recognised expense cannot be changed''';
begin
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'biz_decide_recovery is not the expected version'; end if;
  execute replace(f, old, 'if e.status in (''approved'', ''recognised'') and e.recovery_decision <> ''undecided'' then raise exception ''the recovery decision of an approved expense cannot be changed''');
end $$;

-- ═══ 4. Privileges and assertions ═══
alter table public.biz_approval_policy_requests enable row level security;
revoke all on public.biz_approval_policy_requests from public, anon, authenticated;
grant select on public.biz_approval_policy_requests to authenticated;
create policy biz_approval_policy_requests_manager_read on public.biz_approval_policy_requests for select to authenticated using (public.fnd_is_manager(apartment_id));
revoke all on public.biz_v_approval_policy_requests from public, anon, authenticated;
grant select on public.biz_v_approval_policy_requests to authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_i_policy_current', 'biz_i_policy_weaker', 'biz_i_policy_check', 'biz_i_policy_install', 'biz_set_approval_policy', 'biz_propose_approval_policy', 'biz_decide_approval_policy') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  -- everything that used the low-level functions on a client's behalf must run as the owner, or revoking them would break it
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and not p.prosecdef and p.prokind = 'f' and p.prosrc like '%fnd\_post\_%') then raise exception 'a function that posts does not run as its owner'; end if;
end $$;

-- ═══ The opening-balance list of package 6u could not be read by anybody: the view calls two internal functions that signed-in users may not run. Each gets a guarded door of its own. ═══
create function public.biz_opening_problems(p_batch uuid) returns text[] language sql stable security definer set search_path = '' as $$
  select case when public.fnd_is_manager(b.apartment_id) then public.biz_i_opening_problems(b.id) end from public.biz_opening_batches b where b.id = p_batch;
$$;
create function public.biz_opening_totals(p_batch uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when public.fnd_is_manager(b.apartment_id) then public.biz_i_opening_totals(b.id) end from public.biz_opening_batches b where b.id = p_batch;
$$;
do $$
declare f text := pg_get_viewdef('public.biz_v_opening_batches'::regclass);
begin
  if position('biz_i_opening_problems(' in f) = 0 or position('biz_i_opening_totals(' in f) = 0 then raise exception 'biz_v_opening_batches is not the expected version'; end if;
  f := replace(replace(f, 'biz_i_opening_problems(', 'public.biz_opening_problems('), 'biz_i_opening_totals(', 'public.biz_opening_totals(');
  execute 'create or replace view public.biz_v_opening_batches with (security_barrier = true) as ' || f;
end $$;
revoke all on function public.biz_opening_problems(uuid), public.biz_opening_totals(uuid) from public, anon, authenticated;
grant execute on function public.biz_opening_problems(uuid), public.biz_opening_totals(uuid) to authenticated;
