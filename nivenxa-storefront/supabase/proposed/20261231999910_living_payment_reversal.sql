-- LIVING: REVERSING A PAYMENT UNDOES EVERYTHING IT DID (package 7p, 20261231999910; CR-13). PROPOSED; NOT installed on staging or production. Installs AFTER 7o (20261231999900).
--
-- THE DEFECT. Reversing a resident payment reversed its own transaction and the later moves of its held-back money (7g), but not the transactions its REALLOCATIONS had posted (6k). What a
--   reallocation had moved between the receivable and the flat's advance stayed. Reversing a reimbursement set against bills had the same gap. And when the payment's advance had since been used,
--   moved to another flat or refunded, the reversal made the flat's advance negative without saying so.
-- THE CORRECTION. The amounts come from the payment's OWN ledger transactions, never from a balance:
--   1. biz_i_payment_moves lists what the payment posted later (held money applied or kept as advance; reallocations). Each gets its own linked reversal, in the same database transaction.
--      Nothing is edited or deleted. A reversal is never dated before the entry it reverses, so no past date shows a negative advance.
--   2. If the whole reversal takes more out of the flat's advance than is free there, it is refused with both amounts, and nothing changes. That is the rule a move between flats already has (7c).
--   3. Reallocating, and placing held-back money, take the apartment's posting lock first, as every other posting does. Before, such a call and a reversal could stop each other (deadlock).
--   4. "What each payment paid" leaves out the reversal entries: a reversed payment keeps showing its parts.
--   5. The stored reconciliation gets a corrected version beside the old one. It no longer reports a difference for (a) a batch from before 6k whose payment is reversed, and (b) a reallocation of an
--      advance used for dues or of a reimbursement set against bills. No check is removed or made wider.
-- EXISTING RECORDS are not changed. Payments that were reversed earlier with something left behind are listed by payment-reversal-residue-evidence.sql; each needs its own decision.
-- Nothing is granted to anyone. One transaction; refuses to install unless every object is exactly the reviewed version.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare r record;
begin
  if to_regprocedure('public.living_i_closed_guard()') is null then raise exception 'package 7o (earlier-record protection) must be installed first'; end if;
  if to_regprocedure('public.biz_i_payment_moves(uuid)') is not null then raise exception 'this package is already installed'; end if;
  for r in select * from (values
    ('biz_i_reverse_resident_payment_exec(uuid,text,text,date)', '8de5d91e3fb751fc0f45bf48e43591c0'),
    ('biz_i_reverse_expense_payment_exec(uuid,text,text,date)', '4fe31346dab81ce3a716ee2a326ea8cc'),
    ('biz_reallocate_payment(uuid,text,jsonb,jsonb,text)', '44be2f461e366119305d95b06675eed2'),
    ('biz_apply_unapplied_money(uuid,text,jsonb,numeric,text)', 'c74a1b3a9070331c6dc0425385fe4cea')
  ) v(sig, want) loop
    if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.' || r.sig)) is distinct from r.want then raise exception '% is not the reviewed version', r.sig; end if;
  end loop;
  if md5(pg_get_viewdef('public.biz_v_payment_settlements'::regclass)) <> '3671714a3c8512e1eb38c385927e9cbe' then raise exception 'biz_v_payment_settlements is not the reviewed version'; end if;
  if (select sha256 from public.biz_recon_definitions order by installed_at desc, sha256 limit 1) is distinct from 'a9bda2a7989a3b921cf3e12826636f9dc4e45aaff053bd3f42790e9205d7f6d1' then raise exception 'the stored reconciliation is not the reviewed version'; end if;
end $$;

-- ═══ 1. what a payment posted after it was recorded ═══
create function public.biz_i_payment_moves(p_payment uuid) returns table (txn_id uuid, txn_date date) language sql stable security definer set search_path = '' as $$
  select t.id, t.txn_date from public.fnd_ledger_transactions t
   where t.kind <> 'reversal'   -- a reversal copies the source of what it reverses; it is not a move
     and not exists (select 1 from public.fnd_ledger_transactions r where r.reverses_txn_id = t.id)
     and (t.id in (select m.txn_id from public.biz_payment_remainders m where m.payment_id = p_payment and m.kind in ('apply', 'to_advance'))
          or (t.source_type = 'payment_reallocation' and t.source_id = p_payment
              and t.apartment_id = (select p.apartment_id from public.biz_resident_payments p where p.id = p_payment)))
   order by t.posted_at, t.id
