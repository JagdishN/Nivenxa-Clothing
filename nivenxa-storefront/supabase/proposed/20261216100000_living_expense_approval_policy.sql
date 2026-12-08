-- NIVENXA LIVING: CONFIGURABLE EXPENSE APPROVAL POLICY (v1). PROPOSED, NOT APPLIED to any database. A separate release (package 6a). Depends on 20261210 to 20261214 (and 20261215, the water extensions, if that has been applied: the two are independent); apply after them.
-- WHAT IT ADDS
--   An apartment chooses how expenses are approved: 'single' (one authorised approver, the submitter may approve their own expense: for small apartments), 'maker_checker' (the approver must be a
--   different person from the submitter, always), or 'threshold' (up to a configured amount one approval and the submitter may approve; ABOVE the amount two approvals from two different people,
--   neither of whom is the submitter). An apartment with no policy keeps EXACTLY today's behaviour ('legacy': the submitter cannot approve their own expense unless they are the only person who can post).
--   Strictness is never silently weakened: the policy that applies to an expense is recorded when it is SUBMITTED and does not change if the apartment later chooses a weaker policy; expenses submitted before
--   this migration keep the legacy rule. A strict policy (maker_checker or threshold) cannot be chosen while fewer than two people can approve, so an apartment cannot lock itself out.
--   Every decision is recorded: who, when, under which policy and threshold, how many approvals were required, and the reason for a rejection.
-- OBJECTS REPLACED (create or replace, same signatures and return types; bodies are the earlier bodies plus the stated change): biz_submit_expense (also records the applied policy), biz_approve_expense (policy-aware,
--   records the decision), biz_reject_expense (records the decision). Nothing else from earlier packages changes. New: 3 tables, 1 function to set the policy, 1 internal helper, 2 views.
do $$
begin
  if to_regclass('public.biz_expenses') is null then raise exception 'the business module migration must be applied first'; end if;
  if to_regclass('public.biz_approval_policies') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Policy history (append-only: a changed policy is a new row, never an edit) ═══
create table public.biz_approval_policies (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  mode text not null check (mode in ('single', 'maker_checker', 'threshold')),
  threshold numeric(20, 3) check (threshold is null or threshold > 0),
  reason text not null check (length(trim(reason)) between 3 and 500),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  check ((mode = 'threshold') = (threshold is not null)),
  unique (id, apartment_id)
);
create index biz_approval_policies_latest on public.biz_approval_policies (apartment_id, set_at desc);

-- the policy that applies to one expense, fixed when it is submitted
create table public.biz_expense_policy_applied (
  expense_id uuid primary key,
  apartment_id uuid not null,
  policy_id uuid,
  mode text not null check (mode in ('legacy', 'single', 'maker_checker', 'threshold')),
  threshold numeric(20, 3),
  required_approvals int not null check (required_approvals in (1, 2)),
  applied_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  foreign key (policy_id, apartment_id) references public.biz_approval_policies (id, apartment_id) on delete restrict
);

-- every approval and rejection decision
create table public.biz_expense_approvals (
  id bigint generated always as identity primary key,
  apartment_id uuid not null,
  expense_id uuid not null,
  approver uuid not null,
  decision text not null check (decision in ('approve', 'reject')),
  policy_mode text not null,
  threshold numeric(20, 3),
  required_approvals int not null,
  approval_no int,
  note text,
  decided_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  unique (expense_id, approver, decision)
);
create index biz_expense_approvals_expense on public.biz_expense_approvals (expense_id);
create trigger biz_approval_policies_immutable before update or delete on public.biz_approval_policies for each row execute function public.biz_i_forbid_change();
create trigger biz_approval_policies_no_truncate before truncate on public.biz_approval_policies for each statement execute function public.biz_i_forbid_change();
create trigger biz_expense_approvals_immutable before update or delete on public.biz_expense_approvals for each row execute function public.biz_i_forbid_change();
create trigger biz_expense_approvals_no_truncate before truncate on public.biz_expense_approvals for each statement execute function public.biz_i_forbid_change();
create trigger biz_expense_policy_applied_immutable before update or delete on public.biz_expense_policy_applied for each row execute function public.biz_i_forbid_change();
create trigger biz_expense_policy_applied_no_truncate before truncate on public.biz_expense_policy_applied for each statement execute function public.biz_i_forbid_change();

