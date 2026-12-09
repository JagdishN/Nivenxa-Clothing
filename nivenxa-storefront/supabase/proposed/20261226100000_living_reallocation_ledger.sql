-- NIVENXA LIVING: REALLOCATION POSTS TO THE LEDGER (package 6k, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261213 (package 4). It edits no earlier file; it REPLACES biz_reallocate_payment (same signature and result).
-- WHY: the strict financial reconciliation (financial-acceptance-reconciliation.sql) showed that a reallocation changed which bills a payment pays (the allocation events) but posted nothing to the ledger, so after any reallocation the ledger receivable and advance no
-- longer equalled the receivable and advance the payment and bill records imply. Now the ledger follows the allocation: the net amount a reallocation frees from bills is posted from the receivable to the flat's advance, and the net amount it allocates from a payment's
-- unallocated part is posted from the advance to the receivable (and refused when the flat's advance no longer holds it). Nothing is posted when the release and the new allocation are equal. Historical reallocations are NOT retro-posted: any made before this package are
-- listed by the reconciliation as differences for authorised review, never corrected automatically.
do $$
begin
  if to_regprocedure('public.biz_reallocate_payment(uuid,text,jsonb,jsonb,text)') is null or to_regclass('public.biz_allocation_events') is null then raise exception 'the payment allocation migration (20261213, package 4) must be applied first'; end if;
  if position('payment_reallocation' in pg_get_functiondef('public.biz_reallocate_payment(uuid,text,jsonb,jsonb,text)'::regprocedure)) > 0 then raise exception 'this migration has already been applied'; end if;
end $$;
create or replace function public.biz_reallocate_payment(p_payment uuid, p_key text, p_release jsonb, p_allocate jsonb, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_resident_payments; x jsonb; v_digits int; v_rel numeric := 0; v_all numeric := 0; v_amt numeric; v_bill uuid; v_free numeric; v_net numeric; v_adv numeric; r jsonb;
begin
  select * into p from public.biz_resident_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_key is null or length(trim(p_key)) = 0 then raise exception 'an idempotency key is required' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_allocation_events where apartment_id = p.apartment_id and batch_key = p_key and payment_id = p.id) then return jsonb_build_object('payment_id', p.id, 'replayed', true); end if;
  if p.status <> 'posted' then raise exception 'a reversed payment cannot be reallocated' using errcode = '55000'; end if;
  if coalesce(jsonb_array_length(p_release), 0) + coalesce(jsonb_array_length(p_allocate), 0) = 0 then raise exception 'nothing to release or allocate' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p.apartment_id::text, 0));
  v_digits := public.biz_i_digits(p.apartment_id, p.paid_date);
  for x in select value from jsonb_array_elements(coalesce(p_release, '[]'::jsonb)) loop
    v_bill := (x->>'bill')::uuid; v_amt := (x->>'amount')::numeric
    ; if v_bill is null or v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, v_digits) then raise exception 'each release needs a bill and a positive amount' using errcode = '22023'; end if;
    if v_amt > public.biz_i_pair_allocated(p.id, v_bill) then raise exception 'a release exceeds what this payment allocated to that bill' using errcode = '23514'; end if;
    insert into public.biz_allocation_events (apartment_id, payment_id, bill_id, kind, mode, amount, reason, batch_key, created_by) values (p.apartment_id, p.id, v_bill, 'release', 'release', v_amt, p_reason, p_key, auth.uid());
    v_rel := v_rel + v_amt;
  end loop;
  if coalesce(jsonb_array_length(p_allocate), 0) > 0 then
    v_all := public.biz_i_validate_selection(p.apartment_id, p.flat_id, p_allocate, v_digits);
    v_free := p.amount - public.biz_i_payment_allocated(p.id);
    if v_all > v_free then raise exception 'the new allocations (%) exceed what the payment has left (%)', v_all, v_free using errcode = '23514'; end if;
    for x in select value from jsonb_array_elements(p_allocate) loop
      insert into public.biz_allocation_events (apartment_id, payment_id, bill_id, kind, mode, amount, reason, batch_key, created_by) values (p.apartment_id, p.id, (x->>'bill')::uuid, 'allocate', 'reallocation', (x->>'amount')::numeric, p_reason, p_key, auth.uid());
    end loop;
  end if;
  -- the ledger follows the allocation: what a reallocation frees from bills goes back to the flat's advance, and what it allocates from the payment's unallocated part comes out of the advance (nothing changes when the two are equal)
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
  perform public.fnd_audit(p.apartment_id, 'payment_reallocated', 'resident_payment', p.id::text, jsonb_build_object('released', v_rel, 'allocated', v_all, 'reason', p_reason));
  return jsonb_build_object('payment_id', p.id, 'released', v_rel, 'allocated', v_all, 'unallocated', p.amount - public.biz_i_payment_allocated(p.id), 'replayed', false);
end $$;
