-- NIVENXA LIVING: AUTOMATIC ADVANCE AND REIMBURSEMENT ADJUSTMENT AT PUBLICATION (package 7e, v1). PROPOSED, NOT APPLIED to any database. Applied AFTER 7d. It edits no earlier file.
-- Owner requirement of 14 Dec 2026 (FIN-ADJ-01 to FIN-ADJ-12). WHAT EXISTED: applying an advance (biz_apply_advance) and setting a reimbursement against bills
-- (biz_apply_reimbursement_to_bill) were manual steps only. Nothing was applied automatically. This package adds the automatic step and reuses those postings.
--   1. POLICY per apartment, effective from a month with no published bill: on or off (OFF by default: no apartment changes behaviour until it chooses), and the order
--      when both are available (recommended: reimbursement first, then advance). It is a structural setting: a second approver decides it unless the apartment's rule
--      lets one person approve everything. Flats can be excluded with a reason (for example the owner asked for a refund instead).
--   2. WHAT IS USED: (a) a reimbursement owed to the flat for a recognised resident-paid expense, only when that reimbursement is set to "adjust against bills"
--      (the default is "pay directly", which is never offset); oldest expense first. (b) the flat's advance that is free: minus moves waiting to leave it, minus
--      advance moved in from another flat that has not been released for bills (7c moves stay out of automatic use unless a manager releases them).
--   3. WHEN: inside the publication transaction (biz_publish_period, so also biz_publish_month). Preparing, calculating and previewing a bill never touches a balance.
--      If publication fails nothing is kept. Publication is already idempotent and serialised per apartment; every adjustment also has its own key
--      'auto:<period>:<flat>:...' so a repeated or concurrent call can never deduct twice.
--   4. HOW MUCH: the least of what is available and what the flat owes at that moment (this bill and anything older). 10,000 against 2,000 uses 2,000 and keeps 8,000;
--      1,500 against 2,000 uses 1,500 and leaves 500 to pay. The next publication continues automatically.
--   5. POSTING: the existing ledger entries (advance: Dr resident advance, Cr maintenance receivable; reimbursement: Dr reimbursement payable, Cr maintenance receivable).
--      Never cash, never income, never a second expense. Allocation to bills follows the existing rule (oldest unpaid bill first).
--   6. RECORD: one row per adjustment with source, linked expense or none, linked bill, opening, amount, closing, policy and priority, origin, publisher, time, and the
--      resulting payment and ledger transaction. Undoing one uses the existing reversal of that payment or reimbursement (approval rule applies, package 7d).
do $$
begin
  if to_regclass('public.biz_financial_requests') is null then raise exception 'package 7d must be applied first'; end if;
  if to_regclass('public.biz_bill_adjustments') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare f text := pg_get_functiondef(p_fn);
begin
  if (length(f) - length(replace(f, p_old, ''))) <> length(p_old) then raise exception '% is not the expected version (%)', p_fn, left(p_old, 60); end if;
  execute replace(f, p_old, p_new);
end $$;

-- ═══ 1. Settings ═══
create table public.biz_adjustment_policies (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  enabled boolean not null,
  priority text not null check (priority in ('reimbursement_first', 'advance_first')),
  reason text not null check (length(trim(reason)) between 5 and 300),
  status text not null default 'waiting' check (status in ('waiting', 'active', 'rejected', 'withdrawn', 'stale')),
  proposed_by uuid not null, proposed_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text, self_approved boolean not null default false,
  check ((status = 'waiting') = (decided_at is null)),
  check (status <> 'active' or self_approved or decided_by <> proposed_by),
  check (status <> 'rejected' or decided_by <> proposed_by)
);
create unique index biz_adjustment_policies_one_active on public.biz_adjustment_policies (apartment_id, effective_from) where status = 'active';
create unique index biz_adjustment_policies_one_waiting on public.biz_adjustment_policies (apartment_id) where status = 'waiting';
create trigger biz_adjustment_policies_no_delete before delete on public.biz_adjustment_policies for each row execute function public.biz_i_forbid_change();

