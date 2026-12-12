-- NIVENXA LIVING: APPROVAL GOVERNANCE (package 6y, v2). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 6x. It edits no earlier file and changes no financial record.
--   1. Who can approve money is itself protected. While two or more people can approve (administrators and treasurers), giving someone an
--      administrator or treasurer role, removing one from another person, or revoking the membership of a person who holds one needs a
--      second person who can approve. The person being removed may be that second person: removing the last other approver needs their
--      agreement. Removing your OWN role stays immediate (nobody gains from it). Secretary and auditor roles are not financial and stay as they were.
--      Inviting somebody straight into a financial role is refused while two or more can approve: invite them, then ask for the role.
--   2. Approval does not quietly become one-person approval. Once an apartment has had two people who could approve (when this
--      package is installed, or at any moment since), the person who entered an expense or an income may not approve it themselves just because the others are gone.
--      Only an explicit one-person rule allows that, and choosing it is a weakening, so it needs a second person.
--   3. Controlled recovery when nobody independent is left (v2): the remaining administrator asks for one-person approval with a reason; every
--      member is told inside the app at once; any member may object; a committee secretary or auditor, or a flat owner, who is not the person
--      asking and was a member before the request, must confirm it (an open objection blocks confirmation and completion); it can be completed
--      only after 7 days, only with that confirmation, and only if nobody else has become able to approve. Waiting alone grants nothing.
--      Entries already waiting for a second person keep needing one. Adding a new approver is the other way out and needs no waiting.
--   4. Pending requests are checked again: when the people who can approve change, waiting approval-rule and governance requests are closed
--      with "ask again"; an expense approval counts only approvals from people who can still approve.
--   5. Finding D: an adjustment sent again with the same key but different figures was silently ignored; it is now refused with an explanation.
--   6. Finding C: biz_approval_capacity tells managers when the current rule can never be met with the people they have (a warning only).
do $$
begin
  if to_regclass('public.biz_receipts') is null then raise exception 'package 6x must be applied first'; end if;
  if to_regclass('public.biz_governance_requests') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables ═══