$$;

-- What must hold before anything of the payment is reversed: the advance it created is still there. The amount is read from the payment's own entries; the balance only decides yes or no.
create function public.biz_i_payment_reversal_check(p_payment uuid) returns void language plpgsql stable security definer set search_path = '' as $$
declare p public.biz_resident_payments; v_need numeric; v_free numeric;
begin
  select * into p from public.biz_resident_payments where id = p_payment;
  select coalesce(sum(case e.side when 'credit' then e.amount else -e.amount end), 0) into v_need
    from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id
   where a.code = 'RESIDENT_ADVANCE' and e.flat_id = p.flat_id and (e.txn_id = p.txn_id or e.txn_id in (select m.txn_id from public.biz_i_payment_moves(p.id) m));
  if v_need <= 0 then return; end if;
  v_free := public.biz_i_adv_available(p.apartment_id, p.flat_id, null);
  if v_need > v_free then
    raise exception 'reversing this payment takes % out of the advance of the flat, but only % is free: the rest was used, refunded, or moved or promised to another flat; undo that first', v_need, greatest(v_free, 0) using errcode = '55000';
  end if;
end $$;

create function public.biz_i_reverse_payment_moves(p_payment uuid, p_date date, p_reason text) returns integer language plpgsql security definer set search_path = '' as $$
declare v_ap uuid; mv record; n int := 0;
begin
  select apartment_id into v_ap from public.biz_resident_payments where id = p_payment;
  for mv in select * from public.biz_i_payment_moves(p_payment) loop
    perform public.fnd_post_reversal(v_ap, 'biz:payrev:move:' || mv.txn_id::text, mv.txn_id, greatest(p_date, mv.txn_date), p_reason);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.biz_i_payment_moves(uuid), public.biz_i_payment_reversal_check(uuid), public.biz_i_reverse_payment_moves(uuid, date, text) from public, anon, authenticated;

