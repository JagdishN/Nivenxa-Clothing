-- NIVENXA LIVING: IDENTITY AND MEMBERSHIP WORKFLOWS (v1). PROPOSED, NOT APPLIED to any database. Depends on 20261210100000_living_foundation_identity_regional_ledger.sql (must be applied first).
-- Additive only: new objects prefixed biz_. No legacy table, row or policy is changed. Writes go through SECURITY DEFINER functions with an explicit, database-read authorisation check; clients may only SELECT.
-- WORKFLOWS: apartment creation and configuration (regional template, chart of accounts), optional blocks, flat creation, flat attributes, membership join requests and approval, flat relationships (owner, co-owner, tenant,
--   family; several residents per flat), the single financially responsible party per flat (history kept), owner/tenant transition, independent management roles (last administrator protected), context listing.
-- LEGACY NOTE: the legacy table living_memberships allows ONE apartment per user (unique user_id). Apartments created here live in the NEW identity model only; the legacy application does not see them.
--   Nothing here writes a legacy membership. Existing apartments are brought across with fnd_backfill_from_legacy (foundation migration).
-- Authorisation: administrators manage structure and people; administrators and treasurers manage flat attributes; any signed-in user may request to join with a join code; nobody can read another apartment.

do $$
begin
  if to_regprocedure('public.fnd_post_transaction(uuid,text,date,text,text,text,uuid,jsonb,uuid,text)') is null then raise exception 'the foundation migration must be applied first'; end if;
  if to_regclass('public.biz_flat_attributes') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

