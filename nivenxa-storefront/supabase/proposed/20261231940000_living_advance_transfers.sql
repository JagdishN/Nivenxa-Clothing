-- NIVENXA LIVING: MOVING AN ADVANCE FROM ONE FLAT TO ANOTHER (package 7c, v1). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 7b. It edits no earlier file and changes no financial record.
-- Owner decision (Dec 2026): restore the old app's one-step "transfer advance" without giving up the ledger.
--   1. One step for the person using it, one balanced ledger transaction underneath: debit the source flat's advance, credit the destination
--      flat's advance (account RESIDENT_ADVANCE both sides). No income, no expense, no bank or cash: the apartment's total advances are unchanged.
--   2. Who: an administrator or treasurer, with the payer's authorisation recorded (how it was given and a reference), or the owner or co-owner
--      of the source flat asking in the app (their request is the authorisation). Both flats must be in the same apartment.
--   3. Approval: the apartment's approval rule for money (package 6w/6y) applies. Where one person may approve alone it is posted at once;
--      otherwise it waits for a second person. A resident's request always waits for an administrator or treasurer. What waits for a second
--      person can never be approved by the person who asked.
--   4. Never more than is there: the amount must not exceed the source flat's advance less transfers still waiting from it. The check runs
--      when it is asked for and again when it is posted, under the apartment's lock, so two transfers at once cannot over-use an advance.
--      The same key replays; the same key with different figures is refused.
--   5. The moved advance is NOT applied to the destination flat's dues. Applying it stays a separate, existing step (biz_apply_advance).
--   6. Reversal: an authorised reversal posts the exact opposite transaction, under the same approval rule, and only while the destination
--      flat still holds the amount.
--   7. Reports: the monthly report and the statement show advances received and used WITHOUT moves between flats, and show the moves on
--      their own; the strict reconciliation counts the moves per flat.
do $$
begin
  if to_regclass('public.biz_v_flat_money_summary') is null then raise exception 'package 7b must be applied first'; end if;
  if to_regclass('public.biz_advance_transfers') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Ledger kind ═══
do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.fnd_ledger_transactions'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%''deposit''%';
  if c is null then raise exception 'the ledger kinds constraint was not found'; end if;
  execute format('alter table public.fnd_ledger_transactions drop constraint %I', c);
end $$;
alter table public.fnd_ledger_transactions add constraint fnd_ledger_transactions_kind_check check (kind in ('opening', 'expense_recognition', 'expense_payment', 'capital_expenditure', 'prepaid_payment', 'prepaid_release', 'bill_publication', 'recovery_billing', 'resident_payment',
  'advance_application', 'reimbursement', 'transfer', 'adjustment', 'reversal', 'refund', 'other_income', 'deposit', 'advance_transfer'));