-- ═══ 2. Helpers ═══
create function public.biz_i_posters(p_apartment uuid) returns int language sql stable security definer set search_path = '' as $$
  select count(distinct m.user_id)::int from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id
   where r.apartment_id = p_apartment and r.role in ('admin', 'treasurer') and r.valid_during @> current_date and m.status = 'active'
$$;
-- the policy that would apply to an expense of this amount today: { policy_id, mode, threshold, required }
create function public.biz_i_policy_for(p_apartment uuid, p_amount numeric) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.biz_approval_policies;
begin
  select * into p from public.biz_approval_policies where apartment_id = p_apartment order by set_at desc, id desc limit 1;
  if p.id is null then return jsonb_build_object('policy_id', null, 'mode', 'legacy', 'threshold', null, 'required', 1); end if;
  return jsonb_build_object('policy_id', p.id, 'mode', p.mode, 'threshold', p.threshold, 'required', case when p.mode = 'threshold' and p_amount > p.threshold then 2 else 1 end);
end $$;

-- ═══ 3. Setting the policy (apartment administrators only) ═══
create function public.biz_set_approval_policy(p_apartment uuid, p_mode text, p_threshold numeric, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_digits int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_mode not in ('single', 'maker_checker', 'threshold') then raise exception 'the mode must be single, maker_checker or threshold' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if (p_mode = 'threshold') <> (p_threshold is not null) or (p_threshold is not null and p_threshold <= 0) then raise exception 'a threshold amount (greater than zero) is required for the threshold policy and for no other' using errcode = '22023'; end if;
  if p_threshold is not null then v_digits := public.biz_i_digits(p_apartment, current_date); if p_threshold <> round(p_threshold, v_digits) then raise exception 'the threshold has more decimals than the currency allows' using errcode = '22023'; end if; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if p_mode in ('maker_checker', 'threshold') and public.biz_i_posters(p_apartment) < 2 then raise exception 'at least two people who can approve are needed before independent approval can be required' using errcode = '55000'; end if;
  insert into public.biz_approval_policies (apartment_id, mode, threshold, reason, set_by) values (p_apartment, p_mode, p_threshold, trim(p_reason), auth.uid()) returning id into v_id;
  perform public.fnd_audit(p_apartment, 'approval_policy_set', 'approval_policy', v_id::text, jsonb_build_object('mode', p_mode, 'threshold', p_threshold, 'reason', trim(p_reason)));
  return v_id;
end $$;

-- ═══ 4. Submit (records the policy that applies) ═══
create or replace function public.biz_submit_expense(p_expense uuid) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; pol jsonb;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (e.created_by = auth.uid() or public.fnd_can_post(e.apartment_id)) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'draft' then raise exception 'only a draft can be submitted' using errcode = '55000'; end if;
  update public.biz_expenses set status = 'submitted', submitted_by = auth.uid(), submitted_at = now() where id = e.id;
  pol := public.biz_i_policy_for(e.apartment_id, e.amount);
  insert into public.biz_expense_policy_applied (expense_id, apartment_id, policy_id, mode, threshold, required_approvals)
  values (e.id, e.apartment_id, (pol->>'policy_id')::uuid, pol->>'mode', (pol->>'threshold')::numeric, (pol->>'required')::int);
  perform public.fnd_audit(e.apartment_id, 'expense_submitted', 'expense', e.id::text, jsonb_build_object('policy', pol->>'mode', 'required_approvals', (pol->>'required')::int));
end $$;

-- ═══ 5. Approve (policy-aware) ═══
create or replace function public.biz_approve_expense(p_expense uuid) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; ap public.biz_expense_policy_applied; v_mode text; v_req int; v_count int;
begin
  select * into e from public.biz_expenses where id = p_expense for update;     -- one approval at a time per expense: concurrent approvals queue here
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'submitted' then raise exception 'only a submitted expense can be approved' using errcode = '55000'; end if;
  if e.recovery_decision = 'undecided' then raise exception 'an explicit recovery treatment (none or recover) is required before approval' using errcode = '55000'; end if;
  select * into ap from public.biz_expense_policy_applied where expense_id = e.id;
  v_mode := coalesce(ap.mode, 'legacy'); v_req := coalesce(ap.required_approvals, 1);
  if exists (select 1 from public.biz_expense_approvals where expense_id = e.id and approver = auth.uid() and decision = 'approve') then raise exception 'you have already approved this expense' using errcode = '23505'; end if;
  -- who may approve: the submitter only where the policy allows it
  if e.submitted_by = auth.uid() then
    if v_mode = 'maker_checker' or (v_mode = 'threshold' and v_req = 2) then raise exception 'an expense cannot be approved by the person who submitted it under this approval policy' using errcode = '42501'; end if;
    if v_mode = 'legacy' and public.biz_i_posters(e.apartment_id) > 1 then raise exception 'an expense cannot be approved by the person who submitted it' using errcode = '42501'; end if;
  end if;
  select count(*)::int into v_count from public.biz_expense_approvals where expense_id = e.id and decision = 'approve';
  insert into public.biz_expense_approvals (apartment_id, expense_id, approver, decision, policy_mode, threshold, required_approvals, approval_no) values (e.apartment_id, e.id, auth.uid(), 'approve', v_mode, ap.threshold, v_req, v_count + 1);
  if v_count + 1 >= v_req then
    update public.biz_expenses set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = e.id;
    perform public.fnd_audit(e.apartment_id, 'expense_approved', 'expense', e.id::text, jsonb_build_object('policy', v_mode, 'threshold', ap.threshold, 'required_approvals', v_req, 'approvals', v_count + 1));
  else
    perform public.fnd_audit(e.apartment_id, 'expense_approval_recorded', 'expense', e.id::text, jsonb_build_object('policy', v_mode, 'required_approvals', v_req, 'approvals', v_count + 1));
  end if;
end $$;

-- ═══ 6. Reject (records the decision) ═══
create or replace function public.biz_reject_expense(p_expense uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; ap public.biz_expense_policy_applied;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status not in ('submitted', 'approved') then raise exception 'only a submitted or approved expense can be rejected (a recognised one is voided)' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into ap from public.biz_expense_policy_applied where expense_id = e.id;
  update public.biz_expenses set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(), rejected_reason = p_reason where id = e.id;
  insert into public.biz_expense_approvals (apartment_id, expense_id, approver, decision, policy_mode, threshold, required_approvals, note) values (e.apartment_id, e.id, auth.uid(), 'reject', coalesce(ap.mode, 'legacy'), ap.threshold, coalesce(ap.required_approvals, 1), p_reason)
  on conflict (expense_id, approver, decision) do nothing;
  perform public.fnd_audit(e.apartment_id, 'expense_rejected', 'expense', e.id::text, jsonb_build_object('reason', p_reason));
end $$;

-- ═══ 7. Views (managers only) ═══
create view public.biz_v_approval_policy with (security_barrier = true) as
  select p.id as policy_id, p.apartment_id, p.mode, p.threshold, p.reason, p.set_by, p.set_at,
         (p.id = (select x.id from public.biz_approval_policies x where x.apartment_id = p.apartment_id order by x.set_at desc, x.id desc limit 1)) as is_current
    from public.biz_approval_policies p where public.fnd_is_manager(p.apartment_id);
create view public.biz_v_expense_approvals with (security_barrier = true) as
  select a.expense_id, a.apartment_id, e.submitted_by, a.approver, a.decision, a.policy_mode, a.threshold, a.required_approvals, a.approval_no, a.note, a.decided_at
    from public.biz_expense_approvals a join public.biz_expenses e on e.id = a.expense_id where public.fnd_is_manager(a.apartment_id);

-- ═══ 8. Row-level security and privileges ═══
do $$
declare t text; v text; f record;
begin
  foreach t in array array['biz_approval_policies', 'biz_expense_policy_applied', 'biz_expense_approvals'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_approval_policy', 'biz_v_expense_approvals'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_set_approval_policy', 'biz_i_posters', 'biz_i_policy_for', 'biz_submit_expense', 'biz_approve_expense', 'biz_reject_expense') loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname like 'biz\_i\_%' then execute format('revoke all on function %s from authenticated', f.sig); else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if has_function_privilege('anon', 'public.biz_set_approval_policy(uuid,text,numeric,text)', 'EXECUTE') then raise exception 'anon must not set approval policy'; end if;
  if has_function_privilege('authenticated', 'public.biz_i_policy_for(uuid,numeric)', 'EXECUTE') then raise exception 'internal helpers must not be callable by clients'; end if;
end $$;