create table public.biz_flat_attributes (
  flat_id uuid primary key,
  apartment_id uuid not null,
  flat_type text check (flat_type is null or length(flat_type) between 1 and 40),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create table public.biz_join_requests (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  user_id uuid not null references auth.users (id) on delete restrict,
  flat_id uuid,
  relationship text not null check (relationship in ('owner', 'co_owner', 'tenant', 'family')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  created_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  membership_id uuid,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  check ((status = 'pending') = (decided_at is null) or status = 'withdrawn')
);
create unique index biz_join_requests_pending_uk on public.biz_join_requests (apartment_id, user_id, coalesce(flat_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'pending';

-- ── functions ──
create function public.biz_create_apartment(p_name text, p_address text, p_contact text, p_template text default 'IN', p_effective_from date default current_date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_apt uuid; v_mem uuid; v_code text;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_name is null or length(trim(p_name)) < 2 or length(p_name) > 120 then raise exception 'a name of 2 to 120 characters is required' using errcode = '22023'; end if;
  loop
    v_code := upper(substr(encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 1, 8));
    exit when not exists (select 1 from public.living_apartments where join_code = v_code);
  end loop;
  insert into public.living_apartments (name, address, admin_contact, join_code, created_by) values (trim(p_name), coalesce(p_address, ''), coalesce(p_contact, ''), v_code, v_uid) returning id into v_apt;
  insert into public.fnd_user_profiles (user_id) values (v_uid) on conflict do nothing;
  insert into public.fnd_memberships (user_id, apartment_id, created_by) values (v_uid, v_apt, v_uid) returning id into v_mem;
  insert into public.fnd_management_roles (apartment_id, membership_id, role) values (v_apt, v_mem, 'admin');
  perform public.fnd_apply_regional_template(v_apt, p_template, p_effective_from);
  perform public.fnd_init_apartment(v_apt);
  perform public.fnd_audit(v_apt, 'apartment_created', 'apartment', v_apt::text, jsonb_build_object('template', p_template));
  return jsonb_build_object('apartment_id', v_apt, 'membership_id', v_mem, 'join_code', v_code);
end $$;

create function public.biz_add_block(p_apartment uuid, p_code text, p_name text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.fnd_blocks (apartment_id, code, name) values (p_apartment, p_code, p_name) returning id into v;
  perform public.fnd_audit(p_apartment, 'block_added', 'block', v::text, jsonb_build_object('code', p_code));
  return v;
end $$;

-- Flat creation. A block is optional. Blocks are never required.
create function public.biz_add_flat(p_apartment uuid, p_flat_no text, p_block uuid default null, p_area numeric default null, p_flat_type text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_flat_no is null or length(trim(p_flat_no)) = 0 then raise exception 'a flat number is required' using errcode = '22023'; end if;
  if p_area is not null and p_area <= 0 then raise exception 'area must be positive' using errcode = '22023'; end if;
  if p_block is not null and not exists (select 1 from public.fnd_blocks where id = p_block and apartment_id = p_apartment) then raise exception 'that block is not in this apartment' using errcode = '22023'; end if;
  insert into public.living_flats (apartment_id, flat_no, sq_ft) values (p_apartment, trim(p_flat_no), p_area) returning id into v;
  if p_block is not null then insert into public.fnd_flat_details (flat_id, apartment_id, block_id) values (v, p_apartment, p_block); end if;
  if p_flat_type is not null then insert into public.biz_flat_attributes (flat_id, apartment_id, flat_type, updated_by) values (v, p_apartment, p_flat_type, auth.uid()); end if;
  update public.living_apartments set flat_count = (select count(*) from public.living_flats where apartment_id = p_apartment) where id = p_apartment;
  perform public.fnd_audit(p_apartment, 'flat_added', 'flat', v::text, jsonb_build_object('flat_no', p_flat_no));
  return v;
end $$;

create function public.biz_set_flat_attributes(p_flat uuid, p_area numeric, p_flat_type text) returns void language plpgsql security definer set search_path = '' as $$
declare v_apt uuid;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(v_apt) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_area is not null and p_area <= 0 then raise exception 'area must be positive' using errcode = '22023'; end if;
  update public.living_flats set sq_ft = p_area where id = p_flat;
  insert into public.biz_flat_attributes (flat_id, apartment_id, flat_type, updated_by) values (p_flat, v_apt, p_flat_type, auth.uid())
    on conflict (flat_id) do update set flat_type = excluded.flat_type, updated_by = excluded.updated_by, updated_at = now();
  perform public.fnd_audit(v_apt, 'flat_attributes_set', 'flat', p_flat::text, jsonb_build_object('area', p_area, 'type', p_flat_type));
end $$;

-- A signed-in user asks to join with the apartment's join code. Nothing is granted until an administrator approves.
create function public.biz_request_membership(p_join_code text, p_flat uuid, p_relationship text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_apt uuid; v uuid; v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select id into v_apt from public.living_apartments where join_code = upper(trim(coalesce(p_join_code, '')));
  if v_apt is null then raise exception 'that join code is not valid' using errcode = '22023'; end if;
  if p_flat is not null and not exists (select 1 from public.living_flats where id = p_flat and apartment_id = v_apt) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  insert into public.biz_join_requests (apartment_id, user_id, flat_id, relationship) values (v_apt, v_uid, p_flat, p_relationship) returning id into v;
  perform public.fnd_audit(v_apt, 'join_requested', 'join_request', v::text, jsonb_build_object('flat', p_flat, 'relationship', p_relationship));
  return v;
end $$;
create function public.biz_decide_join_request(p_request uuid, p_approve boolean, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.biz_join_requests; v_mem uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into r from public.biz_join_requests where id = p_request for update;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_is_admin(r.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if r.status <> 'pending' then raise exception 'this request has already been decided' using errcode = '55000'; end if;
  if p_approve then
    insert into public.fnd_user_profiles (user_id) values (r.user_id) on conflict do nothing;
    select id into v_mem from public.fnd_memberships where user_id = r.user_id and apartment_id = r.apartment_id and status = 'active' and valid_during @> current_date;
    if v_mem is null then insert into public.fnd_memberships (user_id, apartment_id, created_by) values (r.user_id, r.apartment_id, auth.uid()) returning id into v_mem; end if;
    if r.flat_id is not null then
      insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship) values (r.apartment_id, r.flat_id, v_mem, r.relationship) on conflict do nothing;
    end if;
  end if;
  update public.biz_join_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = p_note, membership_id = v_mem where id = r.id;
  perform public.fnd_audit(r.apartment_id, case when p_approve then 'join_approved' else 'join_rejected' end, 'join_request', r.id::text, jsonb_build_object('membership', v_mem));
  return jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end, 'membership_id', v_mem);
end $$;
create function public.biz_withdraw_join_request(p_request uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.biz_join_requests set status = 'withdrawn', decided_at = now(), decided_by = auth.uid() where id = p_request and user_id = auth.uid() and status = 'pending';
  if not found then raise exception 'no pending request of yours with that id' using errcode = 'PT404'; end if;
end $$;

-- Relationships: several residents per flat and co-owners are legitimate; the only uniqueness is the exclusion constraint (the same person cannot hold the same relationship twice at once).
create function public.biz_add_flat_relationship(p_apartment uuid, p_flat uuid, p_membership uuid, p_relationship text, p_primary_contact boolean default false, p_from date default current_date) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.fnd_memberships where id = p_membership and apartment_id = p_apartment and status = 'active') then raise exception 'that membership is not an active member of this apartment' using errcode = '22023'; end if;
  insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship, is_primary_contact, valid_during) values (p_apartment, p_flat, p_membership, p_relationship, p_primary_contact, daterange(p_from, null, '[)')) returning id into v;
  perform public.fnd_audit(p_apartment, 'relationship_added', 'flat_relationship', v::text, jsonb_build_object('flat', p_flat, 'relationship', p_relationship));
  return v;
end $$;
create function public.biz_end_flat_relationship(p_relationship uuid, p_end date default current_date) returns void language plpgsql security definer set search_path = '' as $$
declare r public.fnd_flat_relationships;
begin
  select * into r from public.fnd_flat_relationships where id = p_relationship for update;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(r.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not upper_inf(r.valid_during) then raise exception 'this relationship has already ended' using errcode = '55000'; end if;
  if p_end <= lower(r.valid_during) then raise exception 'the end date must be after the start date' using errcode = '22023'; end if;
  update public.fnd_flat_relationships set valid_during = daterange(lower(valid_during), p_end, '[)') where id = r.id;
  perform public.fnd_audit(r.apartment_id, 'relationship_ended', 'flat_relationship', r.id::text, jsonb_build_object('end', p_end));
end $$;

-- The single primary financially responsible party. The previous responsibility is CLOSED (history kept). The person must already hold a relationship to the flat.
-- Other authorised or jointly responsible residents keep their relationships; they are simply not the primary party.
create function public.biz_set_responsible(p_flat uuid, p_membership uuid, p_basis text, p_from date default current_date) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_apt uuid; cur public.fnd_flat_responsibility; v uuid;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(v_apt) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.fnd_flat_relationships where flat_id = p_flat and membership_id = p_membership and valid_during @> p_from) then
    raise exception 'the responsible party must hold a relationship to the flat on that date' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:resp:' || p_flat::text, 0));
  select * into cur from public.fnd_flat_responsibility where flat_id = p_flat and upper_inf(valid_during) for update;
  if cur.id is not null then
    if cur.membership_id = p_membership and cur.basis = p_basis then return cur.id; end if;
    if p_from <= lower(cur.valid_during) then raise exception 'the new responsibility must start after the current one started' using errcode = '22023'; end if;
    update public.fnd_flat_responsibility set valid_during = daterange(lower(valid_during), p_from, '[)') where id = cur.id;
  end if;
  insert into public.fnd_flat_responsibility (apartment_id, flat_id, membership_id, basis, valid_during) values (v_apt, p_flat, p_membership, p_basis, daterange(p_from, null, '[)')) returning id into v;
  perform public.fnd_audit(v_apt, 'responsibility_set', 'flat', p_flat::text, jsonb_build_object('membership', p_membership, 'basis', p_basis, 'from', p_from));
  return v;
end $$;

-- Owner or tenant transition in ONE step: the outgoing person's relationships to the flat end on the date, responsibility passes to the incoming person, who is given the new relationship.
-- Balances stay with the FLAT (the ledger is per flat), so an outgoing resident's dues are not silently transferred or forgiven; the outcome is visible in the flat ledger.
create function public.biz_transition_flat(p_flat uuid, p_outgoing uuid, p_incoming uuid, p_incoming_relationship text, p_basis text, p_on date default current_date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_apt uuid; v_ended int; v_rel uuid;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(v_apt) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_outgoing = p_incoming then raise exception 'outgoing and incoming must differ' using errcode = '22023'; end if;
  if not exists (select 1 from public.fnd_memberships where id = p_incoming and apartment_id = v_apt and status = 'active') then raise exception 'the incoming person is not an active member' using errcode = '22023'; end if;
  update public.fnd_flat_relationships set valid_during = daterange(lower(valid_during), p_on, '[)')
    where flat_id = p_flat and membership_id = p_outgoing and upper_inf(valid_during) and lower(valid_during) < p_on;
  get diagnostics v_ended = row_count;
  insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship, valid_during) values (v_apt, p_flat, p_incoming, p_incoming_relationship, daterange(p_on, null, '[)')) returning id into v_rel;
  perform public.biz_set_responsible(p_flat, p_incoming, p_basis, p_on);
  perform public.fnd_audit(v_apt, 'flat_transition', 'flat', p_flat::text, jsonb_build_object('outgoing', p_outgoing, 'incoming', p_incoming, 'on', p_on, 'relationships_ended', v_ended));
  return jsonb_build_object('relationships_ended', v_ended, 'incoming_relationship_id', v_rel);
end $$;

-- Independent management roles. The last administrator cannot be removed.
create function public.biz_grant_role(p_membership uuid, p_role text, p_from date default current_date) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships;
begin
  select * into m from public.fnd_memberships where id = p_membership;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.status <> 'active' then raise exception 'the membership is not active' using errcode = '22023'; end if;
  insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values (m.apartment_id, m.id, p_role, daterange(p_from, null, '[)'));
  perform public.fnd_audit(m.apartment_id, 'role_granted', 'membership', m.id::text, jsonb_build_object('role', p_role));
end $$;
create function public.biz_remove_role(p_membership uuid, p_role text, p_end date default current_date) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships;
begin
  select * into m from public.fnd_memberships where id = p_membership;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_role = 'admin' and (select count(*) from public.fnd_management_roles r join public.fnd_memberships mm on mm.id = r.membership_id where r.apartment_id = m.apartment_id and r.role = 'admin' and r.valid_during @> current_date and mm.status = 'active') <= 1 then
    raise exception 'the last administrator cannot be removed' using errcode = '55000'; end if;
  update public.fnd_management_roles set valid_during = daterange(lower(valid_during), greatest(p_end, lower(valid_during) + 1), '[)') where membership_id = m.id and role = p_role and upper_inf(valid_during);
  if not found then raise exception 'that role is not currently held' using errcode = '55000'; end if;
  perform public.fnd_audit(m.apartment_id, 'role_removed', 'membership', m.id::text, jsonb_build_object('role', p_role));
end $$;

-- ── views: secure views filtered by the caller's own identity (owner-privileged, so a person sees THEIR OWN contexts, not the underlying tables) ──
create view public.biz_v_my_contexts with (security_barrier = true) as
  select m.apartment_id, a.name as apartment_name, m.id as membership_id,
         coalesce((select array_agg(distinct r.role order by r.role) from public.fnd_management_roles r where r.membership_id = m.id and r.apartment_id = m.apartment_id and r.valid_during @> current_date), '{}') as management_roles,
         coalesce((select jsonb_agg(jsonb_build_object('flat_id', f.id, 'flat_no', f.flat_no, 'relationship', fr.relationship,
                                                        'financially_responsible', exists (select 1 from public.fnd_flat_responsibility x where x.flat_id = f.id and x.membership_id = m.id and x.valid_during @> current_date)) order by f.flat_no)
                    from public.fnd_flat_relationships fr join public.living_flats f on f.id = fr.flat_id and f.apartment_id = fr.apartment_id
                   where fr.membership_id = m.id and fr.apartment_id = m.apartment_id and fr.valid_during @> current_date), '[]'::jsonb) as flats
    from public.fnd_memberships m join public.living_apartments a on a.id = m.apartment_id
   where m.user_id = auth.uid() and m.status = 'active' and m.valid_during @> current_date;
create view public.biz_v_flat_responsibility_history with (security_barrier = true) as
  select r.apartment_id, r.flat_id, f.flat_no, r.membership_id, r.basis, lower(r.valid_during) as from_date, upper(r.valid_during) as to_date, upper_inf(r.valid_during) as is_current
    from public.fnd_flat_responsibility r join public.living_flats f on f.id = r.flat_id and f.apartment_id = r.apartment_id
   where public.fnd_is_manager(r.apartment_id) or r.flat_id in (select public.fnd_my_flat_ids(r.apartment_id));

-- ── row-level security and privileges ──
alter table public.biz_flat_attributes enable row level security;
alter table public.biz_join_requests enable row level security;
revoke all on table public.biz_flat_attributes, public.biz_join_requests from public, anon, authenticated;
grant select on table public.biz_flat_attributes, public.biz_join_requests to authenticated;
create policy biz_flat_attributes_read on public.biz_flat_attributes for select to authenticated using (public.fnd_is_member(apartment_id));
create policy biz_join_requests_read on public.biz_join_requests for select to authenticated using (user_id = auth.uid() or public.fnd_is_admin(apartment_id));
revoke all on public.biz_v_my_contexts, public.biz_v_flat_responsibility_history from public, anon, authenticated;
grant select on public.biz_v_my_contexts, public.biz_v_flat_responsibility_history to authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_%' loop
    execute format('revoke all on function %s from public, anon', f.sig); execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  for f in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'biz\_%' loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || f.relname)::regclass) then raise exception 'RLS is not enabled on %', f.relname; end if;
    if has_table_privilege('authenticated', ('public.' || f.relname)::regclass, 'INSERT, UPDATE, DELETE, TRUNCATE') or has_table_privilege('anon', ('public.' || f.relname)::regclass, 'SELECT, INSERT, UPDATE, DELETE') then raise exception 'unexpected privileges on %', f.relname; end if;
  end loop;
end $$;