-- ═══ 2. Table ═══
create table public.biz_advance_transfers (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  from_flat_id uuid not null, to_flat_id uuid not null,
  amount numeric(14, 2) not null check (amount > 0),
  transfer_date date not null,
  reason text not null check (length(trim(reason)) between 5 and 300),
  consent text not null check (consent in ('in_app', 'written', 'email', 'in_person', 'other')),   -- how the payer of the source flat authorised it
  consent_reference text check (consent_reference is null or length(trim(consent_reference)) between 3 and 300),
  status text not null default 'waiting' check (status in ('waiting', 'posted', 'rejected', 'withdrawn', 'reversal_waiting', 'reversed')),
  policy_mode text not null,
  requested_by uuid not null, requested_at timestamptz not null default now(), requested_as text not null check (requested_as in ('manager', 'flat_owner')),
  decided_by uuid, decided_at timestamptz, decision_note text,
  txn_id uuid references public.fnd_ledger_transactions (id), posted_at timestamptz,
  reversal_by uuid, reversal_reason text, reversal_date date, reversal_txn_id uuid references public.fnd_ledger_transactions (id), reversed_at timestamptz,
  idem_key text not null check (length(idem_key) between 6 and 150),
  unique (apartment_id, idem_key),
  foreign key (from_flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (to_flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  check (from_flat_id <> to_flat_id),
  check ((consent = 'in_app') = (requested_as = 'flat_owner')),
  check (consent = 'in_app' or consent_reference is not null),
  check ((status in ('posted', 'reversal_waiting', 'reversed')) = (txn_id is not null)),
  check ((status = 'reversed') = (reversal_txn_id is not null)),
  check ((status in ('reversal_waiting', 'reversed')) = (reversal_by is not null))
);
create index biz_advance_transfers_from on public.biz_advance_transfers (apartment_id, from_flat_id);
create index biz_advance_transfers_to on public.biz_advance_transfers (apartment_id, to_flat_id);
create table public.biz_advance_transfer_decisions (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.biz_advance_transfers (id) on delete restrict,
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  action text not null check (action in ('record', 'reverse')),
  approved boolean not null, note text, decided_by uuid not null, decided_at timestamptz not null default now()
);
create trigger biz_advance_transfers_no_delete before delete on public.biz_advance_transfers for each row execute function public.biz_i_forbid_change();
create trigger biz_advance_transfer_decisions_immutable before update or delete on public.biz_advance_transfer_decisions for each row execute function public.biz_i_forbid_change();

-- ═══ 3. Helpers ═══
create function public.biz_i_flat_owner(p_apartment uuid, p_flat uuid, p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fnd_flat_relationships r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                  where r.apartment_id = p_apartment and r.flat_id = p_flat and m.user_id = p_user and r.relationship in ('owner', 'co_owner')
                    and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date)
$$;
-- the advance a flat can still move: its ledger balance less transfers from it still waiting, less reversals waiting that would take money back from it
create function public.biz_i_adv_available(p_apartment uuid, p_flat uuid, p_except uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select -public.biz_i_balance(p_apartment, p_flat, 'RESIDENT_ADVANCE')
         - coalesce((select sum(t.amount) from public.biz_advance_transfers t where t.apartment_id = p_apartment and t.from_flat_id = p_flat and t.status = 'waiting' and t.id is distinct from p_except), 0)
         - coalesce((select sum(t.amount) from public.biz_advance_transfers t where t.apartment_id = p_apartment and t.to_flat_id = p_flat and t.status = 'reversal_waiting' and t.id is distinct from p_except), 0)
$$;
create function public.biz_i_flat_no(p_flat uuid) returns text language sql stable security definer set search_path = '' as $$ select flat_no from public.living_flats where id = p_flat $$;
create function public.biz_i_adv_notify(t public.biz_advance_transfers, p_event text) returns void language plpgsql security definer set search_path = '' as $$
declare v_from text := public.biz_i_flat_no(t.from_flat_id); v_to text := public.biz_i_flat_no(t.to_flat_id); v_amt text := to_char(t.amount, 'FM999999999990.00');
begin
  insert into public.biz_notifications (apartment_id, flat_id, audience, kind, title, body, data, ref_type, ref_id, created_by) values
    (t.apartment_id, t.from_flat_id, 'flat', 'advance',
     case p_event when 'posted' then 'Advance moved to flat ' || v_to else 'Advance move to flat ' || v_to || ' undone' end,
     case p_event when 'posted' then v_amt || ' of this flat''s advance was moved to flat ' || v_to || '. Reason: ' || left(t.reason, 300) else v_amt || ' came back to this flat''s advance from flat ' || v_to || '.' end,
     jsonb_build_object('transfer_id', t.id, 'amount', t.amount), 'advance_transfer_' || p_event || '_out', t.id, auth.uid()),
    (t.apartment_id, t.to_flat_id, 'flat', 'advance',
     case p_event when 'posted' then 'Advance received from flat ' || v_from else 'Advance from flat ' || v_from || ' taken back' end,
     case p_event when 'posted' then v_amt || ' was added to this flat''s advance from flat ' || v_from || '. It is kept as advance; it is not used for any bill until that is done separately.' else v_amt || ' was moved back to flat ' || v_from || '.' end,
     jsonb_build_object('transfer_id', t.id, 'amount', t.amount), 'advance_transfer_' || p_event || '_in', t.id, auth.uid());
end $$;
create function public.biz_i_adv_post(p_transfer uuid) returns void language plpgsql security definer set search_path = '' as $$
declare t public.biz_advance_transfers; r jsonb; v_av numeric;
begin
  select * into t from public.biz_advance_transfers where id = p_transfer for update;
  v_av := public.biz_i_adv_available(t.apartment_id, t.from_flat_id, t.id);
  if t.amount > v_av then raise exception 'flat % has only % of advance free to move', public.biz_i_flat_no(t.from_flat_id), greatest(v_av, 0) using errcode = '23514'; end if;
  r := public.fnd_post_transaction(t.apartment_id, 'biz:advxfer:' || t.id::text, t.transfer_date, 'advance_transfer',
         'Advance moved from flat ' || public.biz_i_flat_no(t.from_flat_id) || ' to flat ' || public.biz_i_flat_no(t.to_flat_id), 'advance_transfer', t.id,
         jsonb_build_array(jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'debit', 'amount', t.amount, 'flat', t.from_flat_id, 'memo', left('Moved to flat ' || public.biz_i_flat_no(t.to_flat_id) || ': ' || t.reason, 200)),
                           jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'credit', 'amount', t.amount, 'flat', t.to_flat_id, 'memo', left('From flat ' || public.biz_i_flat_no(t.from_flat_id) || ': ' || t.reason, 200))));
  update public.biz_advance_transfers set status = 'posted', txn_id = (r->>'txn_id')::uuid, posted_at = now() where id = t.id;
  select * into t from public.biz_advance_transfers where id = p_transfer;
  perform public.biz_i_adv_notify(t, 'posted');
  perform public.fnd_audit(t.apartment_id, 'advance_transfer_posted', 'advance_transfer', t.id::text, jsonb_build_object('from', t.from_flat_id, 'to', t.to_flat_id, 'amount', t.amount, 'txn', r->>'txn_id'));
end $$;
create function public.biz_i_adv_reverse(p_transfer uuid) returns void language plpgsql security definer set search_path = '' as $$
declare t public.biz_advance_transfers; r jsonb; v_av numeric;
begin
  select * into t from public.biz_advance_transfers where id = p_transfer for update;
  v_av := public.biz_i_adv_available(t.apartment_id, t.to_flat_id, t.id);
  if t.amount > v_av then raise exception 'flat % has used part of the moved advance (it has only % free); it cannot be moved back', public.biz_i_flat_no(t.to_flat_id), greatest(v_av, 0) using errcode = '23514'; end if;
  r := public.fnd_post_reversal(t.apartment_id, 'biz:advxfer-rev:' || t.id::text, t.txn_id, t.reversal_date, t.reversal_reason);
  update public.biz_advance_transfers set status = 'reversed', reversal_txn_id = (r->>'txn_id')::uuid, reversed_at = now() where id = t.id;
  select * into t from public.biz_advance_transfers where id = p_transfer;
  perform public.biz_i_adv_notify(t, 'reversed');
  perform public.fnd_audit(t.apartment_id, 'advance_transfer_reversed', 'advance_transfer', t.id::text, jsonb_build_object('reason', t.reversal_reason, 'txn', r->>'txn_id'));
end $$;

-- ═══ 4. Public doors ═══
-- what the person sees before confirming: both flats' advance and dues before and after (no write)
create function public.biz_preview_advance_transfer(p_apartment uuid, p_from uuid, p_to uuid, p_amount numeric) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_av numeric; f_adv numeric; t_adv numeric; f_due numeric; t_due numeric; w jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (public.fnd_can_post(p_apartment) or public.biz_i_flat_owner(p_apartment, p_from, auth.uid())) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.living_flats where id = p_from and apartment_id = p_apartment) or not exists (select 1 from public.living_flats where id = p_to and apartment_id = p_apartment) then raise exception 'both flats must be in this apartment' using errcode = '22023'; end if;
  if p_from = p_to then raise exception 'choose two different flats' using errcode = '22023'; end if;
  f_adv := -public.biz_i_balance(p_apartment, p_from, 'RESIDENT_ADVANCE'); t_adv := -public.biz_i_balance(p_apartment, p_to, 'RESIDENT_ADVANCE');
  f_due := greatest(public.biz_i_balance(p_apartment, p_from, 'MAINT_RECEIVABLE'), 0); t_due := greatest(public.biz_i_balance(p_apartment, p_to, 'MAINT_RECEIVABLE'), 0);
  v_av := public.biz_i_adv_available(p_apartment, p_from, null);
  if p_amount is null or p_amount <= 0 then w := w || jsonb_build_array('Enter an amount greater than zero.'); end if;
  if p_amount > v_av then w := w || jsonb_build_array('Flat ' || public.biz_i_flat_no(p_from) || ' has only ' || greatest(v_av, 0) || ' of advance free to move.'); end if;
  if f_due > 0 then w := w || jsonb_build_array('Flat ' || public.biz_i_flat_no(p_from) || ' still owes ' || f_due || '. Its advance could pay that instead.'); end if;
  if t_due > 0 then w := w || jsonb_build_array('Flat ' || public.biz_i_flat_no(p_to) || ' owes ' || t_due || '. The moved advance is NOT used for that bill until it is applied separately.'); end if;
  return jsonb_build_object('from_flat', public.biz_i_flat_no(p_from), 'to_flat', public.biz_i_flat_no(p_to), 'amount', p_amount, 'available', greatest(v_av, 0),
    'from_advance_before', f_adv, 'from_advance_after', f_adv - coalesce(p_amount, 0), 'to_advance_before', t_adv, 'to_advance_after', t_adv + coalesce(p_amount, 0),
    'from_owes', f_due, 'to_owes', t_due, 'ok', p_amount is not null and p_amount > 0 and p_amount <= v_av, 'warnings', w,
    'needs_second_person', not public.fnd_can_post(p_apartment) or not public.biz_i_money_self_ok(p_apartment, coalesce(p_amount, 0)));