create table public.biz_adjustment_exclusions (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null, flat_id uuid not null,
  reason text not null check (length(trim(reason)) between 5 and 300),
  excluded_by uuid not null, excluded_at timestamptz not null default now(),
  ended_by uuid, ended_at timestamptz, end_reason text,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create unique index biz_adjustment_exclusions_open on public.biz_adjustment_exclusions (flat_id) where ended_at is null;
create trigger biz_adjustment_exclusions_no_delete before delete on public.biz_adjustment_exclusions for each row execute function public.biz_i_forbid_change();

create table public.biz_reimbursement_modes (
  id bigint generated always as identity primary key,
  apartment_id uuid not null, expense_id uuid not null references public.biz_expenses (id) on delete restrict,
  mode text not null check (mode in ('direct_payment', 'bill_adjustment')),
  reason text not null check (length(trim(reason)) between 5 and 300),
  set_by uuid not null, set_at timestamptz not null default now()
);
create index biz_reimbursement_modes_expense on public.biz_reimbursement_modes (expense_id, id desc);
create trigger biz_reimbursement_modes_no_change before update or delete on public.biz_reimbursement_modes for each row execute function public.biz_i_forbid_change();

-- 7c moves stay out of automatic use unless released
alter table public.biz_advance_transfers add column bill_use text not null default 'restricted' check (bill_use in ('restricted', 'released')),
  add column released_by uuid, add column released_at timestamptz, add column release_reason text;

-- ═══ 2. The record ═══
create table public.biz_bill_adjustments (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  flat_id uuid not null,
  period_id uuid not null references public.biz_maint_periods (id) on delete restrict,
  billing_month date not null,
  bill_id uuid not null references public.biz_maint_bills (id) on delete restrict,
  source text not null check (source in ('advance', 'reimbursement')),
  expense_id uuid references public.biz_expenses (id) on delete restrict,
  opening_balance numeric(20, 3) not null check (opening_balance > 0),
  amount numeric(20, 3) not null check (amount > 0),
  closing_balance numeric(20, 3) not null check (closing_balance >= 0),
  policy_id uuid not null references public.biz_adjustment_policies (id) on delete restrict,
  priority text not null, method text not null default 'oldest_bill_first',
  origin text not null default 'automatic' check (origin in ('automatic')),
  published_by uuid not null, created_at timestamptz not null default now(),
  payment_id uuid not null references public.biz_resident_payments (id) on delete restrict,
  txn_id uuid not null,
  idem_key text not null unique,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  check (closing_balance = opening_balance - amount),
  check ((source = 'reimbursement') = (expense_id is not null))
);
create index biz_bill_adjustments_flat on public.biz_bill_adjustments (apartment_id, flat_id, created_at);
create trigger biz_bill_adjustments_immutable before update or delete on public.biz_bill_adjustments for each row execute function public.biz_i_forbid_change();
alter table public.biz_adjustment_policies enable row level security; alter table public.biz_adjustment_exclusions enable row level security;
alter table public.biz_reimbursement_modes enable row level security; alter table public.biz_bill_adjustments enable row level security;

-- ═══ 3. Helpers ═══
create function public.biz_i_adjustment_policy(p_apartment uuid, p_month date) returns public.biz_adjustment_policies language sql stable security definer set search_path = '' as $$
  select * from public.biz_adjustment_policies where apartment_id = p_apartment and status = 'active' and effective_from <= p_month order by effective_from desc, decided_at desc limit 1
$$;
create function public.biz_i_reimb_mode(p_expense uuid) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select mode from public.biz_reimbursement_modes where expense_id = p_expense order by id desc limit 1), 'direct_payment')
$$;
-- advance the automatic step may use: free advance, minus moves in from other flats not released for bills
create function public.biz_i_adv_for_bills(p_apartment uuid, p_flat uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select greatest(0, public.biz_i_adv_available(p_apartment, p_flat, null)
         - coalesce((select sum(t.amount) from public.biz_advance_transfers t where t.apartment_id = p_apartment and t.to_flat_id = p_flat and t.status in ('posted', 'reversal_waiting') and t.bill_use = 'restricted'), 0))
$$;
create function public.biz_i_reimb_open(p_apartment uuid, p_flat uuid) returns table (expense_id uuid, open numeric) language sql stable security definer set search_path = '' as $$
  select e.id, e.amount - public.biz_i_expense_paid(e.id) from public.biz_expenses e
   where e.apartment_id = p_apartment and e.paid_by_flat_id = p_flat and e.status = 'recognised' and e.funding = 'resident' and public.biz_i_reimb_mode(e.id) = 'bill_adjustment'
     and e.amount - public.biz_i_expense_paid(e.id) > 0
   order by e.expense_date, e.id
$$;

-- the automatic step, run inside publication
create function public.biz_i_auto_adjust(p_period uuid) returns int language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; pol public.biz_adjustment_policies; f record; x record; src text; v_due numeric; v_open numeric; v_amt numeric; r jsonb; k text; n int := 0;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  pol := public.biz_i_adjustment_policy(per.apartment_id, per.month);
  if pol.id is null or not pol.enabled then return 0; end if;
  for f in select b.flat_id, b.id as bill_id from public.biz_maint_bills b where b.period_id = per.id and b.status = 'published' and b.flat_id is not null
              and not exists (select 1 from public.biz_adjustment_exclusions z where z.flat_id = b.flat_id and z.ended_at is null) order by b.flat_id loop
    foreach src in array case pol.priority when 'reimbursement_first' then array['reimbursement', 'advance'] else array['advance', 'reimbursement'] end loop
      if src = 'reimbursement' then
        for x in select * from public.biz_i_reimb_open(per.apartment_id, f.flat_id) loop
          v_due := greatest(public.biz_i_balance(per.apartment_id, f.flat_id, 'MAINT_RECEIVABLE'), 0);
          exit when v_due <= 0;
          v_amt := least(x.open, v_due); k := 'auto:' || per.id || ':' || f.flat_id || ':r:' || x.expense_id;
          r := public.biz_i_apply_reimbursement_to_bill_exec(x.expense_id, k, per.month, v_amt);
          insert into public.biz_bill_adjustments (apartment_id, flat_id, period_id, billing_month, bill_id, source, expense_id, opening_balance, amount, closing_balance, policy_id, priority, published_by, payment_id, txn_id, idem_key)
          values (per.apartment_id, f.flat_id, per.id, per.month, f.bill_id, 'reimbursement', x.expense_id, x.open, v_amt, x.open - v_amt, pol.id, pol.priority, auth.uid(),
                  (select resident_payment_id from public.biz_expense_payments where id = (r->>'payment_id')::uuid), (r->>'txn_id')::uuid, k);
          n := n + 1;
        end loop;
      else
        v_due := greatest(public.biz_i_balance(per.apartment_id, f.flat_id, 'MAINT_RECEIVABLE'), 0);
        v_open := public.biz_i_adv_for_bills(per.apartment_id, f.flat_id);
        if v_due > 0 and v_open > 0 then
          v_amt := least(v_open, v_due); k := 'auto:' || per.id || ':' || f.flat_id || ':a';
          r := public.biz_apply_advance(per.apartment_id, k, per.month, f.flat_id, v_amt);
          insert into public.biz_bill_adjustments (apartment_id, flat_id, period_id, billing_month, bill_id, source, opening_balance, amount, closing_balance, policy_id, priority, published_by, payment_id, txn_id, idem_key)
          values (per.apartment_id, f.flat_id, per.id, per.month, f.bill_id, 'advance', v_open, v_amt, v_open - v_amt, pol.id, pol.priority, auth.uid(), (r->>'payment_id')::uuid, (r->>'txn_id')::uuid, k);
          n := n + 1;
        end if;
      end if;
    end loop;
  end loop;
  if n > 0 then perform public.fnd_audit(per.apartment_id, 'bill_adjustments_applied', 'maintenance_period', per.id::text, jsonb_build_object('count', n, 'policy', pol.id, 'priority', pol.priority)); end if;
  return n;
end $$;

select pg_temp.swap('public.biz_publish_period(uuid,text)'::regprocedure,
  'update public.biz_maint_bills set status = ''published'' where period_id = per.id;',
  'update public.biz_maint_bills set status = ''published'' where period_id = per.id;
  perform public.biz_i_auto_adjust(per.id);   -- 7e: advances and reimbursements set against bills, in this same transaction');

-- ═══ 4. What people do ═══
create function public.biz_propose_adjustment_policy(p_apartment uuid, p_from date, p_enabled boolean, p_priority text, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid; v_from date := date_trunc('month', p_from)::date; v_self boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_from is null or p_enabled is null then raise exception 'say from which month, and whether it is on' using errcode = '22023'; end if;
  if p_priority is null or p_priority not in ('reimbursement_first', 'advance_first') then raise exception 'choose which is used first: reimbursement_first or advance_first' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 300 then raise exception 'give a reason (5 to 300 characters)' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if public.biz_i_published_from(p_apartment, v_from) > 0 then raise exception 'bills from % are already published; choose a later month', to_char(v_from, 'Mon YYYY') using errcode = '55000'; end if;
  if exists (select 1 from public.biz_adjustment_policies where apartment_id = p_apartment and status = 'waiting') then raise exception 'a change is already waiting for approval' using errcode = '55000'; end if;
  v_self := public.biz_i_money_self_ok(p_apartment, 999999999999);   -- a structural setting: one person only where one person may approve everything
  insert into public.biz_adjustment_policies (apartment_id, effective_from, enabled, priority, reason, status, proposed_by, decided_by, decided_at, self_approved)
  values (p_apartment, v_from, p_enabled, p_priority, trim(p_reason), case when v_self then 'active' else 'waiting' end, auth.uid(), case when v_self then auth.uid() end, case when v_self then now() end, v_self) returning id into v;
  if v_self then update public.biz_adjustment_policies set status = 'stale', decision_note = 'replaced' where apartment_id = p_apartment and effective_from = v_from and status = 'active' and id <> v; end if;
  perform public.fnd_audit(p_apartment, 'adjustment_policy_proposed', 'adjustment_policy', v::text, jsonb_build_object('from', v_from, 'enabled', p_enabled, 'priority', p_priority, 'active_now', v_self));
  return jsonb_build_object('policy_id', v, 'status', case when v_self then 'active' else 'waiting' end);
end $$;
create function public.biz_decide_adjustment_policy(p_policy uuid, p_approve boolean, p_note text) returns text language plpgsql security definer set search_path = '' as $$
declare q public.biz_adjustment_policies;
begin
  select * into q from public.biz_adjustment_policies where id = p_policy;
  if q.id is null or not public.fnd_is_manager(q.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_adjustment_policies where id = p_policy for update;
  if q.status <> 'waiting' then raise exception 'this is already %', q.status using errcode = '55000'; end if;
  if q.proposed_by = auth.uid() then
    if p_approve then raise exception 'a different person must approve this' using errcode = '42501'; end if;
    update public.biz_adjustment_policies set status = 'withdrawn', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '') where id = q.id; return 'withdrawn';
  end if;
  if not public.fnd_can_post(q.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not p_approve then
    if p_note is null or length(trim(p_note)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
    update public.biz_adjustment_policies set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id; return 'rejected';
  end if;
  if public.biz_i_published_from(q.apartment_id, q.effective_from) > 0 then   -- revalidated: still only future or unpublished months
    update public.biz_adjustment_policies set status = 'stale', decided_by = auth.uid(), decided_at = now(), decision_note = 'bills of that month were published while it waited' where id = q.id; return 'stale';
  end if;
  update public.biz_adjustment_policies set status = 'stale', decision_note = 'replaced' where apartment_id = q.apartment_id and effective_from = q.effective_from and status = 'active';
  update public.biz_adjustment_policies set status = 'active', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '') where id = q.id;
  perform public.fnd_audit(q.apartment_id, 'adjustment_policy_approved', 'adjustment_policy', q.id::text, '{}'::jsonb);
  return 'active';
end $$;
create function public.biz_set_reimbursement_mode(p_expense uuid, p_mode text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.funding <> 'resident' or e.paid_by_flat_id is null then raise exception 'only an expense a resident paid is reimbursed' using errcode = '55000'; end if;
  if p_mode is null or p_mode not in ('direct_payment', 'bill_adjustment') then raise exception 'choose direct_payment or bill_adjustment' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 300 then raise exception 'give a reason (for example: the resident asked for it)' using errcode = '22023'; end if;
  insert into public.biz_reimbursement_modes (apartment_id, expense_id, mode, reason, set_by) values (e.apartment_id, e.id, p_mode, trim(p_reason), auth.uid());
  perform public.fnd_audit(e.apartment_id, 'reimbursement_mode_set', 'expense', e.id::text, jsonb_build_object('mode', p_mode));
end $$;
create function public.biz_set_adjustment_exclusion(p_flat uuid, p_excluded boolean, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare v_apt uuid;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(v_apt) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 300 then raise exception 'give a reason (5 to 300 characters)' using errcode = '22023'; end if;
  if p_excluded then
    if exists (select 1 from public.biz_adjustment_exclusions where flat_id = p_flat and ended_at is null) then raise exception 'this flat is already excluded' using errcode = '55000'; end if;
    insert into public.biz_adjustment_exclusions (apartment_id, flat_id, reason, excluded_by) values (v_apt, p_flat, trim(p_reason), auth.uid());
  else
    update public.biz_adjustment_exclusions set ended_by = auth.uid(), ended_at = now(), end_reason = trim(p_reason) where flat_id = p_flat and ended_at is null;
    if not found then raise exception 'this flat is not excluded' using errcode = '55000'; end if;
  end if;
  perform public.fnd_audit(v_apt, case when p_excluded then 'adjustment_flat_excluded' else 'adjustment_flat_included' end, 'flat', p_flat::text, jsonb_build_object('reason', trim(p_reason)));
end $$;
create function public.biz_release_transferred_advance(p_transfer uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare t public.biz_advance_transfers;
begin
  select * into t from public.biz_advance_transfers where id = p_transfer for update;
  if t.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(t.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if t.status <> 'posted' or t.bill_use <> 'restricted' then raise exception 'only a completed move that is still held back can be released' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 300 then raise exception 'give a reason (for example: the owner asked for it to pay bills)' using errcode = '22023'; end if;
  update public.biz_advance_transfers set bill_use = 'released', released_by = auth.uid(), released_at = now(), release_reason = trim(p_reason) where id = t.id;
  perform public.fnd_audit(t.apartment_id, 'advance_transfer_released_for_bills', 'advance_transfer', t.id::text, jsonb_build_object('reason', trim(p_reason)));
end $$;

-- preview: what would be used if bills were published now. READ-ONLY: it changes nothing.
create function public.biz_preview_bill_adjustments(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare pol public.biz_adjustment_policies; v_month date := date_trunc('month', p_month)::date; f record; v_due numeric; v_r numeric; v_a numeric; v_use_r numeric; v_use_a numeric; out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  pol := public.biz_i_adjustment_policy(p_apartment, v_month);
  if pol.id is null or not pol.enabled then return jsonb_build_object('enabled', false, 'flats', out); end if;
  for f in select b.flat_id, sum(b.total) as new_bills from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id
            where p.apartment_id = p_apartment and p.month = v_month and b.status <> 'published' and b.flat_id is not null group by b.flat_id order by b.flat_id loop
    continue when exists (select 1 from public.biz_adjustment_exclusions z where z.flat_id = f.flat_id and z.ended_at is null);
    v_due := greatest(public.biz_i_balance(p_apartment, f.flat_id, 'MAINT_RECEIVABLE'), 0) + f.new_bills;
    v_r := coalesce((select sum(open) from public.biz_i_reimb_open(p_apartment, f.flat_id)), 0); v_a := public.biz_i_adv_for_bills(p_apartment, f.flat_id);
    if pol.priority = 'reimbursement_first' then v_use_r := least(v_r, v_due); v_use_a := least(v_a, v_due - v_use_r);
    else v_use_a := least(v_a, v_due); v_use_r := least(v_r, v_due - v_use_a); end if;
    out := out || jsonb_build_object('flat_id', f.flat_id, 'flat_no', public.biz_i_flat_no(f.flat_id), 'owed_after_publication', v_due, 'reimbursement_available', v_r, 'advance_available', v_a,
                                     'reimbursement_used', v_use_r, 'advance_used', v_use_a, 'left_to_pay', v_due - v_use_r - v_use_a);
  end loop;
  return jsonb_build_object('enabled', true, 'priority', pol.priority, 'flats', out);
end $$;

-- ═══ 5. Views: managers see every adjustment; residents see their own flats ═══
create view public.biz_v_bill_adjustments with (security_barrier = true) as
  select a.id as adjustment_id, a.apartment_id, a.flat_id, (select fl.flat_no from public.living_flats fl where fl.id = a.flat_id) as flat_no, a.period_id, a.billing_month, a.bill_id, a.source, a.expense_id,
         case when a.expense_id is not null then (select left(e.description, 120) from public.biz_expenses e where e.id = a.expense_id) end as expense_description,
         a.opening_balance, a.amount, a.closing_balance, a.priority, a.method, a.origin, a.created_at, a.txn_id, a.payment_id,
         coalesce((select p.status from public.biz_resident_payments p where p.id = a.payment_id), 'posted') = 'reversed'
           or exists (select 1 from public.biz_expense_payments ep where ep.resident_payment_id = a.payment_id and ep.reversal_txn_id is not null) as reversed,
         case when public.fnd_is_manager(a.apartment_id) then coalesce((select display_name from public.fnd_user_profiles where user_id = a.published_by), '') end as published_by_name
    from public.biz_bill_adjustments a
   where public.fnd_is_manager(a.apartment_id) or a.flat_id in (select public.fnd_my_flat_ids(a.apartment_id));
create view public.biz_v_adjustment_settings with (security_barrier = true) as
  select p.id as policy_id, p.apartment_id, p.effective_from, p.enabled, p.priority, p.reason, p.status, p.proposed_at, coalesce(pr.display_name, '') as proposed_by_name, p.decided_at,
         coalesce(pd.display_name, '') as decided_by_name, p.decision_note, p.status = 'waiting' and p.proposed_by <> auth.uid() and public.fnd_can_post(p.apartment_id) as i_can_decide
    from public.biz_adjustment_policies p left join public.fnd_user_profiles pr on pr.user_id = p.proposed_by left join public.fnd_user_profiles pd on pd.user_id = p.decided_by
   where public.fnd_is_manager(p.apartment_id);

drop function pg_temp.swap(regprocedure, text, text);

-- ═══ 6. Privileges ═══
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
      'biz_i_adjustment_policy', 'biz_i_reimb_mode', 'biz_i_adv_for_bills', 'biz_i_reimb_open', 'biz_i_auto_adjust', 'biz_publish_period', 'biz_propose_adjustment_policy', 'biz_decide_adjustment_policy',
      'biz_set_reimbursement_mode', 'biz_set_adjustment_exclusion', 'biz_release_transferred_advance', 'biz_preview_bill_adjustments') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  revoke all on public.biz_adjustment_policies, public.biz_adjustment_exclusions, public.biz_reimbursement_modes, public.biz_bill_adjustments from public, anon, authenticated;
  revoke all on public.biz_v_bill_adjustments, public.biz_v_adjustment_settings from public, anon, authenticated;
  grant select on public.biz_v_bill_adjustments, public.biz_v_adjustment_settings to authenticated;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