create table public.biz_governance_requests (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  kind text not null check (kind in ('grant_role', 'remove_role', 'revoke_membership', 'recovery_single')),
  membership_id uuid,
  role text check (role is null or role in ('admin', 'treasurer')),
  then_single boolean not null default false,          -- remove_role / revoke_membership: after it, one-person approval (the second person agrees to both)
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected', 'withdrawn', 'stale', 'completed')),
  base_version text not null,                          -- who could approve, and the rule, when it was asked for
  effective_after timestamptz,                         -- recovery only: the earliest moment it can be completed
  requested_by uuid not null, requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text,
  confirmed_by uuid, confirmed_at timestamptz, confirm_note text,  -- recovery only: the independent member who confirmed it
  foreign key (membership_id, apartment_id) references public.fnd_memberships (id, apartment_id) on delete restrict,
  check ((kind = 'recovery_single') = (membership_id is null)),
  check ((kind in ('grant_role', 'remove_role')) = (role is not null)),
  check ((kind = 'recovery_single') = (effective_after is not null)),
  check (not then_single or kind in ('remove_role', 'revoke_membership')),
  check ((status = 'waiting') = (decided_at is null)),
  check (status not in ('approved', 'rejected') or decided_by <> requested_by),
  check (confirmed_by is null or (kind = 'recovery_single' and confirmed_by <> requested_by and confirmed_at is not null and length(trim(confirm_note)) >= 10)),
  check (kind <> 'recovery_single' or status <> 'completed' or confirmed_by is not null)
);
create unique index biz_governance_requests_one_waiting on public.biz_governance_requests (apartment_id, kind, coalesce(membership_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(role, '')) where status = 'waiting';
create index biz_governance_requests_apartment on public.biz_governance_requests (apartment_id, requested_at desc);
create trigger biz_governance_requests_no_delete before delete on public.biz_governance_requests for each row execute function public.biz_i_forbid_change();
-- apartments where two or more different people have been able to approve (at install, or at any moment since): never deleted
create table public.biz_governance_latch (apartment_id uuid primary key references public.living_apartments (id) on delete restrict, since timestamptz not null default now());
create trigger biz_governance_latch_immutable before update or delete on public.biz_governance_latch for each row execute function public.biz_i_forbid_change();
-- objections to a recovery request, by any member; closed by the person who objected or answered by a member who may confirm
create table public.biz_governance_objections (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.biz_governance_requests (id) on delete restrict,
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  raised_by uuid not null, raised_at timestamptz not null default now(),
  note text not null check (length(trim(note)) between 10 and 1000),
  status text not null default 'open' check (status in ('open', 'withdrawn', 'resolved')),
  closed_by uuid, closed_at timestamptz, close_note text,
  check ((status = 'open') = (closed_at is null)),
  check (status <> 'resolved' or (closed_by <> raised_by and length(trim(close_note)) >= 10))
);
create index biz_governance_objections_request on public.biz_governance_objections (request_id);
create trigger biz_governance_objections_no_delete before delete on public.biz_governance_objections for each row execute function public.biz_i_forbid_change();

do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.biz_notifications'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%bill_published%';
  if c is null then raise exception 'the notification kinds constraint was not found'; end if;
  execute format('alter table public.biz_notifications drop constraint %I', c);
  alter table public.biz_notifications add constraint biz_notifications_kind_check check (kind in ('bill_published', 'payment_recorded', 'payment_reversed', 'dues_overdue', 'reimbursement', 'advance', 'announcement', 'governance'));
end $$;

-- ═══ 2. Helpers ═══
create function public.biz_i_is_poster(p_apartment uuid, p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                  where r.apartment_id = p_apartment and m.user_id = p_user and r.role in ('admin', 'treasurer') and r.valid_during @> current_date and m.status = 'active' and m.valid_during @> current_date)
$$;
-- two or more different people have been able to approve, at install or at some moment since
create function public.biz_i_independence_latched(p_apartment uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.biz_governance_latch where apartment_id = p_apartment)
$$;
create function public.biz_i_trg_governance_latch() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.role in ('admin', 'treasurer') and public.biz_i_posters(new.apartment_id) >= 2 then insert into public.biz_governance_latch (apartment_id) values (new.apartment_id) on conflict do nothing; end if;
  return null;
end $$;
create trigger biz_management_roles_latch after insert on public.fnd_management_roles for each row execute function public.biz_i_trg_governance_latch();
insert into public.biz_governance_latch (apartment_id) select a.id from public.living_apartments a where public.biz_i_posters(a.id) >= 2;
-- with no explicit rule: may the person who entered something approve it themselves? Only while one person can approve and two never have.
create function public.biz_i_alone_ok(p_apartment uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.biz_i_posters(p_apartment) <= 1 and not public.biz_i_independence_latched(p_apartment)
$$;
-- independent approval is required but nobody independent is left
create function public.biz_i_needs_recovery(p_apartment uuid) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c public.biz_approval_policies := public.biz_i_policy_current(p_apartment);
begin
  if public.biz_i_posters(p_apartment) > 1 then return false; end if;
  if c.id is null then return public.biz_i_independence_latched(p_apartment); end if;
  return c.mode in ('maker_checker', 'threshold');
end $$;
create function public.biz_i_governance_version(p_apartment uuid) returns text language sql stable security definer set search_path = '' as $$
  select md5(coalesce((select string_agg(m.user_id::text || ':' || r.role, ',' order by m.user_id, r.role) from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                        where r.apartment_id = p_apartment and r.role in ('admin', 'treasurer') and r.valid_during @> current_date and m.status = 'active' and m.valid_during @> current_date), '')
             || '|' || coalesce((public.biz_i_policy_current(p_apartment)).id::text, 'none'))
$$;
-- the people who can approve changed: waiting requests made under the old set are closed and must be asked again
create function public.biz_i_governance_changed(p_apartment uuid, p_except uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.biz_governance_requests set status = 'stale', decided_by = auth.uid(), decided_at = now(), decision_note = 'the people who can approve, or the approval rule, changed; ask again'
   where apartment_id = p_apartment and status = 'waiting' and id is distinct from p_except and base_version <> public.biz_i_governance_version(p_apartment);
  update public.biz_approval_policy_requests set status = 'withdrawn', decided_by = auth.uid(), decided_at = now(), decision_note = 'the people who can approve changed; ask again'
   where apartment_id = p_apartment and status = 'waiting';
end $$;

-- ═══ 3. The governed actions themselves (internal: the public doors decide whether a second person is needed) ═══
create function public.biz_i_do_grant_role(p_membership uuid, p_role text, p_by uuid) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships;
begin
  select * into m from public.fnd_memberships where id = p_membership;
  if m.status <> 'active' or not (m.valid_during @> current_date) then raise exception 'the membership is not active' using errcode = '22023'; end if;
  if exists (select 1 from public.fnd_management_roles where membership_id = m.id and role = p_role and valid_during @> current_date) then raise exception 'that role is already held' using errcode = '55000'; end if;
  insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values (m.apartment_id, m.id, p_role, daterange(current_date, null, '[)'));
  perform public.fnd_audit(m.apartment_id, 'role_granted', 'membership', m.id::text, jsonb_build_object('role', p_role, 'by', p_by));
end $$;
create function public.biz_i_do_remove_role(p_membership uuid, p_role text, p_end date, p_by uuid) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships;
begin
  select * into m from public.fnd_memberships where id = p_membership;
  if p_role = 'admin' and (select count(*) from public.fnd_management_roles r join public.fnd_memberships mm on mm.id = r.membership_id where r.apartment_id = m.apartment_id and r.role = 'admin' and r.valid_during @> current_date and mm.status = 'active') <= 1 then
    raise exception 'the last administrator cannot be removed' using errcode = '55000'; end if;
  update public.fnd_management_roles set valid_during = daterange(lower(valid_during), greatest(p_end, lower(valid_during) + 1), '[)') where membership_id = m.id and role = p_role and upper_inf(valid_during);
  if not found then raise exception 'that role is not currently held' using errcode = '55000'; end if;
  perform public.fnd_audit(m.apartment_id, 'role_removed', 'membership', m.id::text, jsonb_build_object('role', p_role, 'by', p_by));
end $$;
create function public.biz_i_do_revoke_membership(p_membership uuid, p_reason text, p_by uuid) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships; v_end date := current_date;
begin
  select * into m from public.fnd_memberships where id = p_membership for update;
  if m.status = 'revoked' then return; end if;
  if exists (select 1 from public.fnd_management_roles r where r.membership_id = m.id and r.role = 'admin' and r.valid_during @> current_date)
     and (select count(*) from public.fnd_management_roles r join public.fnd_memberships mm on mm.id = r.membership_id where r.apartment_id = m.apartment_id and r.role = 'admin' and r.valid_during @> current_date and mm.status = 'active') <= 1 then
    raise exception 'the last administrator cannot be revoked' using errcode = '55000'; end if;
  update public.fnd_memberships set status = 'revoked', revoked_at = now(), revoked_by = p_by, revoke_reason = p_reason, valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where id = m.id;
  update public.fnd_management_roles set valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where membership_id = m.id and (upper_inf(valid_during) or upper(valid_during) > v_end);
  update public.fnd_flat_relationships set valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where membership_id = m.id and (upper_inf(valid_during) or upper(valid_during) > v_end);
  update public.fnd_flat_responsibility set valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where membership_id = m.id and (upper_inf(valid_during) or upper(valid_during) > v_end);
  perform public.fnd_audit(m.apartment_id, 'membership_revoked', 'membership', m.id::text, jsonb_build_object('reason', p_reason, 'by', p_by));
end $$;
-- does this change need a second person? (financial roles only, only while two or more can approve, never for removing yourself)
create function public.biz_i_governed(p_apartment uuid, p_target_user uuid, p_financial boolean) returns boolean language sql stable security definer set search_path = '' as $$
  select p_financial and p_target_user is distinct from auth.uid() and public.biz_i_posters(p_apartment) >= 2
$$;

-- ═══ 4. Public doors (same names and signatures as before) ═══
create or replace function public.biz_grant_role(p_membership uuid, p_role text, p_from date default current_date) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships;
begin
  select * into m from public.fnd_memberships where id = p_membership;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.status <> 'active' then raise exception 'the membership is not active' using errcode = '22023'; end if;
  if p_role in ('admin', 'treasurer') then
    perform pg_advisory_xact_lock(hashtextextended('fnd:' || m.apartment_id::text, 0));
    if public.biz_i_posters(m.apartment_id) >= 2 then raise exception 'giving someone a role that can approve money needs a second person: ask for it, and another administrator or treasurer approves it' using errcode = '55000'; end if;
    if p_from <> current_date then raise exception 'a role that can approve money starts today' using errcode = '22023'; end if;
    perform public.biz_i_do_grant_role(m.id, p_role, auth.uid());
    perform public.biz_i_governance_changed(m.apartment_id, null);
    return;
  end if;
  insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values (m.apartment_id, m.id, p_role, daterange(p_from, null, '[)'));
  perform public.fnd_audit(m.apartment_id, 'role_granted', 'membership', m.id::text, jsonb_build_object('role', p_role));
end $$;
create or replace function public.biz_remove_role(p_membership uuid, p_role text, p_end date default current_date) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships;
begin
  select * into m from public.fnd_memberships where id = p_membership;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || m.apartment_id::text, 0));
  if public.biz_i_governed(m.apartment_id, m.user_id, p_role in ('admin', 'treasurer')) then
    raise exception 'removing a role that can approve money from another person needs a second person: ask for it, and another administrator or treasurer (it may be the person concerned) approves it' using errcode = '55000'; end if;
  perform public.biz_i_do_remove_role(m.id, p_role, p_end, auth.uid());
  if p_role in ('admin', 'treasurer') then perform public.biz_i_governance_changed(m.apartment_id, null); end if;
end $$;
create or replace function public.fnd_revoke_membership(p_membership uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships; v_fin boolean;
begin
  select * into m from public.fnd_memberships where id = p_membership;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_is_admin(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.status = 'revoked' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || m.apartment_id::text, 0));
  v_fin := exists (select 1 from public.fnd_management_roles r where r.membership_id = m.id and r.role in ('admin', 'treasurer') and r.valid_during @> current_date);
  if public.biz_i_governed(m.apartment_id, m.user_id, v_fin) then
    raise exception 'this person can approve money; ending their membership needs a second person: ask for it, and another administrator or treasurer (it may be the person concerned) approves it' using errcode = '55000'; end if;
  perform public.biz_i_do_revoke_membership(m.id, p_reason, auth.uid());
  if v_fin then perform public.biz_i_governance_changed(m.apartment_id, null); end if;
end $$;
-- inviting straight into a financial role is refused while two or more can approve (the invitation would hand out the role without a second person)
do $$
declare f text := pg_get_functiondef('public.fnd_invite(uuid,text,uuid,text,text,integer)'::regprocedure); old text := 'if not public.fnd_is_admin(p_apartment) then raise exception ''not allowed'' using errcode = ''42501''; end if;';
begin
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'fnd_invite is not the expected version'; end if;
  execute replace(f, old, old || E'\n  if p_role in (''admin'', ''treasurer'') and public.biz_i_posters(p_apartment) >= 2 then raise exception ''invite the person first; giving them a role that can approve money is then asked for and approved by a second person'' using errcode = ''55000''; end if;');
end $$;

-- ═══ 5. Requests for governed changes ═══
create function public.biz_request_governance_change(p_apartment uuid, p_kind text, p_membership uuid, p_role text, p_then_single boolean, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships; v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_kind not in ('grant_role', 'remove_role', 'revoke_membership') then raise exception 'the change must be grant_role, remove_role or revoke_membership' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if (p_kind = 'revoke_membership') <> (p_role is null) or (p_role is not null and p_role not in ('admin', 'treasurer')) then raise exception 'name the role (admin or treasurer) for a role change, and none for ending a membership' using errcode = '22023'; end if;
  if coalesce(p_then_single, false) and p_kind = 'grant_role' then raise exception 'one-person approval can only follow a removal' using errcode = '22023'; end if;
  select * into m from public.fnd_memberships where id = p_membership and apartment_id = p_apartment;
  if m.id is null then raise exception 'that person is not a member of this apartment' using errcode = '22023'; end if;
  if m.status <> 'active' then raise exception 'the membership is not active' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if public.biz_i_posters(p_apartment) < 2 then raise exception 'nobody else can approve here; make the change directly' using errcode = '55000'; end if;
  if m.user_id = auth.uid() and p_kind <> 'grant_role' then raise exception 'removing your own role needs nobody else; do it directly' using errcode = '55000'; end if;
  if p_kind = 'grant_role' and exists (select 1 from public.fnd_management_roles where membership_id = m.id and role = p_role and valid_during @> current_date) then raise exception 'that role is already held' using errcode = '55000'; end if;
  if p_kind = 'remove_role' and not exists (select 1 from public.fnd_management_roles where membership_id = m.id and role = p_role and valid_during @> current_date) then raise exception 'that role is not currently held' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_governance_requests where apartment_id = p_apartment and kind = p_kind and membership_id = m.id and coalesce(role, '') = coalesce(p_role, '') and status = 'waiting') then raise exception 'the same change is already waiting for a decision' using errcode = '55000'; end if;
  insert into public.biz_governance_requests (apartment_id, kind, membership_id, role, then_single, reason, base_version, requested_by)
  values (p_apartment, p_kind, m.id, p_role, coalesce(p_then_single, false), trim(p_reason), public.biz_i_governance_version(p_apartment), auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'governance_requested', 'governance_request', v::text, jsonb_build_object('kind', p_kind, 'membership', m.id, 'role', p_role, 'then_single', coalesce(p_then_single, false)));
  return v;
end $$;
create function public.biz_decide_governance_change(p_request uuid, p_approve boolean, p_note text) returns text language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests; m public.fnd_memberships;
begin
  select * into q from public.biz_governance_requests where id = p_request;
  if q.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(q.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'say whether you approve' using errcode = '22023'; end if;
  if p_note is null or length(trim(p_note)) < 3 then raise exception 'a note is required' using errcode = '22023'; end if;
  if q.kind = 'recovery_single' then raise exception 'a recovery request is completed or withdrawn by the person who asked for it' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_governance_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  if q.requested_by = auth.uid() then
    if p_approve then raise exception 'a different person must approve this change' using errcode = '42501'; end if;
    update public.biz_governance_requests set status = 'withdrawn', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'governance_withdrawn', 'governance_request', q.id::text, '{}'::jsonb);
    return 'withdrawn';
  end if;
  if not p_approve then
    update public.biz_governance_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'governance_rejected', 'governance_request', q.id::text, '{}'::jsonb);
    return 'rejected';
  end if;
  if q.base_version <> public.biz_i_governance_version(q.apartment_id) then
    update public.biz_governance_requests set status = 'stale', decided_by = auth.uid(), decided_at = now(), decision_note = 'the people who can approve, or the approval rule, changed; ask again' where id = q.id;
    return 'stale';
  end if;
  if not public.biz_i_is_poster(q.apartment_id, q.requested_by) or not exists (select 1 from public.fnd_management_roles r join public.fnd_memberships mm on mm.id = r.membership_id where mm.apartment_id = q.apartment_id and mm.user_id = q.requested_by and r.role = 'admin' and r.valid_during @> current_date and mm.status = 'active') then
    raise exception 'the person who asked for this is no longer an administrator; ask again' using errcode = '55000'; end if;
  if q.kind = 'grant_role' then perform public.biz_i_do_grant_role(q.membership_id, q.role, q.requested_by);
  elsif q.kind = 'remove_role' then perform public.biz_i_do_remove_role(q.membership_id, q.role, current_date, q.requested_by);
  else select * into m from public.fnd_memberships where id = q.membership_id; perform public.biz_i_do_revoke_membership(q.membership_id, q.reason, q.requested_by);
  end if;
  update public.biz_governance_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id;
  if q.then_single then perform public.biz_i_policy_install(q.apartment_id, 'single', null, 'agreed with the removal: ' || q.reason, q.requested_by); end if;
  perform public.fnd_audit(q.apartment_id, 'governance_approved', 'governance_request', q.id::text, jsonb_build_object('kind', q.kind, 'then_single', q.then_single));
  perform public.biz_i_governance_changed(q.apartment_id, q.id);
  return 'approved';