end $$;
create function public.biz_transfer_advance(p_apartment uuid, p_key text, p_date date, p_from uuid, p_to uuid, p_amount numeric, p_reason text, p_consent text, p_consent_reference text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.biz_advance_transfers; v uuid; v_mgr boolean; v_av numeric; v_date date; v_self boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  v_mgr := public.fnd_can_post(p_apartment);
  if not v_mgr and not public.biz_i_flat_owner(p_apartment, p_from, auth.uid()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(p_key) not between 6 and 150 then raise exception 'a request key is required' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 300 then raise exception 'say why the advance is moved (5 to 300 characters)' using errcode = '22023'; end if;
  if v_mgr then
    if p_consent is null or p_consent not in ('written', 'email', 'in_person', 'other') then raise exception 'say how the payer of flat % agreed (written, email, in person or other)', coalesce(public.biz_i_flat_no(p_from), '?') using errcode = '22023'; end if;
    if p_consent_reference is null or length(trim(p_consent_reference)) not between 3 and 300 then raise exception 'give a reference for the payer''s agreement (for example the date of their letter)' using errcode = '22023'; end if;
  end if;
  select * into t from public.biz_advance_transfers where apartment_id = p_apartment and idem_key = p_key;
  if t.id is not null then
    if (t.from_flat_id, t.to_flat_id, t.amount) = (p_from, p_to, p_amount) then return jsonb_build_object('transfer_id', t.id, 'status', t.status, 'replayed', true); end if;
    raise exception 'this request was already made with different figures (% to %, %); nothing was changed', public.biz_i_flat_no(t.from_flat_id), public.biz_i_flat_no(t.to_flat_id), t.amount using errcode = '23505';
  end if;
  if not exists (select 1 from public.living_flats where id = p_from and apartment_id = p_apartment) or not exists (select 1 from public.living_flats where id = p_to and apartment_id = p_apartment) then raise exception 'both flats must be in this apartment' using errcode = '22023'; end if;
  if p_from = p_to then raise exception 'choose two different flats' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be greater than zero' using errcode = '22023'; end if;
  v_date := coalesce(p_date, public.biz_apartment_today(p_apartment));
  if v_date > public.biz_apartment_today(p_apartment) then raise exception 'the date cannot be in the future' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  v_av := public.biz_i_adv_available(p_apartment, p_from, null);
  if p_amount > v_av then raise exception 'flat % has only % of advance free to move', public.biz_i_flat_no(p_from), greatest(v_av, 0) using errcode = '23514'; end if;
  v_self := v_mgr and public.biz_i_money_self_ok(p_apartment, p_amount);
  insert into public.biz_advance_transfers (apartment_id, from_flat_id, to_flat_id, amount, transfer_date, reason, consent, consent_reference, policy_mode, requested_by, requested_as, idem_key)
  values (p_apartment, p_from, p_to, p_amount, v_date, trim(p_reason), case when v_mgr then p_consent else 'in_app' end, nullif(trim(coalesce(p_consent_reference, '')), ''),
          coalesce(public.biz_i_policy_for(p_apartment, p_amount)->>'mode', 'legacy'), auth.uid(), case when v_mgr then 'manager' else 'flat_owner' end, p_key) returning id into v;
  perform public.fnd_audit(p_apartment, 'advance_transfer_requested', 'advance_transfer', v::text, jsonb_build_object('from', p_from, 'to', p_to, 'amount', p_amount, 'consent', case when v_mgr then p_consent else 'in_app' end));
  if v_self then perform public.biz_i_adv_post(v); return jsonb_build_object('transfer_id', v, 'status', 'posted', 'replayed', false); end if;
  return jsonb_build_object('transfer_id', v, 'status', 'waiting', 'replayed', false);
end $$;
create function public.biz_decide_advance_transfer(p_transfer uuid, p_approve boolean, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.biz_advance_transfers; v_act text; v_by uuid; v_st text;
begin
  select * into t from public.biz_advance_transfers where id = p_transfer;
  if t.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_approve is null then raise exception 'say whether you approve' using errcode = '22023'; end if;
  -- the person who asked may withdraw (say no); only an administrator or treasurer who did not ask may approve
  if not public.fnd_can_post(t.apartment_id) and not (t.requested_by = auth.uid() and not p_approve) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not p_approve and (p_note is null or length(trim(p_note)) < 3) then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || t.apartment_id::text, 0));
  select * into t from public.biz_advance_transfers where id = p_transfer for update;
  if t.status not in ('waiting', 'reversal_waiting') then raise exception 'this is already %', t.status using errcode = '55000'; end if;
  v_act := case t.status when 'waiting' then 'record' else 'reverse' end; v_by := case t.status when 'waiting' then t.requested_by else t.reversal_by end;
  if p_approve and v_by = auth.uid() then raise exception 'a different person must approve this' using errcode = '42501'; end if;
  if not p_approve and v_act = 'reverse' and not public.fnd_can_post(t.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.biz_advance_transfer_decisions (transfer_id, apartment_id, action, approved, note, decided_by) values (t.id, t.apartment_id, v_act, p_approve, nullif(trim(p_note), ''), auth.uid());
  if v_act = 'record' then
    update public.biz_advance_transfers set decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(p_note), '') where id = t.id;
    if p_approve then perform public.biz_i_adv_post(t.id); v_st := 'posted';
    else v_st := case when v_by = auth.uid() then 'withdrawn' else 'rejected' end; update public.biz_advance_transfers set status = v_st where id = t.id; end if;
  else
    if p_approve then perform public.biz_i_adv_reverse(t.id); v_st := 'reversed';
    else update public.biz_advance_transfers set status = 'posted', reversal_by = null, reversal_reason = null, reversal_date = null where id = t.id; v_st := 'posted'; end if;
  end if;
  perform public.fnd_audit(t.apartment_id, 'advance_transfer_decided', 'advance_transfer', t.id::text, jsonb_build_object('action', v_act, 'approved', p_approve, 'status', v_st));
  return jsonb_build_object('transfer_id', t.id, 'status', v_st);
end $$;
create function public.biz_reverse_advance_transfer(p_transfer uuid, p_reason text, p_date date default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.biz_advance_transfers; v_on date; v_av numeric;
begin
  select * into t from public.biz_advance_transfers where id = p_transfer;
  if t.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(t.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 300 then raise exception 'say why it is undone (5 to 300 characters)' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || t.apartment_id::text, 0));
  select * into t from public.biz_advance_transfers where id = p_transfer for update;
  if t.status in ('reversed', 'reversal_waiting') then return jsonb_build_object('transfer_id', t.id, 'status', t.status, 'replayed', true); end if;
  if t.status <> 'posted' then raise exception 'only a completed move can be undone' using errcode = '55000'; end if;
  v_on := coalesce(p_date, public.biz_apartment_today(t.apartment_id));
  if v_on < t.transfer_date or v_on > public.biz_apartment_today(t.apartment_id) then raise exception 'the date must be between the move and today' using errcode = '22023'; end if;
  v_av := public.biz_i_adv_available(t.apartment_id, t.to_flat_id, t.id);
  if t.amount > v_av then raise exception 'flat % has used part of the moved advance (it has only % free); it cannot be moved back', public.biz_i_flat_no(t.to_flat_id), greatest(v_av, 0) using errcode = '23514'; end if;
  update public.biz_advance_transfers set status = 'reversal_waiting', reversal_by = auth.uid(), reversal_reason = trim(p_reason), reversal_date = v_on where id = t.id;
  perform public.fnd_audit(t.apartment_id, 'advance_transfer_reversal_asked', 'advance_transfer', t.id::text, jsonb_build_object('reason', trim(p_reason)));
  if public.biz_i_money_self_ok(t.apartment_id, t.amount) then perform public.biz_i_adv_reverse(t.id); return jsonb_build_object('transfer_id', t.id, 'status', 'reversed', 'replayed', false); end if;
  return jsonb_build_object('transfer_id', t.id, 'status', 'reversal_waiting', 'replayed', false);
end $$;

-- ═══ 5. Reports: advances received and used exclude moves between flats; the moves are shown on their own ═══
create function public.biz_i_adv_moved(p_apartment uuid, p_from date, p_to date) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(e.amount), 0) from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id
   where e.apartment_id = p_apartment and a.code = 'RESIDENT_ADVANCE' and e.side = 'credit' and t.txn_date >= p_from and t.txn_date < p_to
     and (t.kind = 'advance_transfer' or (t.kind = 'reversal' and exists (select 1 from public.fnd_ledger_transactions o where o.id = t.reverses_txn_id and o.kind = 'advance_transfer')))