-- ═══ 2. the two reversals ═══
CREATE OR REPLACE FUNCTION public.biz_i_reverse_resident_payment_exec(p_payment uuid, p_key text, p_reason text, p_date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.biz_resident_payments; r jsonb; v_moves int;
begin
  select * into p from public.biz_resident_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status = 'reversed' then return jsonb_build_object('txn_id', p.reversal_txn_id, 'replayed', true); end if;
  if exists (select 1 from public.biz_expense_payments where resident_payment_id = p.id) then raise exception 'reverse the reimbursement from the expense instead' using errcode = '55000'; end if;
  perform public.biz_i_payment_reversal_check(p.id);   -- 7p: refused, with the amounts, when the advance it created is no longer free
  r := public.fnd_post_reversal(p.apartment_id, 'biz:payrev:' || p_key, p.txn_id, p_date, p_reason);
  -- 7g, completed by 7p (CR-13): everything the payment posted later is reversed too, so nothing of it is left in the receivable, the advance or the unapplied money
  v_moves := public.biz_i_reverse_payment_moves(p.id, p_date, p_reason);
  update public.biz_resident_payments set status = 'reversed', reversal_txn_id = (r->>'txn_id')::uuid where id = p.id;
  perform public.fnd_audit(p.apartment_id, 'resident_payment_reversed', 'resident_payment', p.id::text, jsonb_build_object('reason', p_reason, 'later_entries_reversed', v_moves));
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION public.biz_i_reverse_expense_payment_exec(p_payment uuid, p_key text, p_reason text, p_date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.biz_expense_payments; r jsonb;
begin
  select * into p from public.biz_expense_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status = 'reversed' then return jsonb_build_object('txn_id', p.reversal_txn_id, 'replayed', true); end if;
  if p.resident_payment_id is not null then perform 1 from public.biz_resident_payments where id = p.resident_payment_id for update; perform public.biz_i_payment_reversal_check(p.resident_payment_id); end if;   -- 7p
  r := public.fnd_post_reversal(p.apartment_id, 'biz:exppayrev:' || p_key, p.txn_id, p_date, p_reason);
  update public.biz_expense_payments set status = 'reversed', reversal_txn_id = (r->>'txn_id')::uuid where id = p.id;
  if p.resident_payment_id is not null then perform public.biz_i_reverse_payment_moves(p.resident_payment_id, p_date, p_reason); end if;   -- 7p (CR-13): it may have been reallocated
  if p.resident_payment_id is not null then update public.biz_resident_payments set status = 'reversed', reversal_txn_id = (r->>'txn_id')::uuid where id = p.resident_payment_id; end if;
  perform public.fnd_audit(p.apartment_id, 'expense_payment_reversed', 'expense_payment', p.id::text, jsonb_build_object('reason', p_reason));
  return r;
end $function$
;

-- ═══ 3. the posting lock comes first ═══
CREATE OR REPLACE FUNCTION public.biz_reallocate_payment(p_payment uuid, p_key text, p_release jsonb, p_allocate jsonb, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.biz_resident_payments; x jsonb; v_digits int; v_rel numeric := 0; v_all numeric := 0; v_amt numeric; v_id uuid; v_free numeric; v_net numeric; v_adv numeric; r jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || z.apartment_id::text, 0)) from public.biz_resident_payments z where z.id = p_payment and public.fnd_can_post(z.apartment_id);   -- 7p: the posting lock first, like every other posting
  select * into p from public.biz_resident_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  perform public.fnd_i_known(p.apartment_id);   -- CS-03
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_key is null or length(trim(p_key)) = 0 then raise exception 'an idempotency key is required' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_allocation_events where apartment_id = p.apartment_id and batch_key = p_key and payment_id = p.id)
     or exists (select 1 from public.biz_adjustment_allocations where apartment_id = p.apartment_id and batch_key = p_key and payment_id = p.id) then return jsonb_build_object('payment_id', p.id, 'replayed', true); end if;
  if p.status <> 'posted' then raise exception 'a reversed payment cannot be reallocated' using errcode = '55000'; end if;
  if coalesce(jsonb_array_length(p_release), 0) + coalesce(jsonb_array_length(p_allocate), 0) = 0 then raise exception 'nothing to release or allocate' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p.apartment_id::text, 0));
  v_digits := public.biz_i_digits(p.apartment_id, p.paid_date);
  for x in select value from jsonb_array_elements(coalesce(p_release, '[]'::jsonb)) loop
    v_amt := (x->>'amount')::numeric;
    if x ? 'late_charge' then raise exception 'what a payment paid on a late charge is not released; waive or reverse the late charge, or reverse the payment' using errcode = '22023'; end if;
    if x ? 'adjustment' then
      v_id := (x->>'adjustment')::uuid
      ; if v_id is null or v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, v_digits) then raise exception 'each release needs a bill and a positive amount' using errcode = '22023'; end if;
      if v_amt > public.biz_i_adj_pair(p.id, v_id) then raise exception 'a release exceeds what this payment allocated to that adjustment' using errcode = '23514'; end if;
      insert into public.biz_adjustment_allocations (apartment_id, payment_id, adjustment_id, kind, mode, amount, reason, batch_key, created_by) values (p.apartment_id, p.id, v_id, 'release', 'release', v_amt, p_reason, p_key, auth.uid());
    else
      v_id := (x->>'bill')::uuid
      ; if v_id is null or v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, v_digits) then raise exception 'each release needs a bill and a positive amount' using errcode = '22023'; end if;
      if v_amt > public.biz_i_pair_allocated(p.id, v_id) then raise exception 'a release exceeds what this payment allocated to that bill' using errcode = '23514'; end if;
      insert into public.biz_allocation_events (apartment_id, payment_id, bill_id, kind, mode, amount, reason, batch_key, created_by) values (p.apartment_id, p.id, v_id, 'release', 'release', v_amt, p_reason, p_key, auth.uid());
    end if;
    v_rel := v_rel + v_amt;
  end loop;
  if exists (select 1 from jsonb_array_elements(coalesce(p_allocate, '[]'::jsonb)) x where x.value ? 'late_charge') then raise exception 'a reallocation does not pay late charges: they are paid by a new payment, by unapplied money or automatically from the advance' using errcode = '22023'; end if;
  if coalesce(jsonb_array_length(p_allocate), 0) > 0 then
    v_all := public.biz_i_validate_selection(p.apartment_id, p.flat_id, p_allocate, v_digits);
    v_free := p.amount - public.biz_i_payment_allocated(p.id);
    if v_all > v_free then raise exception 'the new allocations (%) exceed what the payment has left (%)', v_all, v_free using errcode = '23514'; end if;
    perform public.biz_i_record_selection(p.apartment_id, p.id, p_allocate, 'reallocation', p_key, p_reason);
  end if;
  -- the ledger follows the allocation: what a reallocation frees goes back to the flat's advance, and what it allocates from the payment's advance part comes out of the advance
  v_net := v_rel - v_all;
  if v_net > 0 then
    r := public.fnd_post_transaction(p.apartment_id, 'biz:realloc:' || p_key || ':' || p.id::text, current_date, 'transfer', 'Payment reallocated: released to advance', 'payment_reallocation', p.id,
          jsonb_build_array(jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'debit', 'amount', v_net, 'flat', p.flat_id), jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'credit', 'amount', v_net, 'flat', p.flat_id)));
  elsif v_net < 0 then
    v_adv := -public.biz_i_balance(p.apartment_id, p.flat_id, 'RESIDENT_ADVANCE');
    if -v_net > v_adv then raise exception 'the flat holds an advance of only % (the rest was applied or refunded), so % cannot be allocated from this payment', v_adv, -v_net using errcode = '23514'; end if;
    r := public.fnd_post_transaction(p.apartment_id, 'biz:realloc:' || p_key || ':' || p.id::text, current_date, 'transfer', 'Payment reallocated: advance allocated to bills', 'payment_reallocation', p.id,
          jsonb_build_array(jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'debit', 'amount', -v_net, 'flat', p.flat_id), jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'credit', 'amount', -v_net, 'flat', p.flat_id)));
  end if;
  perform public.fnd_audit(p.apartment_id, 'payment_reallocated', 'resident_payment', p.id::text, jsonb_build_object('released', v_rel, 'allocated', v_all, 'release', p_release, 'allocate', p_allocate, 'reason', p_reason));
  return jsonb_build_object('payment_id', p.id, 'released', v_rel, 'allocated', v_all, 'unallocated', p.amount - public.biz_i_payment_allocated(p.id), 'replayed', false);