end $$;
-- Recovery: independent approval is required but only one person can approve. One-person approval comes ONLY from:
--   a documented request (reason) + at least 7 days + every member told in the app + no open objection +
--   a confirmation by an eligible member who is not the person asking (a committee secretary or auditor, or a flat owner or
--   co-owner, whose membership and role or ownership began before the request was made) + the person asking completes it.
-- Waiting alone never grants anything. Entries that were waiting for a second person keep needing one after recovery.
create function public.biz_i_recovery_confirmer(p_apartment uuid, p_user uuid, p_before date) returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null and not public.biz_i_is_poster(p_apartment, p_user) and exists (
    select 1 from public.fnd_memberships m where m.apartment_id = p_apartment and m.user_id = p_user and m.status = 'active' and m.valid_during @> current_date and lower(m.valid_during) < p_before
       and (exists (select 1 from public.fnd_management_roles r where r.membership_id = m.id and r.role in ('secretary', 'auditor') and r.valid_during @> current_date and lower(r.valid_during) < p_before)
         or exists (select 1 from public.fnd_flat_relationships f where f.membership_id = m.id and f.relationship in ('owner', 'co_owner') and f.valid_during @> current_date and lower(f.valid_during) < p_before)))
$$;
-- the same test for the signed-in person only (views call it; function privileges in a view are the caller's)
create function public.biz_recovery_can_confirm(p_apartment uuid, p_before date) returns boolean language sql stable security definer set search_path = '' as $$
  select public.biz_i_recovery_confirmer(p_apartment, auth.uid(), p_before)
$$;
create function public.biz_i_recovery_notice(p_apartment uuid, p_request uuid, p_title text, p_body text) returns void language sql security definer set search_path = '' as $$
  insert into public.biz_notifications (apartment_id, audience, kind, title, body, data, ref_type, ref_id, created_by)
  select p_apartment, 'apartment', 'governance', left(p_title, 200), left(p_body, 1000), jsonb_build_object('request_id', p_request), x.t, x.r, auth.uid()
    from (select case when e then 'governance_event' else 'governance_request' end t, case when e then gen_random_uuid() else p_request end r
            from (select exists (select 1 from public.biz_notifications n where n.apartment_id = p_apartment and n.kind = 'governance' and n.ref_type = 'governance_request' and n.ref_id = p_request) e) y) x
$$;
create function public.biz_request_governance_recovery(p_apartment uuid, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_after timestamptz := now() + interval '7 days';
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 10 then raise exception 'explain why nobody else can approve (at least 10 characters)' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if not public.biz_i_needs_recovery(p_apartment) then raise exception 'recovery is only for an apartment that needs two people to approve but has only one who can' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_governance_requests where apartment_id = p_apartment and kind = 'recovery_single' and status = 'waiting') then raise exception 'a recovery request is already waiting' using errcode = '55000'; end if;
  insert into public.biz_governance_requests (apartment_id, kind, reason, base_version, effective_after, requested_by) values (p_apartment, 'recovery_single', trim(p_reason), public.biz_i_governance_version(p_apartment), v_after, auth.uid()) returning id into v;
  perform public.biz_i_recovery_notice(p_apartment, v, 'An administrator asked to approve money alone',
    'Only one person can approve money in this apartment now. They asked to approve their own entries. This can happen only after ' || to_char(v_after at time zone 'UTC', 'DD Mon YYYY')
    || ', only if nobody has an open objection, and only after a committee secretary or auditor, or a flat owner, confirms it. Reason given: ' || left(trim(p_reason), 500)
    || '. If you disagree, open Approvals and object. If you can be a second approver, tell your committee.');
  perform public.fnd_audit(p_apartment, 'governance_recovery_requested', 'governance_request', v::text, jsonb_build_object('effective_after', v_after, 'reason', trim(p_reason)));
  return v;
end $$;
create function public.biz_object_governance_recovery(p_request uuid, p_note text) returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests; v uuid;
begin
  select * into q from public.biz_governance_requests where id = p_request;
  if q.id is null or q.kind <> 'recovery_single' or not public.fnd_is_member(q.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if q.requested_by = auth.uid() then raise exception 'you cannot object to your own request; withdraw it instead' using errcode = '42501'; end if;
  if p_note is null or length(trim(p_note)) < 10 then raise exception 'say why you object (at least 10 characters)' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_governance_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  if exists (select 1 from public.biz_governance_objections where request_id = q.id and raised_by = auth.uid() and status = 'open') then raise exception 'you already have an open objection to this request' using errcode = '55000'; end if;
  insert into public.biz_governance_objections (request_id, apartment_id, raised_by, note) values (q.id, q.apartment_id, auth.uid(), left(trim(p_note), 1000)) returning id into v;
  -- an objection cancels any confirmation given so far: the confirming member must look again
  if q.confirmed_by is not null then
    update public.biz_governance_requests set confirmed_by = null, confirmed_at = null, confirm_note = null where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'governance_recovery_confirmation_cleared', 'governance_request', q.id::text, jsonb_build_object('because', 'objection', 'objection', v));
  end if;
  perform public.biz_i_recovery_notice(q.apartment_id, q.id, 'A member objected to the request to approve money alone',
    'The request cannot be completed while the objection is open. The objection can be withdrawn by the person who raised it, or answered and closed by a committee secretary or auditor, or a flat owner, who is not the administrator who asked.');
  perform public.fnd_audit(q.apartment_id, 'governance_recovery_objected', 'governance_request', q.id::text, jsonb_build_object('objection', v));
  return v;
end $$;
create function public.biz_close_recovery_objection(p_objection uuid, p_note text) returns text language plpgsql security definer set search_path = '' as $$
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
  elsif q.requested_by <> auth.uid() and public.biz_i_recovery_confirmer(q.apartment_id, auth.uid(), q.requested_at::date) then
    if p_note is null or length(trim(p_note)) < 10 then raise exception 'explain how the objection was answered (at least 10 characters)' using errcode = '22023'; end if;
    v_st := 'resolved';
  else raise exception 'only the person who objected, or a member who may confirm the request (not the administrator who asked), can close an objection' using errcode = '42501';
  end if;
  update public.biz_governance_objections set status = v_st, closed_by = auth.uid(), closed_at = now(), close_note = nullif(left(trim(coalesce(p_note, '')), 1000), '') where id = o.id;
  perform public.fnd_audit(o.apartment_id, 'governance_recovery_objection_' || v_st, 'governance_request', q.id::text, jsonb_build_object('objection', o.id));
  return v_st;
end $$;
create function public.biz_confirm_governance_recovery(p_request uuid, p_approve boolean, p_note text) returns text language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests;
begin
  select * into q from public.biz_governance_requests where id = p_request;
  if q.id is null or q.kind <> 'recovery_single' or not public.fnd_is_member(q.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_approve is null then raise exception 'say whether you confirm' using errcode = '22023'; end if;
  if p_note is null or length(trim(p_note)) < 10 then raise exception 'a note is required (at least 10 characters)' using errcode = '22023'; end if;
  if q.requested_by = auth.uid() then raise exception 'a different person must confirm this request' using errcode = '42501'; end if;
  if not public.biz_i_recovery_confirmer(q.apartment_id, auth.uid(), q.requested_at::date) then
    raise exception 'only a committee secretary or auditor, or a flat owner, who was a member before the request was made can confirm it' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_governance_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  if not p_approve then
    update public.biz_governance_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note), confirmed_by = null, confirmed_at = null, confirm_note = null where id = q.id;
    perform public.biz_i_recovery_notice(q.apartment_id, q.id, 'The request to approve money alone was turned down', 'A member who may confirm it said no. Nothing changed: a second person is still needed to approve money. Note: ' || left(trim(p_note), 500));
    perform public.fnd_audit(q.apartment_id, 'governance_recovery_rejected', 'governance_request', q.id::text, '{}'::jsonb);
    return 'rejected';
  end if;
  if q.confirmed_by is not null then raise exception 'this request is already confirmed' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_governance_objections where request_id = q.id and status = 'open') then raise exception 'there is an open objection: it must be withdrawn or answered first' using errcode = '55000'; end if;
  update public.biz_governance_requests set confirmed_by = auth.uid(), confirmed_at = now(), confirm_note = trim(p_note) where id = q.id;
  perform public.biz_i_recovery_notice(q.apartment_id, q.id, 'A member confirmed the request to approve money alone',
    'It can be completed from ' || to_char(q.effective_after at time zone 'UTC', 'DD Mon YYYY') || ' if nobody objects before then. You can still object in Approvals.');
  perform public.fnd_audit(q.apartment_id, 'governance_recovery_confirmed', 'governance_request', q.id::text,
    jsonb_build_object('statement', 'I am not the administrator who asked. I am a committee secretary or auditor, or a flat owner here. I agree that one person may approve money until a second approver is added.', 'note', trim(p_note)));
  return 'confirmed';