$$;
create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare f text := pg_get_functiondef(p_fn);
begin
  if (length(f) - length(replace(f, p_old, ''))) <> length(p_old) then raise exception '% is not the expected version (%)', p_fn, left(p_old, 60); end if;
  execute replace(f, p_old, p_new);
end $$;
do $$
begin
  perform pg_temp.swap('public.biz_i_period_financial_report(uuid,date)',
    'v_adv_in := public.biz_i_ledger_movement(p_apartment, ''RESIDENT_ADVANCE'', ''credit'', null, m0, m1); v_adv_out := public.biz_i_ledger_movement(p_apartment, ''RESIDENT_ADVANCE'', ''debit'', null, m0, m1);',
    'v_adv_in := public.biz_i_ledger_movement(p_apartment, ''RESIDENT_ADVANCE'', ''credit'', null, m0, m1) - public.biz_i_adv_moved(p_apartment, m0, m1); v_adv_out := public.biz_i_ledger_movement(p_apartment, ''RESIDENT_ADVANCE'', ''debit'', null, m0, m1) - public.biz_i_adv_moved(p_apartment, m0, m1);');
  perform pg_temp.swap('public.biz_i_statement(uuid,date,date)',
    'coalesce(sum(amount) filter (where code = ''RESIDENT_ADVANCE'' and side = ''credit'' and txn_date >= p_from), 0) as adv_received, coalesce(sum(amount) filter (where code = ''RESIDENT_ADVANCE'' and side = ''debit'' and txn_date >= p_from), 0) as adv_used',
    'coalesce(sum(amount) filter (where code = ''RESIDENT_ADVANCE'' and side = ''credit'' and txn_date >= p_from and not (kind = ''advance_transfer'' or coalesce(rk, '''') = ''advance_transfer'')), 0) as adv_received, coalesce(sum(amount) filter (where code = ''RESIDENT_ADVANCE'' and side = ''debit'' and txn_date >= p_from and not (kind = ''advance_transfer'' or coalesce(rk, '''') = ''advance_transfer'')), 0) as adv_used, coalesce(sum(amount) filter (where code = ''RESIDENT_ADVANCE'' and side = ''credit'' and txn_date >= p_from and (kind = ''advance_transfer'' or coalesce(rk, '''') = ''advance_transfer'')), 0) as adv_moved');
  perform pg_temp.swap('public.biz_i_statement(uuid,date,date)',
    '''advances'', jsonb_build_object(''opening'', g.adv_open, ''received'', g.adv_received, ''used'', g.adv_used, ''closing'', g.adv_close),',
    '''advances'', jsonb_build_object(''opening'', g.adv_open, ''received'', g.adv_received, ''used'', g.adv_used, ''moved_between_flats'', g.adv_moved, ''closing'', g.adv_close),');
  perform pg_temp.swap('public.biz_financial_report_lines(uuid,text,date,date,integer,integer)',
    'when ''advances_received'' then a.code = ''RESIDENT_ADVANCE'' and e.side = ''credit''',
    'when ''advances_received'' then a.code = ''RESIDENT_ADVANCE'' and e.side = ''credit'' and t.kind <> ''advance_transfer'' and not exists (select 1 from public.fnd_ledger_transactions o where o.id = t.reverses_txn_id and o.kind = ''advance_transfer'')');
