-- LIVING package 7h: AUTOMATIC ADJUSTMENT PREVIEW WITH BALANCES, CONFIRMED PUBLICATION, AND ATOMIC APARTMENT REGISTRATION. Requires 7g. LOCAL / UNAPPLIED.
--
-- 1. biz_i_adjustment_plan: ONE internal calculation of what publication will set against each flat's new bills (reimbursements and advances owed to the flat, in the
--    approved priority). The preview returns it; confirmed publication checks it. Every amount is PROJECTED until publication; the preview changes nothing.
--    Per flat: original bill of the month, earlier amount owed, reimbursement opening / adjustment / closing, advance opening / adjustment / closing, final payable.
--    A fingerprint of the planned adjustments (policy, priority, per-flat amounts) lets publication refuse a plan the person did not see.
-- 2. biz_preview_bill_adjustments: same signature; returns the plan (old keys kept for existing callers: owed_after_publication, reimbursement_available,
--    advance_available, reimbursement_used, advance_used, left_to_pay). Balances are now shown also when the policy is off (adjustments are then zero).
-- 3. biz_publish_month_checked: takes the apartment's posting lock, re-reads the plan, refuses (40001) if it no longer matches the fingerprint the person confirmed,
--    publishes through biz_publish_month (unchanged: atomic, idempotent, audited; adjustments are applied by biz_i_auto_adjust from CURRENT balances, eligibility,
--    policy and priority), then checks that what was applied equals the plan, refusing (and so undoing everything) otherwise. A retry with the same key replays.
-- 4. living_register_apartment: creates the apartment, the administrator's membership, the identity records, the regional settings, the ledger accounts and the
--    blocks in ONE transaction: all or nothing. Calling it twice cannot create a second apartment (one membership per person; a per-person lock serialises calls).
--    Apartments created before (or by the older two-step path) are completed by the same idempotent functions (fnd_backfill_from_legacy, fnd_apply_regional_template,
--    fnd_init_apartment) from Getting started.
-- 5. biz_v_credit_breakdown (read-only view): for each flat, what happened to money held for it, separately for advances and for reimbursements owed to it:
--    received, transferred in, transferred out, set against bills automatically at publication, settled by hand, refunded or paid out, reversals, remaining.
--    remaining equals the ledger balance; settled by hand is what the ledger shows used that is none of the named kinds, so the columns always add up.
--    Rows are visible to the apartment's managers and to the flat's own residents (the ledger view's own rule).
-- No table is created or changed. No existing record is touched.

-- ═══ 1. The plan (internal) ═══
create function public.biz_i_adjustment_plan(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare pol public.biz_adjustment_policies; v_month date := date_trunc('month', p_month)::date; f record; v_prev numeric; v_due numeric; v_r numeric; v_a numeric; v_use_r numeric; v_use_a numeric;
        v_on boolean; v_ex boolean; out jsonb := '[]'::jsonb; fp text := ''; t_bill numeric := 0; t_prev numeric := 0; t_r0 numeric := 0; t_ra numeric := 0; t_a0 numeric := 0; t_aa numeric := 0; t_pay numeric := 0;
begin
  pol := public.biz_i_adjustment_policy(p_apartment, v_month);
  v_on := pol.id is not null and pol.enabled;
  for f in select b.flat_id, sum(b.total) as new_bills from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id
            where p.apartment_id = p_apartment and p.month = v_month and b.status <> 'published' and b.flat_id is not null group by b.flat_id order by b.flat_id loop
    v_ex := exists (select 1 from public.biz_adjustment_exclusions z where z.flat_id = f.flat_id and z.ended_at is null);
    v_prev := greatest(public.biz_i_balance(p_apartment, f.flat_id, 'MAINT_RECEIVABLE'), 0);
    v_due := v_prev + f.new_bills;
    v_r := coalesce((select sum(open) from public.biz_i_reimb_open(p_apartment, f.flat_id)), 0); v_a := public.biz_i_adv_for_bills(p_apartment, f.flat_id);
    if not v_on or v_ex then v_use_r := 0; v_use_a := 0;
    elsif pol.priority = 'reimbursement_first' then v_use_r := least(v_r, v_due); v_use_a := least(v_a, v_due - v_use_r);
    else v_use_a := least(v_a, v_due); v_use_r := least(v_r, v_due - v_use_a); end if;
    out := out || jsonb_build_object('flat_id', f.flat_id, 'flat_no', public.biz_i_flat_no(f.flat_id), 'excluded', v_ex,
      'original_bill', f.new_bills, 'previous_owed', v_prev, 'owed_after_publication', v_due,
      'reimbursement_opening', v_r, 'reimbursement_adjustment', v_use_r, 'reimbursement_closing', v_r - v_use_r,
      'advance_opening', v_a, 'advance_adjustment', v_use_a, 'advance_closing', v_a - v_use_a, 'final_payable', v_due - v_use_r - v_use_a,
      -- the names of the first version of the preview, kept for existing callers
      'reimbursement_available', v_r, 'advance_available', v_a, 'reimbursement_used', v_use_r, 'advance_used', v_use_a, 'left_to_pay', v_due - v_use_r - v_use_a);
    if v_use_r > 0 or v_use_a > 0 then fp := fp || f.flat_id::text || ':' || v_use_r::text || ':' || v_use_a::text || ';'; end if;
    t_bill := t_bill + f.new_bills; t_prev := t_prev + v_prev; t_r0 := t_r0 + v_r; t_ra := t_ra + v_use_r; t_a0 := t_a0 + v_a; t_aa := t_aa + v_use_a; t_pay := t_pay + v_due - v_use_r - v_use_a;
  end loop;
  return jsonb_build_object('month', v_month, 'enabled', v_on, 'priority', pol.priority, 'policy_id', pol.id, 'projected', true, 'flats', out,
    'totals', jsonb_build_object('original_bill', t_bill, 'previous_owed', t_prev, 'reimbursement_opening', t_r0, 'reimbursement_adjustment', t_ra, 'reimbursement_closing', t_r0 - t_ra,
                                 'advance_opening', t_a0, 'advance_adjustment', t_aa, 'advance_closing', t_a0 - t_aa, 'final_payable', t_pay),
    'fingerprint', md5(v_month::text || '|' || coalesce(pol.id::text, 'none') || ':' || v_on::text || ':' || coalesce(pol.priority, '') || '|' || fp));
end $$;

-- ═══ 2. The preview (managers; changes nothing) ═══
create or replace function public.biz_preview_bill_adjustments(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  return public.biz_i_adjustment_plan(p_apartment, p_month);
end $$;

-- ═══ 3. Confirmed publication ═══
create function public.biz_publish_month_checked(p_apartment uuid, p_month date, p_key text, p_expected text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; plan jsonb; r jsonb; f jsonb; v_r numeric; v_a numeric; pub public.biz_billing_publications;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(p_key) not between 8 and 120 then raise exception 'an idempotency key of 8 to 120 characters is required' using errcode = '22023'; end if;
  if p_expected is not null and p_expected !~ '^[0-9a-f]{32}$' then raise exception 'the adjustment confirmation is not valid' using errcode = '22023'; end if;
  -- the same lock every posting function takes: no payment, advance or reimbursement can change between the check and the publication
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if exists (select 1 from public.biz_billing_publications where apartment_id = p_apartment and idem_key = p_key) then return public.biz_publish_month(p_apartment, v_month, p_key); end if;
  plan := public.biz_i_adjustment_plan(p_apartment, v_month);
  if p_expected is not null and p_expected <> plan->>'fingerprint' then
    raise exception 'the automatic adjustments changed after you reviewed them; review the new amounts and confirm again' using errcode = '40001';
  end if;
  r := public.biz_publish_month(p_apartment, v_month, p_key);
  select * into pub from public.biz_billing_publications where apartment_id = p_apartment and idem_key = p_key;
  -- what was applied must be exactly what was planned; otherwise nothing is published
  for f in select * from jsonb_array_elements(plan->'flats') loop
    select coalesce(sum(a.amount) filter (where a.source = 'reimbursement'), 0), coalesce(sum(a.amount) filter (where a.source = 'advance'), 0) into v_r, v_a
      from public.biz_bill_adjustments a where a.flat_id = (f->>'flat_id')::uuid and a.period_id in (pub.maintenance_period_id, pub.water_period_id);
    if v_r <> (f->>'reimbursement_adjustment')::numeric or v_a <> (f->>'advance_adjustment')::numeric then
      raise exception 'the adjustments applied to flat % differ from the reviewed plan; nothing was published', f->>'flat_no' using errcode = '40001';
    end if;
  end loop;
  return r || jsonb_build_object('adjustments', plan->'totals', 'fingerprint', plan->>'fingerprint');
end $$;

-- ═══ 4. Atomic registration ═══
create function public.living_register_apartment(p_name text, p_address text, p_admin_contact text, p_flat_split text default 'equal', p_flat_count int default 1, p_blocks text[] default '{}') returns jsonb language plpgsql security definer set search_path = '' as $$
declare apt public.living_apartments; b text; v_blocks text[] := '{}'; n int := 0;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('living-register:' || auth.uid()::text, 0));
  foreach b in array coalesce(p_blocks, '{}') loop
    b := btrim(b);
    if b = '' then continue; end if;
    if length(b) > 20 then raise exception 'a block name is 1 to 20 characters' using errcode = '22023'; end if;
    if not b = any (v_blocks) then v_blocks := v_blocks || b; end if;
  end loop;
  if cardinality(v_blocks) > 50 then raise exception 'at most 50 blocks' using errcode = '22023'; end if;
  apt := public.living_create_apartment(p_name, p_address, p_admin_contact, p_flat_split, p_flat_count);
  perform public.fnd_backfill_from_legacy(apt.id);
  perform public.fnd_apply_regional_template(apt.id, 'IN');
  perform public.fnd_init_apartment(apt.id);
  foreach b in array v_blocks loop perform public.biz_add_block(apt.id, b, b); n := n + 1; end loop;
  perform public.fnd_audit(apt.id, 'apartment_registered', 'apartment', apt.id::text, jsonb_build_object('blocks', n, 'flat_count', p_flat_count));
  return jsonb_build_object('id', apt.id, 'name', apt.name, 'blocks', n);
end $$;

-- ═══ 5. Credit breakdown (read-only) ═══
create view public.biz_v_credit_breakdown with (security_barrier = true) as
  with l as (
    select apartment_id, flat_id, flat_no, head, side, txn_kind, line_type, amount, effect from public.biz_v_flat_ledger where head in ('advance', 'reimbursement')),
  a as (
    select b.apartment_id, b.flat_id, b.source as head, sum(b.amount) as automatic from public.biz_bill_adjustments b
     where public.fnd_is_manager(b.apartment_id) or b.flat_id in (select public.fnd_my_flat_ids(b.apartment_id)) group by 1, 2, 3),
  g as (
    select l.apartment_id, l.flat_id, l.flat_no, l.head,
           coalesce(sum(amount) filter (where side = 'credit' and txn_kind not in ('reversal', 'advance_transfer')), 0) as received,
           coalesce(sum(amount) filter (where side = 'credit' and txn_kind = 'advance_transfer'), 0) as transferred_in,
           coalesce(sum(amount) filter (where side = 'debit' and txn_kind = 'advance_transfer'), 0) as transferred_out,
           coalesce(sum(amount) filter (where side = 'debit' and line_type in ('advance_refunded', 'reimbursement_paid')), 0) as refunded,
           coalesce(sum(amount) filter (where side = 'debit' and txn_kind not in ('reversal', 'advance_transfer') and line_type not in ('advance_refunded', 'reimbursement_paid')), 0) as used_on_bills,
           coalesce(sum(effect) filter (where txn_kind = 'reversal'), 0) as reversals,
           coalesce(sum(effect), 0) as remaining
      from l group by 1, 2, 3, 4)
  select g.apartment_id, g.flat_id, g.flat_no, g.head, g.received, g.transferred_in, g.transferred_out,
         coalesce(a.automatic, 0) as automatic, g.used_on_bills - coalesce(a.automatic, 0) as settled_by_hand, g.refunded, g.reversals, g.remaining
    from g left join a on a.apartment_id = g.apartment_id and a.flat_id = g.flat_id and a.head = g.head;

-- ═══ 6. Privileges ═══
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_i_adjustment_plan', 'biz_preview_bill_adjustments', 'biz_publish_month_checked', 'living_register_apartment') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  revoke all on public.biz_v_credit_breakdown from public, anon, authenticated;
  grant select on public.biz_v_credit_breakdown to authenticated;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
