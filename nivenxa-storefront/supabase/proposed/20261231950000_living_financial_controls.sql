-- NIVENXA LIVING: FINANCIAL CONTROLS (package 7d, v1). PROPOSED, NOT APPLIED to any database. Applied AFTER 7c. It edits no earlier file.
-- Owner decisions of 14 Dec 2026 (G1-G6, B1, R1, R2):
--   1. G5: a member may confirm a recovery request (or resolve an objection to it) only if they had been a member, AND held the qualifying role (secretary or auditor) or
--      flat relationship (owner or co-owner), for at least 30 days before the request was made. Waiting still grants nothing (G2); 7 days stays the minimum wait (G1).
--   2. EXCEPTIONAL ROUTE, for a new apartment or one whose long-standing confirmers have all gone: allowed ONLY when nobody meets the 30-day rule when it is asked for
--      (the database checks this; the administrator cannot choose it otherwise). It is stricter in every other way: TWO different confirmers (each a secretary, auditor or
--      flat owner who was a member before the request, neither the administrator who asked), each giving the reference of a written authorisation (for example a committee
--      resolution), a 14-day minimum wait, and every member is told it is the exceptional route. Objections block it exactly as on the standard route.
--   3. G6: an objection is withdrawn by the person who raised it, or resolved by an eligible confirmer (never the administrator who asked) with reasons AND a reference to
--      the evidence. Older resolved objections keep their history (the new rule applies to new resolutions).
--   4. B1: five operations that moved money with one person's say-so at any amount now follow the apartment's approval rule and thresholds, like expenses, income,
--      transfers, deposits and advance transfers already do: advance refunds, reversals of resident payments, reversals of reimbursement payments, bill adjustments
--      (charges and credits), and reimbursements set against bills. Below the threshold, or in a one-person apartment, they still happen at once (no extra step).
--      Above it they wait for a different approver, who sees the request and approves or rejects it; every check is made again when it is approved.
--      Processes that are already authorised (approved budget outcomes, service-period catch-up, faulty-meter estimates) keep posting adjustments automatically.
--   5. SPLITTING: the amount judged against the threshold is this amount plus what the same person moved alone, the same way, for the same flat, deposit, expense or
--      fund pair, in the last 30 days. So ten refunds of 4,000 are judged like one of 40,000. Amounts a second person approved are not counted again.
--   R1, R2: no change needed. The reviewer invitation already lasts 1 to 30 days, can be revoked, and grants only the reviewer's screens (package 6z).
--   6. G5 cannot be manufactured after the request: eligibility counts from the later of a record's stated start and the day it was entered (recorded_on, set by the
--      database, unchangeable); completion checks both confirmers again; entries already waiting for a second person keep needing one after recovery.
do $$
begin
  if to_regclass('public.biz_advance_transfers') is null then raise exception 'package 7c must be applied first'; end if;
  if to_regclass('public.biz_financial_requests') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare f text := pg_get_functiondef(p_fn);
begin
  if (length(f) - length(replace(f, p_old, ''))) <> length(p_old) then raise exception '% is not the expected version (%)', p_fn, left(p_old, 60); end if;
  execute replace(f, p_old, p_new);
end $$;

-- ═══ 1. Recovery: route, second confirmation, evidence ═══
alter table public.biz_governance_requests
  add column route text not null default 'standard' check (route in ('standard', 'exceptional')),
  add column route_basis text check (route_basis is null or length(trim(route_basis)) between 10 and 500),
  add column confirm_authority text check (confirm_authority is null or length(trim(confirm_authority)) between 5 and 300),
  add column confirmed2_by uuid, add column confirmed2_at timestamptz, add column confirm2_note text,
  add column confirm2_authority text check (confirm2_authority is null or length(trim(confirm2_authority)) between 5 and 300);
alter table public.biz_governance_requests
  add constraint biz_governance_requests_route_kind check (route = 'standard' or (kind = 'recovery_single' and route_basis is not null)),
  add constraint biz_governance_requests_second_confirmation check (confirmed2_by is null or (route = 'exceptional' and confirmed_by is not null and confirmed2_by <> requested_by and confirmed2_by <> confirmed_by
                                                                    and confirmed2_at is not null and length(trim(confirm2_note)) >= 10 and confirm2_authority is not null)),
  add constraint biz_governance_requests_exceptional_authority check (route = 'standard' or confirmed_by is null or confirm_authority is not null),
  add constraint biz_governance_requests_exceptional_complete check (route = 'standard' or status <> 'completed' or confirmed2_by is not null);
alter table public.biz_governance_objections add column close_evidence text check (close_evidence is null or length(trim(close_evidence)) between 5 and 300);
-- new resolutions need evidence; NOT VALID keeps any earlier resolved objection as it was recorded
alter table public.biz_governance_objections add constraint biz_governance_objections_evidence check (status <> 'resolved' or close_evidence is not null) not valid;

-- G5 cannot be manufactured: an owner relationship can be entered with a start date in the past (to record history), so eligibility counts from the LATER of the
-- stated start and the day the record was actually entered. The day entered is set by the database and can never be changed. Records that existed before this package
-- keep their stated start (nothing better is known about them).
alter table public.fnd_memberships add column recorded_on date;
alter table public.fnd_management_roles add column recorded_on date;
alter table public.fnd_flat_relationships add column recorded_on date;
update public.fnd_memberships set recorded_on = least(lower(valid_during), current_date) where recorded_on is null;
update public.fnd_management_roles set recorded_on = least(lower(valid_during), current_date) where recorded_on is null;
update public.fnd_flat_relationships set recorded_on = least(lower(valid_during), current_date) where recorded_on is null;
alter table public.fnd_memberships alter column recorded_on set default current_date, alter column recorded_on set not null;
alter table public.fnd_management_roles alter column recorded_on set default current_date, alter column recorded_on set not null;
alter table public.fnd_flat_relationships alter column recorded_on set default current_date, alter column recorded_on set not null;
create function public.biz_i_keep_recorded_on() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.recorded_on is distinct from old.recorded_on then raise exception 'the day a record was entered cannot be changed' using errcode = '55000'; end if;
  return new;