end $$;
drop function pg_temp.swap(regprocedure, text, text);

-- ═══ 6. View: managers see every move; a resident sees the moves into or out of their own flats ═══
create view public.biz_v_advance_transfers with (security_barrier = true) as
  select t.id as transfer_id, t.apartment_id, t.from_flat_id, ff.flat_no as from_flat_no, t.to_flat_id, tf.flat_no as to_flat_no, t.amount, t.transfer_date, t.reason,
         t.consent, case when public.fnd_is_manager(t.apartment_id) then t.consent_reference end as consent_reference, t.status, t.requested_as, t.requested_at,
         (case t.status when 'reversal_waiting' then t.reversal_by else t.requested_by end = auth.uid()) as mine,
         (t.status in ('waiting', 'reversal_waiting') and case t.status when 'reversal_waiting' then t.reversal_by else t.requested_by end <> auth.uid() and public.fnd_can_post(t.apartment_id)) as i_can_decide,
         t.decided_at, t.decision_note, t.txn_id, t.posted_at, t.reversal_reason, t.reversal_date, t.reversal_txn_id, t.reversed_at
    from public.biz_advance_transfers t join public.living_flats ff on ff.id = t.from_flat_id join public.living_flats tf on tf.id = t.to_flat_id
   where public.fnd_is_manager(t.apartment_id) or t.from_flat_id in (select public.fnd_my_flat_ids(t.apartment_id)) or t.to_flat_id in (select public.fnd_my_flat_ids(t.apartment_id));

-- ═══ 7. Privileges and assertions ═══
do $$
declare t text; f record;
begin
  foreach t in array array['biz_advance_transfers', 'biz_advance_transfer_decisions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
  revoke all on public.biz_v_advance_transfers from public, anon, authenticated;
  grant select on public.biz_v_advance_transfers to authenticated;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
      'biz_i_flat_owner', 'biz_i_adv_available', 'biz_i_flat_no', 'biz_i_adv_notify', 'biz_i_adv_post', 'biz_i_adv_reverse', 'biz_i_adv_moved',
      'biz_preview_advance_transfer', 'biz_transfer_advance', 'biz_decide_advance_transfer', 'biz_reverse_advance_transfer',
      'biz_i_period_financial_report', 'biz_i_statement', 'biz_financial_report_lines') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