end $function$
;

CREATE OR REPLACE FUNCTION public.biz_apply_unapplied_money(p_payment uuid, p_key text, p_allocations jsonb, p_to_advance numeric, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.biz_resident_payments; v_digits int; v_sel numeric := 0; v_adv numeric := coalesce(p_to_advance, 0); v_held numeric; r jsonb; v_entries jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || z.apartment_id::text, 0)) from public.biz_resident_payments z where z.id = p_payment and public.fnd_can_post(z.apartment_id);   -- 7p: the posting lock first, like every other posting
  select * into p from public.biz_resident_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  perform public.fnd_i_known(p.apartment_id);   -- CS-03
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_key is null or length(trim(p_key)) = 0 then raise exception 'an idempotency key is required' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_payment_remainders where apartment_id = p.apartment_id and batch_key = p_key and payment_id = p.id) then return jsonb_build_object('payment_id', p.id, 'replayed', true); end if;
  if p.status <> 'posted' then raise exception 'a reversed payment holds no money' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p.apartment_id::text, 0));
  v_digits := public.biz_i_digits(p.apartment_id, p.paid_date);
  if v_adv < 0 or v_adv <> round(v_adv, v_digits) then raise exception 'the amount for the advance must be zero or positive' using errcode = '22023'; end if;
  if p_allocations is not null and jsonb_array_length(p_allocations) > 0 then v_sel := public.biz_i_validate_selection(p.apartment_id, p.flat_id, p_allocations, v_digits); end if;
  if v_sel + v_adv = 0 then raise exception 'nothing to apply' using errcode = '22023'; end if;
  v_held := public.biz_i_unapplied_held(p.id);
  if v_sel + v_adv > v_held then raise exception 'the payment holds only % of unapplied money', v_held using errcode = '23514'; end if;
  v_entries := jsonb_build_array(jsonb_build_object('account', 'RESIDENT_UNAPPLIED', 'side', 'debit', 'amount', v_sel + v_adv, 'flat', p.flat_id));
  if v_sel > 0 then v_entries := v_entries || jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'credit', 'amount', v_sel, 'flat', p.flat_id); end if;
  if v_adv > 0 then v_entries := v_entries || jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'credit', 'amount', v_adv, 'flat', p.flat_id); end if;
  r := public.fnd_post_transaction(p.apartment_id, 'biz:unapplied:' || p_key || ':' || p.id::text, current_date, 'transfer', left('Unapplied money applied: ' || trim(p_reason), 200), 'payment_unapplied', p.id, v_entries);
  if v_sel > 0 then
    perform public.biz_i_record_selection(p.apartment_id, p.id, p_allocations, 'unapplied', p_key, p_reason);
    insert into public.biz_payment_remainders (apartment_id, payment_id, kind, amount, reason, batch_key, txn_id, created_by) values (p.apartment_id, p.id, 'apply', v_sel, p_reason, p_key, (r->>'txn_id')::uuid, auth.uid());
  end if;
  if v_adv > 0 then insert into public.biz_payment_remainders (apartment_id, payment_id, kind, amount, reason, batch_key, txn_id, created_by) values (p.apartment_id, p.id, 'to_advance', v_adv, p_reason, p_key, (r->>'txn_id')::uuid, auth.uid()); end if;
  perform public.fnd_audit(p.apartment_id, 'unapplied_money_applied', 'resident_payment', p.id::text, jsonb_build_object('to_dues', v_sel, 'to_advance', v_adv, 'selection', p_allocations, 'reason', p_reason));
  return jsonb_build_object('payment_id', p.id, 'txn_id', r->>'txn_id', 'to_dues', v_sel, 'to_advance', v_adv, 'unapplied_left', v_held - v_sel - v_adv, 'replayed', false);