end $$;
create trigger fnd_memberships_keep_recorded_on before update of recorded_on on public.fnd_memberships for each row execute function public.biz_i_keep_recorded_on();
create trigger fnd_management_roles_keep_recorded_on before update of recorded_on on public.fnd_management_roles for each row execute function public.biz_i_keep_recorded_on();
create trigger fnd_flat_relationships_keep_recorded_on before update of recorded_on on public.fnd_flat_relationships for each row execute function public.biz_i_keep_recorded_on();

-- the 30-day rule (standard route)
create or replace function public.biz_i_recovery_confirmer(p_apartment uuid, p_user uuid, p_before date) returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null and not public.biz_i_is_poster(p_apartment, p_user) and exists (
    select 1 from public.fnd_memberships m where m.apartment_id = p_apartment and m.user_id = p_user and m.status = 'active' and m.valid_during @> current_date and greatest(lower(m.valid_during), m.recorded_on) <= p_before - 30
       and (exists (select 1 from public.fnd_management_roles r where r.membership_id = m.id and r.role in ('secretary', 'auditor') and r.valid_during @> current_date and greatest(lower(r.valid_during), r.recorded_on) <= p_before - 30)
         or exists (select 1 from public.fnd_flat_relationships f where f.membership_id = m.id and f.relationship in ('owner', 'co_owner') and f.valid_during @> current_date and greatest(lower(f.valid_during), f.recorded_on) <= p_before - 30)))
$$;
-- the exceptional route: a member before the request (the earlier rule), never the administrator who asked
create function public.biz_i_recovery_confirmer_x(p_apartment uuid, p_user uuid, p_before date) returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null and not public.biz_i_is_poster(p_apartment, p_user) and exists (
    select 1 from public.fnd_memberships m where m.apartment_id = p_apartment and m.user_id = p_user and m.status = 'active' and m.valid_during @> current_date and greatest(lower(m.valid_during), m.recorded_on) < p_before
       and (exists (select 1 from public.fnd_management_roles r where r.membership_id = m.id and r.role in ('secretary', 'auditor') and r.valid_during @> current_date and greatest(lower(r.valid_during), r.recorded_on) < p_before)
         or exists (select 1 from public.fnd_flat_relationships f where f.membership_id = m.id and f.relationship in ('owner', 'co_owner') and f.valid_during @> current_date and greatest(lower(f.valid_during), f.recorded_on) < p_before)))
$$;
create function public.biz_i_request_confirmer(p_request uuid, p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select q.requested_by <> p_user and case q.route when 'exceptional' then public.biz_i_recovery_confirmer_x(q.apartment_id, p_user, q.requested_at::date)
                                                                   else public.biz_i_recovery_confirmer(q.apartment_id, p_user, q.requested_at::date) end
                     from public.biz_governance_requests q where q.id = p_request), false)