end $$;
create function public.biz_revoke_recovery_confirmation(p_request uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests;
begin
  select * into q from public.biz_governance_requests where id = p_request;
  if q.id is null or q.kind <> 'recovery_single' or not public.fnd_is_member(q.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null or q.confirmed_by is distinct from auth.uid() then raise exception 'only the member who confirmed can take the confirmation back' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_governance_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  update public.biz_governance_requests set confirmed_by = null, confirmed_at = null, confirm_note = null where id = q.id;
  perform public.fnd_audit(q.apartment_id, 'governance_recovery_confirmation_revoked', 'governance_request', q.id::text, jsonb_build_object('note', nullif(trim(coalesce(p_note, '')), '')));
end $$;
create function public.biz_complete_governance_recovery(p_request uuid) returns text language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests; v uuid; n int;
begin
  select * into q from public.biz_governance_requests where id = p_request;
  if q.id is null or q.kind <> 'recovery_single' then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if q.requested_by <> auth.uid() or not public.fnd_is_admin(q.apartment_id) then raise exception 'only the administrator who asked can complete it' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_governance_requests where id = p_request for update;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  if now() < q.effective_after then raise exception 'this can be completed from % (members are given 7 days to respond)', to_char(q.effective_after at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_governance_objections where request_id = q.id and status = 'open') then raise exception 'there is an open objection: it must be withdrawn or answered first' using errcode = '55000'; end if;
  if q.confirmed_by is null then raise exception 'waiting is not enough: a committee secretary or auditor, or a flat owner, must confirm the request first' using errcode = '55000'; end if;
  if q.base_version <> public.biz_i_governance_version(q.apartment_id) or not public.biz_i_needs_recovery(q.apartment_id) then
    update public.biz_governance_requests set status = 'stale', decided_by = auth.uid(), decided_at = now(), decision_note = 'the people who can approve changed while it waited; nothing was changed' where id = q.id;
    return 'stale';
  end if;
  if not public.biz_i_recovery_confirmer(q.apartment_id, q.confirmed_by, q.requested_at::date) then
    update public.biz_governance_requests set confirmed_by = null, confirmed_at = null, confirm_note = null where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'governance_recovery_confirmation_cleared', 'governance_request', q.id::text, jsonb_build_object('because', 'the member who confirmed may no longer confirm'));
    return 'needs_confirmation';
  end if;
  v := public.biz_i_policy_install(q.apartment_id, 'single', null, 'recovery confirmed by a member after 7 days: ' || q.reason, auth.uid());
  update public.biz_governance_requests set status = 'completed', decided_by = q.confirmed_by, decided_at = now(), decision_note = 'one-person approval installed; confirmed: ' || q.confirm_note where id = q.id;
  perform public.biz_i_governance_changed(q.apartment_id, q.id);
  select count(*)::int into n from public.biz_money_entries where apartment_id = q.apartment_id and status in ('waiting', 'reversal_waiting');
  n := n + (select count(*)::int from public.biz_expenses where apartment_id = q.apartment_id and status = 'submitted');
  perform public.biz_i_recovery_notice(q.apartment_id, q.id, 'One person can now approve money',
    'After 7 days and a member''s confirmation, one administrator may approve money alone until a second approver is added. ' || n || ' entries that were already waiting still need a second person.');
  perform public.fnd_audit(q.apartment_id, 'governance_recovery_completed', 'governance_request', q.id::text, jsonb_build_object('policy', v, 'confirmed_by', q.confirmed_by, 'still_waiting_for_second_person', n));
  return 'completed';
end $$;
create function public.biz_withdraw_governance_recovery(p_request uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare q public.biz_governance_requests;
begin
  select * into q from public.biz_governance_requests where id = p_request for update;
  if q.id is null or q.kind <> 'recovery_single' then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null or q.requested_by <> auth.uid() then raise exception 'only the administrator who asked can withdraw it' using errcode = '42501'; end if;
  if q.status <> 'waiting' then raise exception 'this request is already %', q.status using errcode = '55000'; end if;
  update public.biz_governance_requests set status = 'withdrawn', decided_by = auth.uid(), decided_at = now(), decision_note = coalesce(nullif(trim(p_note), ''), 'withdrawn') where id = q.id;
  perform public.biz_i_recovery_notice(q.apartment_id, q.id, 'The request to approve money alone was withdrawn', 'Nothing changed.');
  perform public.fnd_audit(q.apartment_id, 'governance_withdrawn', 'governance_request', q.id::text, '{}'::jsonb);
end $$;
-- what waited for a second person keeps needing one: recovery or a relaxed rule never makes a waiting entry self-approvable
do $$
declare f text := pg_get_functiondef('public.biz_decide_money_entry(uuid,boolean,text)'::regprocedure);
  old text := 'if p_approve and v_by = auth.uid() and not (public.biz_i_posters(m.apartment_id) = 1 and public.biz_i_money_self_ok(m.apartment_id, m.amount)) then raise exception ''a different person must approve this'' using errcode = ''42501''; end if;';
begin
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'biz_decide_money_entry is not the expected version'; end if;
  execute replace(f, old, 'if p_approve and v_by = auth.uid() then raise exception ''a different person must approve this: it was entered when a second person was needed (say no to withdraw it, and enter it again)'' using errcode = ''42501''; end if;');
end $$;

-- ═══ 6. Approval no longer becomes one-person approval by removing people ═══
create or replace function public.biz_i_money_self_ok(p_apartment uuid, p_amount numeric) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare pol jsonb := public.biz_i_policy_for(p_apartment, p_amount);
begin
  return not (pol->>'mode' = 'maker_checker' or (pol->>'mode' = 'threshold' and (pol->>'required')::int = 2) or (pol->>'mode' = 'legacy' and not public.biz_i_alone_ok(p_apartment)));
end $$;
create or replace function public.biz_set_approval_policy(p_apartment uuid, p_mode text, p_threshold numeric, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform public.biz_i_policy_check(p_apartment, p_mode, p_threshold, p_reason);
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if public.biz_i_policy_weaker(p_apartment, p_mode, p_threshold) then
    if public.biz_i_posters(p_apartment) > 1 then raise exception 'making expense approval less strict needs a second person: ask for the change, and another administrator or treasurer approves it' using errcode = '55000'; end if;
    if public.biz_i_needs_recovery(p_apartment) then raise exception 'two people have been able to approve here, and only one can now: add a second approver, or ask for recovery (members are told and it takes 7 days)' using errcode = '55000'; end if;
  end if;
  v := public.biz_i_policy_install(p_apartment, p_mode, p_threshold, p_reason, auth.uid());
  perform public.biz_i_governance_changed(p_apartment, null);
  return v;
end $$;
do $$
declare f text := pg_get_functiondef('public.biz_approve_expense(uuid)'::regprocedure);
  o1 text := 'if v_mode = ''legacy'' and public.biz_i_posters(e.apartment_id) > 1 then';
  o2 text := 'select count(*)::int into v_count from public.biz_expense_approvals where expense_id = e.id and decision = ''approve'';';
  o3 text := 'if v_count + 1 >= v_req then';
begin
  if (length(f) - length(replace(f, o1, ''))) <> length(o1) or (length(f) - length(replace(f, o2, ''))) <> length(o2) or (length(f) - length(replace(f, o3, ''))) <> length(o3) then raise exception 'biz_approve_expense is not the expected version'; end if;
  f := replace(f, o1, 'if v_mode = ''legacy'' and not public.biz_i_alone_ok(e.apartment_id) then');
  -- approvals from people who can no longer approve do not count towards completion
  f := replace(f, o3, 'if (select count(*) from public.biz_expense_approvals x where x.expense_id = e.id and x.decision = ''approve'' and public.biz_i_is_poster(e.apartment_id, x.approver)) >= v_req then');
  execute f;
end $$;

-- ═══ 7. Finding D: a repeated adjustment with different figures is refused ═══
do $$
declare f text := pg_get_functiondef('public.biz_post_adjustment(uuid,uuid,text,numeric,text,text)'::regprocedure);
  old text := 'if v_old.id is not null then return jsonb_build_object(''adjustment_id'', v_old.id, ''txn_id'', v_old.txn_id, ''replayed'', true); end if;';
begin
  if (length(f) - length(replace(f, old, ''))) <> length(old) then raise exception 'biz_post_adjustment is not the expected version'; end if;
  execute replace(f, old, 'if v_old.id is not null then
    if v_old.period_id = per.id and v_old.flat_id is not distinct from p_flat and v_old.direction = p_direction and v_old.amount = p_amount then return jsonb_build_object(''adjustment_id'', v_old.id, ''txn_id'', v_old.txn_id, ''replayed'', true); end if;
    raise exception ''this adjustment was already recorded with different figures (% %); it was not changed. Record a new adjustment for the difference'', v_old.direction, v_old.amount using errcode = ''23505'';
  end if;');
end $$;

-- ═══ 8. Finding C: can the current rule be met with the people we have? (read-only, managers) ═══
create function public.biz_approval_capacity(p_apartment uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.biz_approval_policies; n int; w jsonb := '[]'::jsonb;
begin
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  c := public.biz_i_policy_current(p_apartment); n := public.biz_i_posters(p_apartment);
  if c.mode = 'threshold' and n < 3 then w := w || jsonb_build_array('With ' || n || ' people who can approve, an expense above ' || c.threshold || ' can never be approved: it needs two approvers besides the person who entered it. Add an approver or change the rule.'); end if;
  if c.mode = 'maker_checker' and n < 2 then w := w || jsonb_build_array('Only one person can approve, and the rule needs a second person: nothing entered can be approved. Add an approver, or ask for recovery.'); end if;
  if c.id is null and n < 2 and public.biz_i_independence_latched(p_apartment) then w := w || jsonb_build_array('Two people used to be able to approve and only one can now: entries cannot be approved by the person who made them. Add an approver, or ask for recovery.'); end if;
  return jsonb_build_object('approvers', n, 'mode', coalesce(c.mode, 'not set'), 'threshold', c.threshold, 'independent_required', not public.biz_i_alone_ok(p_apartment) or c.mode in ('maker_checker', 'threshold'),
    'needs_recovery', public.biz_i_needs_recovery(p_apartment), 'warnings', w);
end $$;

-- ═══ 9. View ═══
create view public.biz_v_governance_requests with (security_barrier = true) as
  select q.id as request_id, q.apartment_id, q.kind, q.membership_id, m.user_id as member_user_id, coalesce(p.display_name, '') as member_name, q.role, q.then_single, q.reason, q.status,
         q.effective_after, q.requested_by, q.requested_at, q.decided_by, q.decided_at, q.decision_note, (q.requested_by = auth.uid()) as mine,
         (q.status = 'waiting' and q.kind <> 'recovery_single' and q.requested_by <> auth.uid() and public.fnd_can_post(q.apartment_id)) as i_can_decide
    from public.biz_governance_requests q left join public.fnd_memberships m on m.id = q.membership_id left join public.fnd_user_profiles p on p.user_id = m.user_id
   where public.fnd_is_manager(q.apartment_id);
-- recovery requests and objections: every member of the apartment sees them (they are the people it protects)
create view public.biz_v_governance_recovery with (security_barrier = true) as
  select q.id as request_id, q.apartment_id, q.status, q.reason, q.requested_at, q.effective_after, coalesce(pr.display_name, '') as requested_by_name, (q.requested_by = auth.uid()) as mine,
         q.confirmed_at, coalesce(pc.display_name, '') as confirmed_by_name, (q.confirmed_by = auth.uid()) as i_confirmed, q.confirm_note, q.decided_at, q.decision_note,
         (select count(*)::int from public.biz_governance_objections o where o.request_id = q.id and o.status = 'open') as open_objections,
         (q.status = 'waiting' and q.requested_by <> auth.uid() and q.confirmed_by is null and public.biz_recovery_can_confirm(q.apartment_id, q.requested_at::date)) as i_can_confirm,
         (q.status = 'waiting' and q.requested_by <> auth.uid()) as i_can_object,
         (q.status = 'waiting' and q.requested_by = auth.uid() and now() >= q.effective_after and q.confirmed_by is not null
            and not exists (select 1 from public.biz_governance_objections o where o.request_id = q.id and o.status = 'open')) as i_can_complete
    from public.biz_governance_requests q left join public.fnd_user_profiles pr on pr.user_id = q.requested_by left join public.fnd_user_profiles pc on pc.user_id = q.confirmed_by
   where q.kind = 'recovery_single' and public.fnd_is_member(q.apartment_id);
create view public.biz_v_recovery_objections with (security_barrier = true) as
  select o.id as objection_id, o.request_id, o.apartment_id, o.note, o.status, o.raised_at, coalesce(p.display_name, '') as raised_by_name, (o.raised_by = auth.uid()) as mine,
         o.closed_at, o.close_note, coalesce(pc.display_name, '') as closed_by_name,
         (o.status = 'open' and (o.raised_by = auth.uid() or (q.requested_by <> auth.uid() and public.biz_recovery_can_confirm(q.apartment_id, q.requested_at::date)))) as i_can_close
    from public.biz_governance_objections o join public.biz_governance_requests q on q.id = o.request_id
    left join public.fnd_user_profiles p on p.user_id = o.raised_by left join public.fnd_user_profiles pc on pc.user_id = o.closed_by
   where public.fnd_is_member(o.apartment_id);

-- ═══ 10. Privileges and assertions ═══
do $$
declare t text; f record;
begin
  foreach t in array array['biz_governance_requests', 'biz_governance_latch', 'biz_governance_objections'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
  grant select on public.biz_governance_requests to authenticated;
  create policy biz_governance_requests_manager_read on public.biz_governance_requests for select to authenticated using (public.fnd_is_manager(apartment_id));
  foreach t in array array['biz_v_governance_requests', 'biz_v_governance_recovery', 'biz_v_recovery_objections'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
      'biz_i_is_poster', 'biz_i_independence_latched', 'biz_i_trg_governance_latch', 'biz_i_alone_ok', 'biz_i_needs_recovery', 'biz_i_governance_version', 'biz_i_governance_changed', 'biz_i_do_grant_role', 'biz_i_do_remove_role', 'biz_i_do_revoke_membership', 'biz_i_governed',
      'biz_grant_role', 'biz_remove_role', 'fnd_revoke_membership', 'fnd_invite', 'biz_request_governance_change', 'biz_decide_governance_change', 'biz_request_governance_recovery', 'biz_complete_governance_recovery', 'biz_withdraw_governance_recovery',
      'biz_i_recovery_confirmer', 'biz_recovery_can_confirm', 'biz_i_recovery_notice', 'biz_object_governance_recovery', 'biz_close_recovery_objection', 'biz_confirm_governance_recovery', 'biz_revoke_recovery_confirmation', 'biz_decide_money_entry',
      'biz_i_money_self_ok', 'biz_set_approval_policy', 'biz_approve_expense', 'biz_post_adjustment', 'biz_approval_capacity') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