end $function$
;

-- ═══ 4. the payment list leaves out reversal entries ═══
do $$
declare v_old text := pg_get_viewdef('public.biz_v_payment_settlements'::regclass); v_new text;
begin
  v_new := replace(v_old, 't.source_type = ''payment_reallocation''::text', 't.source_type = ''payment_reallocation''::text AND t.kind <> ''reversal''::text');
  if length(v_new) <> length(v_old) + 31 then raise exception 'unexpected definition of biz_v_payment_settlements'; end if;
  execute 'create or replace view public.biz_v_payment_settlements with (security_barrier = true) as ' || v_new;
end $$;

-- ═══ 5. the stored reconciliation: a corrected version beside the old one ═══
do $$
declare v text; w text;
begin
  select body into v from public.biz_recon_definitions where sha256 = 'a9bda2a7989a3b921cf3e12826636f9dc4e45aaff053bd3f42790e9205d7f6d1';
  w := replace(v, $a$           where b.net <> 0 and not exists (select 1 from public.fnd_ledger_transactions t where$a$, $b$           where b.net <> 0 and p.status = 'posted' and not exists (select 1 from public.fnd_ledger_transactions t where$b$);
  w := replace(w, $a$               - coalesce((select sum(p.amount) from public.biz_resident_payments p where p.flat_id = f.id and p.status = 'posted' and p.method = 'advance'), 0)
$a$, $b$               - coalesce((select sum(p.amount) from public.biz_resident_payments p where p.flat_id = f.id and p.status = 'posted' and p.method = 'advance'), 0)
               + coalesce((select sum(p.amount - coalesce(p.unallocated, 0) - public.biz_i_payment_allocated(p.id)) from public.biz_resident_payments p where p.flat_id = f.id and p.status = 'posted' and p.method in ('advance', 'reimbursement_adjustment')), 0)
$b$);
  if encode(sha256(convert_to(w, 'UTF8')), 'hex') <> 'b134ef835813e7978a0167d74e13b8777b67fcd7c805de602ae1ce9a0da1d594' then raise exception 'unexpected reconciliation text'; end if;
  insert into public.biz_recon_definitions (sha256, body, label) values ('b134ef835813e7978a0167d74e13b8777b67fcd7c805de602ae1ce9a0da1d594', w, 'financial-acceptance-reconciliation.sql, 7p (CR-13)');
end $$;

do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_i_payment_moves', 'biz_i_payment_reversal_check', 'biz_i_reverse_payment_moves', 'biz_i_reverse_resident_payment_exec', 'biz_i_reverse_expense_payment_exec')
             and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))) then raise exception 'an internal function is callable by clients'; end if;
end $$;
commit;