$$;
-- for views (function privileges in a view are the caller's)
create function public.biz_recovery_request_can_confirm(p_request uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.biz_i_request_confirmer(p_request, auth.uid())
$$;
create function public.biz_i_recovery_candidates(p_apartment uuid, p_before date, p_exceptional boolean) returns int language sql stable security definer set search_path = '' as $$
  select count(distinct m.user_id)::int from public.fnd_memberships m
   where m.apartment_id = p_apartment and m.status = 'active' and m.valid_during @> current_date
     and case when p_exceptional then public.biz_i_recovery_confirmer_x(p_apartment, m.user_id, p_before) else public.biz_i_recovery_confirmer(p_apartment, m.user_id, p_before) end
$$;

-- the standard request now says 30 days in its notice, and refuses when nobody could ever confirm it
select pg_temp.swap('public.biz_request_governance_recovery(uuid,text)'::regprocedure,
  'if exists (select 1 from public.biz_governance_requests where apartment_id = p_apartment and kind = ''recovery_single'' and status = ''waiting'') then raise exception ''a recovery request is already waiting'' using errcode = ''55000''; end if;',
  'if exists (select 1 from public.biz_governance_requests where apartment_id = p_apartment and kind = ''recovery_single'' and status = ''waiting'') then raise exception ''a recovery request is already waiting'' using errcode = ''55000''; end if;
  if public.biz_i_recovery_candidates(p_apartment, current_date, false) = 0 then raise exception ''nobody here can confirm it yet: a confirmer must have been a committee secretary or auditor, or a flat owner, for at least 30 days. Use the exceptional route (two confirmers with a written authorisation), or add a second approver'' using errcode = ''55000''; end if;');
select pg_temp.swap('public.biz_request_governance_recovery(uuid,text)'::regprocedure,
  'and only after a committee secretary or auditor, or a flat owner, confirms it.',
  'and only after a committee secretary or auditor, or a flat owner, who has been one for at least 30 days, confirms it.');

create function public.biz_request_governance_recovery_exceptional(p_apartment uuid, p_reason text, p_basis text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_after timestamptz := now() + interval '14 days';
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 10 then raise exception 'explain why nobody else can approve (at least 10 characters)' using errcode = '22023'; end if;
  if p_basis is null or length(trim(p_basis)) not between 10 and 500 then raise exception 'explain why the exceptional route is needed (10 to 500 characters)' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if not public.biz_i_needs_recovery(p_apartment) then raise exception 'recovery is only for an apartment that needs two people to approve but has only one who can' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_governance_requests where apartment_id = p_apartment and kind = 'recovery_single' and status = 'waiting') then raise exception 'a recovery request is already waiting' using errcode = '55000'; end if;
  if public.biz_i_recovery_candidates(p_apartment, current_date, false) > 0 then
    raise exception 'use the standard route: % member(s) have been a secretary, auditor or flat owner here for at least 30 days and can confirm it', public.biz_i_recovery_candidates(p_apartment, current_date, false) using errcode = '55000'; end if;
  if public.biz_i_recovery_candidates(p_apartment, current_date, true) < 2 then
    raise exception 'the exceptional route needs two members (secretary, auditor or flat owner, not you) who can confirm it; there are fewer. Add a second approver instead' using errcode = '55000'; end if;
  insert into public.biz_governance_requests (apartment_id, kind, reason, base_version, effective_after, requested_by, route, route_basis)
  values (p_apartment, 'recovery_single', trim(p_reason), public.biz_i_governance_version(p_apartment), v_after, auth.uid(), 'exceptional', trim(p_basis)) returning id into v;
  perform public.biz_i_recovery_notice(p_apartment, v, 'An administrator asked to approve money alone (exceptional route)',
    'Only one person can approve money here, and nobody has yet been a secretary, auditor or flat owner for 30 days. They asked to approve their own entries. This can happen only after '
    || to_char(v_after at time zone 'UTC', 'DD Mon YYYY') || ', only if nobody has an open objection, and only after TWO members (secretary, auditor or flat owner) each confirm it with a written authorisation. Reason: '
    || left(trim(p_reason), 300) || '. Why the exceptional route: ' || left(trim(p_basis), 300) || '. If you disagree, open Approvals and object.');
  perform public.fnd_audit(p_apartment, 'governance_recovery_requested', 'governance_request', v::text, jsonb_build_object('route', 'exceptional', 'effective_after', v_after, 'reason', trim(p_reason), 'basis', trim(p_basis)));
  return v;
end $$;

-- an objection clears both confirmations
select pg_temp.swap('public.biz_object_governance_recovery(uuid,text)'::regprocedure,
  'update public.biz_governance_requests set confirmed_by = null, confirmed_at = null, confirm_note = null where id = q.id;',
  'update public.biz_governance_requests set confirmed2_by = null, confirmed2_at = null, confirm2_note = null, confirm2_authority = null, confirmed_by = null, confirmed_at = null, confirm_note = null, confirm_authority = null where id = q.id;');

drop function public.biz_close_recovery_objection(uuid, text);
create function public.biz_close_recovery_objection(p_objection uuid, p_note text, p_evidence text default null) returns text language plpgsql security definer set search_path = '' as $$
declare o public.biz_governance_objections; q public.biz_governance_requests; v_st text;
begin
  select * into o from public.biz_governance_objections where id = p_objection;
  if o.id is null or not public.fnd_is_member(o.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || o.apartment_id::text, 0));
  select * into o from public.biz_governance_objections where id = p_objection for update;
  select * into q from public.biz_governance_requests where id = o.request_id;
  if o.status <> 'open' then raise exception 'this objection is already %', o.status using errcode = '55000'; end if;
  if q.status <> 'waiting' then raise exception 'the request is already %', q.status using errcode = '55000'; end if;
  if o.raised_by = auth.uid() then v_st := 'withdrawn';
  elsif public.biz_i_request_confirmer(q.id, auth.uid()) then
    if p_note is null or length(trim(p_note)) < 10 then raise exception 'explain how the objection was answered (at least 10 characters)' using errcode = '22023'; end if;
    if p_evidence is null or length(trim(p_evidence)) not between 5 and 300 then raise exception 'give a reference to the evidence (for example the minutes or the letter that answers it)' using errcode = '22023'; end if;
    v_st := 'resolved';
  else raise exception 'only the person who objected, or a member who may confirm the request (not the administrator who asked), can close an objection' using errcode = '42501';
  end if;
  update public.biz_governance_objections set status = v_st, closed_by = auth.uid(), closed_at = now(), close_note = nullif(left(trim(coalesce(p_note, '')), 1000), ''),
         close_evidence = case when v_st = 'resolved' then trim(p_evidence) end where id = o.id;
  perform public.fnd_audit(o.apartment_id, 'governance_recovery_objection_' || v_st, 'governance_request', q.id::text, jsonb_build_object('objection', o.id, 'evidence', case when v_st = 'resolved' then trim(p_evidence) end));
  return v_st;
end $$;

drop function public.biz_confirm_governance_recovery(uuid, boolean, text);
create function public.biz_confirm_governance_recovery(p_request uuid, p_approve boolean, p_note text, p_authority text default null) returns text language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests;
begin
  select * into q from public.biz_governance_requests where id = p_request;
  if q.id is null or q.kind <> 'recovery_single' or not public.fnd_is_member(q.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_approve is null then raise exception 'say whether you confirm' using errcode = '22023'; end if;
  if p_note is null or length(trim(p_note)) < 10 then raise exception 'a note is required (at least 10 characters)' using errcode = '22023'; end if;
  if q.requested_by = auth.uid() then raise exception 'a different person must confirm this request' using errcode = '42501'; end if;
  if not public.biz_i_request_confirmer(q.id, auth.uid()) then
    raise exception '%', case q.route when 'exceptional' then 'only a committee secretary or auditor, or a flat owner, who was a member before the request was made can confirm it'
                              else 'only a committee secretary or auditor, or a flat owner, who had been one for at least 30 days before the request was made can confirm it' end using errcode = '42501'; end if;
  if p_approve and q.route = 'exceptional' and (p_authority is null or length(trim(p_authority)) not between 5 and 300) then
    raise exception 'the exceptional route needs the reference of a written authorisation (for example a committee resolution and its date)' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_governance_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  if not p_approve then
    update public.biz_governance_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note),
           confirmed2_by = null, confirmed2_at = null, confirm2_note = null, confirm2_authority = null, confirmed_by = null, confirmed_at = null, confirm_note = null, confirm_authority = null where id = q.id;
    perform public.biz_i_recovery_notice(q.apartment_id, q.id, 'The request to approve money alone was turned down', 'A member who may confirm it said no. Nothing changed: a second person is still needed to approve money. Note: ' || left(trim(p_note), 500));
    perform public.fnd_audit(q.apartment_id, 'governance_recovery_rejected', 'governance_request', q.id::text, '{}'::jsonb);
    return 'rejected';
  end if;
  if exists (select 1 from public.biz_governance_objections where request_id = q.id and status = 'open') then raise exception 'there is an open objection: it must be withdrawn or answered first' using errcode = '55000'; end if;
  if q.confirmed_by = auth.uid() or q.confirmed2_by = auth.uid() then raise exception 'you have already confirmed this request' using errcode = '55000'; end if;
  if q.confirmed_by is null then
    update public.biz_governance_requests set confirmed_by = auth.uid(), confirmed_at = now(), confirm_note = trim(p_note), confirm_authority = nullif(trim(coalesce(p_authority, '')), '') where id = q.id;
  elsif q.route = 'exceptional' and q.confirmed2_by is null then
    update public.biz_governance_requests set confirmed2_by = auth.uid(), confirmed2_at = now(), confirm2_note = trim(p_note), confirm2_authority = trim(p_authority) where id = q.id;
  else raise exception 'this request is already confirmed' using errcode = '55000';
  end if;
  perform public.biz_i_recovery_notice(q.apartment_id, q.id, 'A member confirmed the request to approve money alone',
    case when q.route = 'exceptional' and q.confirmed_by is null then 'One of the two confirmations needed on the exceptional route was given. ' else '' end
    || 'It can be completed from ' || to_char(q.effective_after at time zone 'UTC', 'DD Mon YYYY') || ' if nobody objects before then. You can still object in Approvals.');
  perform public.fnd_audit(q.apartment_id, 'governance_recovery_confirmed', 'governance_request', q.id::text,
    jsonb_build_object('statement', 'I am not the administrator who asked. I am a committee secretary or auditor, or a flat owner here. I agree that one person may approve money until a second approver is added.',
                       'note', trim(p_note), 'route', q.route, 'authority', nullif(trim(coalesce(p_authority, '')), '')));
  return 'confirmed';
end $$;

create or replace function public.biz_revoke_recovery_confirmation(p_request uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests;
begin
  select * into q from public.biz_governance_requests where id = p_request;
  if q.id is null or q.kind <> 'recovery_single' or not public.fnd_is_member(q.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null or (q.confirmed_by is distinct from auth.uid() and q.confirmed2_by is distinct from auth.uid()) then raise exception 'only the member who confirmed can take the confirmation back' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_governance_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  if q.confirmed2_by = auth.uid() then
    update public.biz_governance_requests set confirmed2_by = null, confirmed2_at = null, confirm2_note = null, confirm2_authority = null where id = q.id;
  else   -- the first confirmation is taken back: the second (if any) becomes the first
    update public.biz_governance_requests set confirmed_by = q.confirmed2_by, confirmed_at = q.confirmed2_at, confirm_note = q.confirm2_note, confirm_authority = q.confirm2_authority,
           confirmed2_by = null, confirmed2_at = null, confirm2_note = null, confirm2_authority = null where id = q.id;
  end if;
  perform public.fnd_audit(q.apartment_id, 'governance_recovery_confirmation_revoked', 'governance_request', q.id::text, jsonb_build_object('note', nullif(trim(coalesce(p_note, '')), '')));
end $$;

create or replace function public.biz_complete_governance_recovery(p_request uuid) returns text language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests; v uuid; n int; v_days int;
begin
  select * into q from public.biz_governance_requests where id = p_request;
  if q.id is null or q.kind <> 'recovery_single' then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if q.requested_by <> auth.uid() or not public.fnd_is_admin(q.apartment_id) then raise exception 'only the administrator who asked can complete it' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_governance_requests where id = p_request for update;
  v_days := case q.route when 'exceptional' then 14 else 7 end;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  if now() < q.effective_after then raise exception 'this can be completed from % (members are given % days to respond)', to_char(q.effective_after at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC', v_days using errcode = '55000'; end if;
  if exists (select 1 from public.biz_governance_objections where request_id = q.id and status = 'open') then raise exception 'there is an open objection: it must be withdrawn or answered first' using errcode = '55000'; end if;
  if q.confirmed_by is null then raise exception 'waiting is not enough: a committee secretary or auditor, or a flat owner, must confirm the request first' using errcode = '55000'; end if;
  if q.route = 'exceptional' and q.confirmed2_by is null then raise exception 'the exceptional route needs a second confirmation by a different member' using errcode = '55000'; end if;
  if q.base_version <> public.biz_i_governance_version(q.apartment_id) or not public.biz_i_needs_recovery(q.apartment_id) then
    update public.biz_governance_requests set status = 'stale', decided_by = auth.uid(), decided_at = now(), decision_note = 'the people who can approve changed while it waited; nothing was changed' where id = q.id;
    return 'stale';
  end if;
  if not public.biz_i_request_confirmer(q.id, q.confirmed_by) or (q.confirmed2_by is not null and not public.biz_i_request_confirmer(q.id, q.confirmed2_by)) then
    update public.biz_governance_requests set confirmed2_by = null, confirmed2_at = null, confirm2_note = null, confirm2_authority = null, confirmed_by = null, confirmed_at = null, confirm_note = null, confirm_authority = null where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'governance_recovery_confirmation_cleared', 'governance_request', q.id::text, jsonb_build_object('because', 'a member who confirmed may no longer confirm'));
    return 'needs_confirmation';
  end if;
  v := public.biz_i_policy_install(q.apartment_id, 'single', null, 'recovery (' || q.route || ') confirmed after ' || v_days || ' days: ' || q.reason, auth.uid());
  update public.biz_governance_requests set status = 'completed', decided_by = q.confirmed_by, decided_at = now(), decision_note = 'one-person approval installed; confirmed: ' || q.confirm_note where id = q.id;
  perform public.biz_i_governance_changed(q.apartment_id, q.id);
  select count(*)::int into n from public.biz_money_entries where apartment_id = q.apartment_id and status in ('waiting', 'reversal_waiting');
  n := n + (select count(*)::int from public.biz_expenses where apartment_id = q.apartment_id and status = 'submitted');
  n := n + (select count(*)::int from public.biz_financial_requests where apartment_id = q.apartment_id and status = 'waiting');
  perform public.biz_i_recovery_notice(q.apartment_id, q.id, 'One person can now approve money',
    'After ' || v_days || ' days and ' || case q.route when 'exceptional' then 'two members''' else 'a member''s' end || ' confirmation, one administrator may approve money alone until a second approver is added. '
    || n || ' entries that were already waiting still need a second person.');
  perform public.fnd_audit(q.apartment_id, 'governance_recovery_completed', 'governance_request', q.id::text, jsonb_build_object('policy', v, 'route', q.route, 'confirmed_by', q.confirmed_by, 'confirmed2_by', q.confirmed2_by, 'still_waiting_for_second_person', n));
  return 'completed';
end $$;

create or replace view public.biz_v_governance_recovery with (security_barrier = true) as
  select q.id as request_id, q.apartment_id, q.status, q.reason, q.requested_at, q.effective_after,
         coalesce(pr.display_name, '') as requested_by_name, q.requested_by = auth.uid() as mine,
         q.confirmed_at, coalesce(pc.display_name, '') as confirmed_by_name, q.confirmed_by = auth.uid() as i_confirmed, q.confirm_note,
         q.decided_at, q.decision_note,
         (select count(*)::int from public.biz_governance_objections o where o.request_id = q.id and o.status = 'open') as open_objections,
         q.status = 'waiting' and q.requested_by <> auth.uid() and q.confirmed_by is distinct from auth.uid() and q.confirmed2_by is distinct from auth.uid()
           and (q.confirmed_by is null or (q.route = 'exceptional' and q.confirmed2_by is null)) and public.biz_recovery_request_can_confirm(q.id) as i_can_confirm,
         q.status = 'waiting' and q.requested_by <> auth.uid() as i_can_object,
         q.status = 'waiting' and q.requested_by = auth.uid() and now() >= q.effective_after and q.confirmed_by is not null and (q.route = 'standard' or q.confirmed2_by is not null)
           and not exists (select 1 from public.biz_governance_objections o where o.request_id = q.id and o.status = 'open') as i_can_complete,
         q.route, q.route_basis, q.confirm_authority, q.confirmed2_at, coalesce(pc2.display_name, '') as confirmed2_by_name, q.confirmed2_by = auth.uid() as i_confirmed2, q.confirm2_note, q.confirm2_authority,
         case q.route when 'exceptional' then 2 else 1 end as confirmations_needed,
         (q.confirmed_by is not null)::int + (q.confirmed2_by is not null)::int as confirmations_given
    from public.biz_governance_requests q
    left join public.fnd_user_profiles pr on pr.user_id = q.requested_by
    left join public.fnd_user_profiles pc on pc.user_id = q.confirmed_by
    left join public.fnd_user_profiles pc2 on pc2.user_id = q.confirmed2_by
   where q.kind = 'recovery_single' and public.fnd_is_member(q.apartment_id);
create or replace view public.biz_v_recovery_objections with (security_barrier = true) as
  select o.id as objection_id, o.request_id, o.apartment_id, o.note, o.status, o.raised_at, coalesce(p.display_name, '') as raised_by_name, o.raised_by = auth.uid() as mine,
         o.closed_at, o.close_note, coalesce(pc.display_name, '') as closed_by_name,
         o.status = 'open' and (o.raised_by = auth.uid() or public.biz_recovery_request_can_confirm(q.id)) as i_can_close,
         o.close_evidence
    from public.biz_governance_objections o join public.biz_governance_requests q on q.id = o.request_id
    left join public.fnd_user_profiles p on p.user_id = o.raised_by left join public.fnd_user_profiles pc on pc.user_id = o.closed_by
   where public.fnd_is_member(o.apartment_id);

-- ═══ 2. B1: five operations follow the approval rule ═══
create table public.biz_financial_requests (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  operation text not null check (operation in ('advance_refund', 'payment_reversal', 'expense_payment_reversal', 'adjustment', 'reimbursement_bill_adjustment')),
  subject_id uuid not null,                                    -- the flat (refund, payment reversal, adjustment) or the expense (reimbursement payment reversal, reimbursement against bills)
  amount numeric(20, 3) not null check (amount > 0),
  judged_amount numeric(20, 3) not null check (judged_amount >= amount),   -- what the threshold was applied to (this plus what the same person did alone recently)
  args jsonb not null, idem_key text not null check (length(idem_key) between 1 and 200),
  status text not null default 'waiting' check (status in ('waiting', 'posted', 'rejected', 'withdrawn')),
  self_approved boolean not null default false, replay boolean not null default false,
  policy_mode text not null,
  requested_by uuid not null, requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text, result jsonb,
  unique (apartment_id, operation, idem_key),
  check ((status = 'waiting') = (decided_at is null and not self_approved)),
  check (not self_approved or (status = 'posted' and decided_by is null)),
  check (status not in ('rejected') or (decided_by <> requested_by and length(trim(decision_note)) >= 3)),
  check (status <> 'withdrawn' or decided_by = requested_by),
  check (status <> 'posted' or self_approved or decided_by <> requested_by)
);
alter table public.biz_financial_requests enable row level security;   -- no policy: clients reach it only through the functions and the view
create index biz_financial_requests_recent on public.biz_financial_requests (apartment_id, operation, subject_id, requested_by, requested_at);
create trigger biz_financial_requests_no_delete before delete on public.biz_financial_requests for each row execute function public.biz_i_forbid_change();

alter function public.biz_refund_advance(uuid, text, date, uuid, numeric, text) rename to biz_i_refund_advance_exec;
alter function public.biz_reverse_resident_payment(uuid, text, text, date) rename to biz_i_reverse_resident_payment_exec;
alter function public.biz_reverse_expense_payment(uuid, text, text, date) rename to biz_i_reverse_expense_payment_exec;
alter function public.biz_post_adjustment(uuid, uuid, text, numeric, text, text) rename to biz_i_post_adjustment_exec;
alter function public.biz_apply_reimbursement_to_bill(uuid, text, date, numeric) rename to biz_i_apply_reimbursement_to_bill_exec;

-- already-authorised processes keep posting adjustments directly (each is governed by its own approval: service gaps, budget outcomes, meter-fault estimates)
do $$
declare f record; d text; n int; seen text[] := '{}';
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
             and p.proname not like 'biz\_i\_%\_exec' and (p.prosrc like '%public.biz\_post\_adjustment(%' or p.prosrc like '%public.biz\_refund\_advance(%' or p.prosrc like '%public.biz\_reverse\_resident\_payment(%'
                  or p.prosrc like '%public.biz\_reverse\_expense\_payment(%' or p.prosrc like '%public.biz\_apply\_reimbursement\_to\_bill(%') loop
    if f.proname not in ('biz_apply_service_gap_adjustment', 'biz_i_outcome_apply', 'biz_meter_fault_apply_charges') then raise exception 'unexpected caller of a gated operation: %', f.sig; end if;
    d := pg_get_functiondef(f.sig);
    n := (length(d) - length(replace(d, 'public.biz_post_adjustment(', ''))) / length('public.biz_post_adjustment(');
    if n not between 1 and 2 then raise exception '% is not the expected version', f.sig; end if;
    execute replace(d, 'public.biz_post_adjustment(', 'public.biz_i_post_adjustment_exec(');
    seen := seen || f.proname::text;
  end loop;
  if array_length(seen, 1) is distinct from 3 then raise exception 'expected 3 internal callers of biz_post_adjustment, found %', seen; end if;
end $$;

create function public.biz_i_fin_exec(p_op text, a jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return case p_op
    when 'advance_refund' then public.biz_i_refund_advance_exec((a->>'apartment')::uuid, a->>'key', (a->>'date')::date, (a->>'flat')::uuid, (a->>'amount')::numeric, a->>'from')
    when 'payment_reversal' then public.biz_i_reverse_resident_payment_exec((a->>'payment')::uuid, a->>'key', a->>'reason', (a->>'date')::date)
    when 'expense_payment_reversal' then public.biz_i_reverse_expense_payment_exec((a->>'payment')::uuid, a->>'key', a->>'reason', (a->>'date')::date)
    when 'adjustment' then public.biz_i_post_adjustment_exec((a->>'period')::uuid, (a->>'flat')::uuid, a->>'direction', (a->>'amount')::numeric, a->>'reason', a->>'key')
    when 'reimbursement_bill_adjustment' then public.biz_i_apply_reimbursement_to_bill_exec((a->>'expense')::uuid, a->>'key', (a->>'date')::date, (a->>'amount')::numeric) end;
end $$;

create function public.biz_i_fin_gate(p_apartment uuid, p_op text, p_subject uuid, p_amount numeric, p_key text, p_args jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.biz_financial_requests; v uuid; v_recent numeric; v_judged numeric; r jsonb; v_msg text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_apartment is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(trim(p_key)) = 0 or length(p_key) > 200 then raise exception 'an idempotency key is required' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be greater than zero' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select * into o from public.biz_financial_requests where apartment_id = p_apartment and operation = p_op and idem_key = p_key;
  if o.id is not null then
    if o.args <> p_args then
      -- finding D: say what was recorded. The operation itself refuses its own key with different figures and says what it recorded; it runs in a block that is always undone.
      if o.status = 'posted' then
        begin
          perform public.biz_i_fin_exec(p_op, p_args);
          raise exception 'undo' using errcode = 'P0099';
        exception when unique_violation then
          get stacked diagnostics v_msg = message_text;
          raise exception '%', v_msg using errcode = '23505';
        when others then null;
        end;
      end if;
      raise exception 'this request was already made with different figures; nothing was changed' using errcode = '23505';
    end if;
    if o.status = 'posted' then return coalesce(o.result, '{}'::jsonb) || jsonb_build_object('status', 'posted', 'request_id', o.id, 'replayed', true); end if;
    return jsonb_build_object('status', o.status, 'request_id', o.id, 'replayed', true);
  end if;
  -- splitting: add what this person did alone, the same way, for the same flat or expense, in the last 30 days
  select coalesce(sum(x.amount), 0) into v_recent from public.biz_financial_requests x
   where x.apartment_id = p_apartment and x.operation = p_op and x.subject_id = p_subject and x.requested_by = auth.uid() and x.status = 'posted' and x.self_approved and not x.replay and x.requested_at > now() - interval '30 days';
  v_judged := p_amount + v_recent;
  if public.biz_i_money_self_ok(p_apartment, v_judged) then
    r := public.biz_i_fin_exec(p_op, p_args);
    insert into public.biz_financial_requests (apartment_id, operation, subject_id, amount, judged_amount, args, idem_key, status, self_approved, replay, policy_mode, requested_by, result)
    values (p_apartment, p_op, p_subject, p_amount, v_judged, p_args, p_key, 'posted', true, coalesce((r->>'replayed')::boolean, false), coalesce(public.biz_i_policy_for(p_apartment, v_judged)->>'mode', 'legacy'), auth.uid(), r) returning id into v;
    return r || jsonb_build_object('status', 'posted', 'request_id', v);
  end if;
  insert into public.biz_financial_requests (apartment_id, operation, subject_id, amount, judged_amount, args, idem_key, policy_mode, requested_by)
  values (p_apartment, p_op, p_subject, p_amount, v_judged, p_args, p_key, coalesce(public.biz_i_policy_for(p_apartment, v_judged)->>'mode', 'legacy'), auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'financial_request_waiting', 'financial_request', v::text, jsonb_build_object('operation', p_op, 'amount', p_amount, 'judged', v_judged, 'recent_alone', v_recent));
  return jsonb_build_object('status', 'waiting', 'request_id', v, 'judged_amount', v_judged, 'replayed', false);
end $$;

create function public.biz_refund_advance(p_apartment uuid, p_key text, p_date date, p_flat uuid, p_amount numeric, p_from text default 'BANK') returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return public.biz_i_fin_gate(p_apartment, 'advance_refund', p_flat, p_amount, p_key, jsonb_build_object('apartment', p_apartment, 'key', p_key, 'date', p_date, 'flat', p_flat, 'amount', p_amount, 'from', p_from));
end $$;
create function public.biz_reverse_resident_payment(p_payment uuid, p_key text, p_reason text, p_date date default current_date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_resident_payments;
begin
  select * into p from public.biz_resident_payments where id = p_payment;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  return public.biz_i_fin_gate(p.apartment_id, 'payment_reversal', p.flat_id, p.amount, p_key, jsonb_build_object('payment', p_payment, 'key', p_key, 'reason', p_reason, 'date', p_date));
end $$;
create function public.biz_reverse_expense_payment(p_payment uuid, p_key text, p_reason text, p_date date default current_date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_expense_payments;
begin
  select * into p from public.biz_expense_payments where id = p_payment;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  return public.biz_i_fin_gate(p.apartment_id, 'expense_payment_reversal', p.expense_id, p.amount, p_key, jsonb_build_object('payment', p_payment, 'key', p_key, 'reason', p_reason, 'date', p_date));
end $$;
create function public.biz_post_adjustment(p_period uuid, p_flat uuid, p_direction text, p_amount numeric, p_reason text, p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_apt uuid;
begin
  select apartment_id into v_apt from public.biz_maint_periods where id = p_period;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  return public.biz_i_fin_gate(v_apt, 'adjustment', p_flat, p_amount, p_key, jsonb_build_object('period', p_period, 'flat', p_flat, 'direction', p_direction, 'amount', p_amount, 'reason', p_reason, 'key', p_key));
end $$;
create function public.biz_apply_reimbursement_to_bill(p_expense uuid, p_key text, p_date date, p_amount numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_apt uuid;
begin
  select apartment_id into v_apt from public.biz_expenses where id = p_expense;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  return public.biz_i_fin_gate(v_apt, 'reimbursement_bill_adjustment', p_expense, p_amount, p_key, jsonb_build_object('expense', p_expense, 'key', p_key, 'date', p_date, 'amount', p_amount));
end $$;

create function public.biz_decide_financial_request(p_request uuid, p_approve boolean, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare q public.biz_financial_requests; r jsonb;
begin
  select * into q from public.biz_financial_requests where id = p_request;
  if q.id is null or not public.fnd_is_manager(q.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_approve is null then raise exception 'say whether you approve' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_financial_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this is already %', q.status using errcode = '55000'; end if;
  if q.requested_by = auth.uid() then
    if p_approve then raise exception 'a different person must approve this' using errcode = '42501'; end if;
    update public.biz_financial_requests set status = 'withdrawn', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '') where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'financial_request_withdrawn', 'financial_request', q.id::text, '{}'::jsonb);
    return jsonb_build_object('status', 'withdrawn', 'request_id', q.id);
  end if;
  if not public.fnd_can_post(q.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not p_approve then
    if p_note is null or length(trim(p_note)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
    update public.biz_financial_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'financial_request_rejected', 'financial_request', q.id::text, jsonb_build_object('note', trim(p_note)));
    return jsonb_build_object('status', 'rejected', 'request_id', q.id);
  end if;
  r := public.biz_i_fin_exec(q.operation, q.args);     -- every check of the operation is made again now (balances, what is owed, bank matches, status)
  update public.biz_financial_requests set status = 'posted', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), ''), result = r where id = q.id;
  perform public.fnd_audit(q.apartment_id, 'financial_request_approved', 'financial_request', q.id::text, jsonb_build_object('operation', q.operation, 'amount', q.amount, 'requested_by', q.requested_by));
  return r || jsonb_build_object('status', 'posted', 'request_id', q.id);
end $$;

create view public.biz_v_financial_requests with (security_barrier = true) as
  select q.id as request_id, q.apartment_id, q.operation, q.subject_id, q.amount, q.judged_amount, q.status, q.self_approved, q.policy_mode, q.args - 'key' as details,
         q.requested_at, coalesce(pr.display_name, '') as requested_by_name, q.requested_by = auth.uid() as mine,
         q.decided_at, coalesce(pd.display_name, '') as decided_by_name, q.decision_note,
         q.status = 'waiting' and q.requested_by <> auth.uid() and public.fnd_can_post(q.apartment_id) as i_can_decide,
         q.status = 'waiting' and q.requested_by = auth.uid() as i_can_withdraw
    from public.biz_financial_requests q
    left join public.fnd_user_profiles pr on pr.user_id = q.requested_by left join public.fnd_user_profiles pd on pd.user_id = q.decided_by
   where public.fnd_is_manager(q.apartment_id);

-- ═══ 3. Splitting, for the operations that already followed the rule ═══
create function public.biz_i_money_recent_alone(m public.biz_money_entries) returns numeric language sql stable security definer set search_path = '' as $$
  select case when m.kind not in ('transfer', 'deposit_refund', 'deposit_deduction') then 0 else coalesce((
    select sum(e.amount) from public.biz_money_entries e
     where e.apartment_id = m.apartment_id and e.kind = m.kind and e.recorded_by = auth.uid() and e.recorded_at > now() - interval '30 days' and e.status in ('posted', 'reversal_waiting')
       and not exists (select 1 from public.biz_money_entry_decisions d where d.entry_id = e.id and d.action = 'record' and d.approved and d.decided_by <> e.recorded_by)
       and case when m.kind = 'transfer' then (e.account, e.fund_code, e.to_account, e.to_fund_code) is not distinct from (m.account, m.fund_code, m.to_account, m.to_fund_code)
                else e.deposit_id is not distinct from m.deposit_id end), 0) end
$$;
select pg_temp.swap('public.biz_i_money_record(public.biz_money_entries)'::regprocedure,
  'v_self := public.biz_i_money_self_ok(m.apartment_id, m.amount);',
  'v_self := public.biz_i_money_self_ok(m.apartment_id, m.amount + public.biz_i_money_recent_alone(m));   -- 7d: repeated small amounts are judged together');
create function public.biz_i_adv_recent_alone(p_apartment uuid, p_flat uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(t.amount), 0) from public.biz_advance_transfers t
   where t.apartment_id = p_apartment and t.from_flat_id = p_flat and t.requested_by = auth.uid() and t.requested_at > now() - interval '30 days' and t.status in ('posted', 'reversal_waiting') and t.decided_by is null
$$;
select pg_temp.swap('public.biz_transfer_advance(uuid,text,date,uuid,uuid,numeric,text,text,text)'::regprocedure,
  'v_self := v_mgr and public.biz_i_money_self_ok(p_apartment, p_amount);',
  'v_self := v_mgr and public.biz_i_money_self_ok(p_apartment, p_amount + public.biz_i_adv_recent_alone(p_apartment, p_from));   -- 7d: repeated small moves are judged together');
select pg_temp.swap('public.biz_preview_advance_transfer(uuid,uuid,uuid,numeric)'::regprocedure,
  'not public.biz_i_money_self_ok(p_apartment, coalesce(p_amount, 0))',
  'not public.biz_i_money_self_ok(p_apartment, coalesce(p_amount, 0) + public.biz_i_adv_recent_alone(p_apartment, p_from))');

drop function pg_temp.swap(regprocedure, text, text);

-- ═══ 4. Privileges ═══
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
      'biz_i_recovery_confirmer', 'biz_i_recovery_confirmer_x', 'biz_i_request_confirmer', 'biz_recovery_request_can_confirm', 'biz_i_recovery_candidates', 'biz_request_governance_recovery',
      'biz_request_governance_recovery_exceptional', 'biz_object_governance_recovery', 'biz_close_recovery_objection', 'biz_confirm_governance_recovery', 'biz_revoke_recovery_confirmation',
      'biz_complete_governance_recovery', 'biz_i_refund_advance_exec', 'biz_i_reverse_resident_payment_exec', 'biz_i_reverse_expense_payment_exec', 'biz_i_post_adjustment_exec',
      'biz_i_apply_reimbursement_to_bill_exec', 'biz_i_fin_exec', 'biz_i_fin_gate', 'biz_refund_advance', 'biz_reverse_resident_payment', 'biz_reverse_expense_payment', 'biz_post_adjustment',
      'biz_apply_reimbursement_to_bill', 'biz_decide_financial_request', 'biz_i_money_recent_alone', 'biz_i_money_record', 'biz_i_adv_recent_alone', 'biz_transfer_advance', 'biz_preview_advance_transfer',
      'biz_apply_service_gap_adjustment', 'biz_i_outcome_apply', 'biz_meter_fault_apply_charges', 'biz_i_keep_recorded_on') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  revoke all on public.biz_financial_requests from public, anon, authenticated;
  revoke all on public.biz_v_financial_requests, public.biz_v_governance_recovery, public.biz_v_recovery_objections from public, anon, authenticated;
  grant select on public.biz_v_financial_requests, public.biz_v_governance_recovery, public.biz_v_recovery_objections to authenticated;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
