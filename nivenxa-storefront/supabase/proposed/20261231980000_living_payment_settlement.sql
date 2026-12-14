-- NIVENXA LIVING: PAYMENT SETTLEMENT (package 7g, v1). PROPOSED, NOT APPLIED to any database. Applied AFTER 7f. It edits no earlier file.
-- Owner request of 14 Dec 2026 ("Final Financial Gap Closure", items 4 and 5). It reuses the existing allocation design; it adds no second ledger.
-- GAP 4 - MANUAL CHARGE ADJUSTMENTS. A charge adjustment (biz_maint_adjustments, direction 'charge') is owed like a bill, but no record said which payment settled it, so a
--   payment that paid one left the receivable and advance checks (financial acceptance reconciliation 30 and 40) out of step. Now:
--   * biz_adjustment_allocations records each settlement: the payment, the adjustment, the amount, allocate or release, how it was made, a batch key, who and when.
--     Rows are never changed or deleted; a reallocation adds a release and a new allocation. A payment that is later reversed counts toward nothing (as for bills).
--   * Automatic allocation (a payment without a selection, an advance applied) settles bills oldest first, THEN charge adjustments oldest first, THEN late charges
--     (principal before penalties, 7f). A selection may name bills, charge adjustments and late charges. A credit adjustment is never settled by a payment.
--   * One payment may settle many adjustments and many payments may settle one; an adjustment can never be settled for more than it is (checked under the apartment
--     lock), only for its own flat and apartment, and only by someone who may post for the apartment.
-- GAP 5 - THE REMAINDER OF A PAYMENT ALLOCATED BY HAND. Before 7g the remainder was credited to the flat's receivable in the ledger but kept "unallocated" in the
--   allocation records, so the two disagreed and the remainder could not be allocated later (the reallocation looked for it in the advance). Now a payment with a selection
--   that leaves money over must say what happens to it, in order, from: 'other_dues' (other unpaid bills and charge adjustments, oldest first), 'late_charges' (unpaid late
--   charges, oldest first), 'advance' (kept as the flat's advance) or 'unapplied' (kept as money received but not yet applied, for a later decision). 'advance' and
--   'unapplied' take everything left, so either may only be last; if money would be left after the last choice the payment is refused. Nothing is applied to late charges or
--   kept as advance unless chosen. biz_preview_payment_remainder shows the result of every option and a recommendation before anything is recorded.
--   * The ledger follows the choices exactly: Dr bank/cash; Cr maintenance receivable (what settles bills, adjustments and late charges), Cr resident advance, Cr money
--     received not yet applied (RESIDENT_UNAPPLIED, a new liability per flat).
--   * Unapplied money is applied later with biz_apply_unapplied_money (to bills, adjustments or late charges, or to the advance); each move is its own ledger transfer and
--     its own record in biz_payment_remainders. Reversing the payment reverses its own transaction and every later move of its unapplied money.
--   * The recommendation (never applied by itself): other dues while any are unpaid (principal first); then late charges if the apartment's late-charge policy is on and
--     some are unpaid; then 'advance' when the apartment has an approved automatic bill adjustment policy (7e: the advance will settle the next bills by itself), otherwise
--     'unapplied'.
-- COMPATIBILITY: biz_record_resident_payment_v2 gains a last parameter p_remainder (a list of choices, text[], default null). A call without a selection is unchanged. A call with a
--   selection that covers the whole payment is unchanged. A call with a selection that leaves money over and no p_remainder is now REFUSED (it used to post the remainder
--   silently). biz_reallocate_payment accepts charge adjustments (allocate and release) as well as bills, not late charges; it moves only the advance part of a
--   payment, never its unapplied money.
-- An automatic payment (no selection) allocates only the part the ledger applies to the receivable: the flat's net due after any credit adjustment. Before 7g a flat
--   with a credit adjustment that paid everything had more allocated to its items than the ledger applied, and the receivable and advance checks failed.
-- KNOWN LIMIT: a credit adjustment is not tied to a bill or charge; it lowers what the flat owes in total, so its items can show a little open while the flat owes nothing.
-- biz_i_payment_allocated now counts the unapplied money a payment still holds, so "amount minus allocated" stays the advance part everywhere it is used.
do $$
begin
  if to_regclass('public.biz_late_charges') is null then raise exception 'package 7f must be applied first'; end if;
  if to_regclass('public.biz_adjustment_allocations') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare f text := pg_get_functiondef(p_fn);
begin
  if (length(f) - length(replace(f, p_old, ''))) <> length(p_old) then raise exception '% is not the expected version (%)', p_fn, left(p_old, 60); end if;
  execute replace(f, p_old, p_new);
end $$;

-- ═══ 1. Ledger account ═══
insert into public.fnd_ledger_accounts (apartment_id, code, name, type) select apartment_id, 'RESIDENT_UNAPPLIED', 'Money received, not yet applied', 'liability' from public.fnd_ledger_accounts where code = 'BANK' on conflict (apartment_id, code) do nothing;
select pg_temp.swap('public.fnd_init_apartment(uuid)'::regprocedure, '(''LATE_CHARGE_WAIVED'', ''Late charges waived'', ''income''),',
  '(''LATE_CHARGE_WAIVED'', ''Late charges waived'', ''income''), (''RESIDENT_UNAPPLIED'', ''Money received, not yet applied'', ''liability''),');

-- ═══ 2. Tables ═══
create table public.biz_adjustment_allocations (
  id bigint generated always as identity primary key,
  apartment_id uuid not null,
  payment_id uuid not null,
  adjustment_id uuid not null references public.biz_maint_adjustments (id) on delete restrict,
  kind text not null check (kind in ('allocate', 'release')),
  mode text not null check (mode in ('automatic', 'explicit', 'reallocation', 'unapplied', 'release')),
  amount numeric(20, 3) not null check (amount > 0),
  reason text,
  batch_key text not null check (length(batch_key) between 1 and 200),
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (payment_id, apartment_id) references public.biz_resident_payments (id, apartment_id) on delete restrict,
  unique (apartment_id, batch_key, payment_id, adjustment_id, kind)
);
create index biz_adjustment_allocations_adjustment on public.biz_adjustment_allocations (adjustment_id);
create index biz_adjustment_allocations_payment on public.biz_adjustment_allocations (payment_id);
-- the unapplied money of a payment: 'hold' when the payment is recorded, 'apply' when it later settles dues, 'to_advance' when it is later kept as advance
create table public.biz_payment_remainders (
  id bigint generated always as identity primary key,
  apartment_id uuid not null,
  payment_id uuid not null,
  kind text not null check (kind in ('hold', 'apply', 'to_advance')),
  amount numeric(20, 3) not null check (amount > 0),
  reason text,
  batch_key text not null check (length(batch_key) between 1 and 200),
  txn_id uuid not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (payment_id, apartment_id) references public.biz_resident_payments (id, apartment_id) on delete restrict,
  foreign key (txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  unique (apartment_id, batch_key, payment_id, kind)
);
create index biz_payment_remainders_payment on public.biz_payment_remainders (payment_id);
-- what was asked for a payment with a selection: the selection and the remainder choices as given (the replay check and the audit read it)
create table public.biz_payment_requests (
  payment_id uuid primary key references public.biz_resident_payments (id) on delete restrict,
  apartment_id uuid not null,
  selection jsonb not null,
  remainder jsonb,
  outcome jsonb not null,
  created_at timestamptz not null default now()
);
do $$
declare t text;
begin
  foreach t in array array['biz_adjustment_allocations', 'biz_payment_remainders', 'biz_payment_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.biz_i_forbid_change()', t || '_immutable', t);
  end loop;
end $$;

-- ═══ 3. Helpers ═══
create function public.biz_i_adj_paid(p_adjustment uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(case a.kind when 'allocate' then a.amount else -a.amount end) from public.biz_adjustment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id
                    where a.adjustment_id = p_adjustment and rp.status = 'posted'), 0)
$$;
create function public.biz_i_adj_open(p_adjustment uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select case when x.direction = 'charge' then x.amount - public.biz_i_adj_paid(x.id) else 0 end from public.biz_maint_adjustments x where x.id = p_adjustment
$$;
create function public.biz_i_adj_pair(p_payment uuid, p_adjustment uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(case kind when 'allocate' then amount else -amount end) from public.biz_adjustment_allocations where payment_id = p_payment and adjustment_id = p_adjustment), 0)
$$;
create function public.biz_i_unapplied_held(p_payment uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(case kind when 'hold' then amount else -amount end) from public.biz_payment_remainders where payment_id = p_payment), 0)
$$;
-- allocated = bills + charge adjustments + late charges + the unapplied money it still holds; "amount minus allocated" is the advance part
create or replace function public.biz_i_payment_allocated(p_payment uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(amount) from public.biz_payment_allocations where payment_id = p_payment), 0)
       + coalesce((select sum(case kind when 'allocate' then amount else -amount end) from public.biz_allocation_events where payment_id = p_payment), 0)
       + coalesce((select sum(amount) from public.biz_late_charge_allocations where payment_id = p_payment), 0)   -- 7f
       + coalesce((select sum(case kind when 'allocate' then amount else -amount end) from public.biz_adjustment_allocations where payment_id = p_payment), 0)   -- 7g
       + public.biz_i_unapplied_held(p_payment)   -- 7g
$$;

-- bills oldest first, then charge adjustments oldest first, then late charges oldest first
create or replace function public.biz_i_allocate(p_apartment uuid, p_payment uuid, p_flat uuid, p_amount numeric) returns numeric language plpgsql security definer set search_path = '' as $$
declare v_left numeric := public.biz_i_allocate_principal(p_apartment, p_payment, p_flat, p_amount, 'auto', 'automatic', null);
begin
  return public.biz_i_allocate_late(p_apartment, p_payment, p_flat, v_left);
end $$;
create function public.biz_i_allocate_principal(p_apartment uuid, p_payment uuid, p_flat uuid, p_amount numeric, p_batch text, p_mode text, p_reason text) returns numeric language plpgsql security definer set search_path = '' as $$
declare b record; v_left numeric := p_amount; v_take numeric;
begin
  for b in select bl.id, bl.total - public.biz_i_bill_paid(bl.id) as outstanding
             from public.biz_maint_bills bl join public.biz_maint_periods pr on pr.id = bl.period_id
            where bl.apartment_id = p_apartment and bl.flat_id = p_flat and bl.status = 'published' order by pr.month, pr.seq, bl.id loop
    exit when v_left <= 0;
    continue when b.outstanding <= 0;
    v_take := least(v_left, b.outstanding);
    if p_mode = 'automatic' then insert into public.biz_payment_allocations (apartment_id, payment_id, bill_id, amount) values (p_apartment, p_payment, b.id, v_take);
    else insert into public.biz_allocation_events (apartment_id, payment_id, bill_id, kind, mode, amount, reason, batch_key, created_by) values (p_apartment, p_payment, b.id, 'allocate', 'explicit', v_take, p_reason, p_batch, auth.uid()); end if;
    v_left := v_left - v_take;
  end loop;
  for b in select x.id, public.biz_i_adj_open(x.id) as outstanding from public.biz_maint_adjustments x join public.biz_maint_periods pr on pr.id = x.period_id
            where x.apartment_id = p_apartment and x.flat_id = p_flat and x.direction = 'charge' order by pr.month, pr.seq, x.created_at, x.id loop
    exit when v_left <= 0;
    continue when b.outstanding <= 0;
    v_take := least(v_left, b.outstanding);
    insert into public.biz_adjustment_allocations (apartment_id, payment_id, adjustment_id, kind, mode, amount, reason, batch_key, created_by) values (p_apartment, p_payment, b.id, 'allocate', p_mode, v_take, p_reason, p_batch, auth.uid());
    v_left := v_left - v_take;
  end loop;
  return v_left;
end $$;
create function public.biz_i_allocate_late(p_apartment uuid, p_payment uuid, p_flat uuid, p_amount numeric) returns numeric language plpgsql security definer set search_path = '' as $$
declare b record; v_left numeric := p_amount; v_take numeric;
begin
  for b in select lc.id, public.biz_i_late_open(lc.id) as outstanding from public.biz_late_charges lc where lc.apartment_id = p_apartment and lc.flat_id = p_flat order by lc.assessment_date, lc.id loop
    exit when v_left <= 0;
    continue when b.outstanding <= 0;
    v_take := least(v_left, b.outstanding);
    insert into public.biz_late_charge_allocations (apartment_id, payment_id, charge_id, amount) values (p_apartment, p_payment, b.id, v_take);
    v_left := v_left - v_take;
  end loop;
  return v_left;
end $$;

-- a selection: [{"bill": id, "amount": n} | {"adjustment": id, "amount": n} | {"late_charge": id, "amount": n}, ...]; each target once, of this flat, never more than it still owes
create or replace function public.biz_i_validate_selection(p_apartment uuid, p_flat uuid, p_selection jsonb, p_digits integer) returns numeric language plpgsql stable security definer set search_path = '' as $$
declare x jsonb; v_sum numeric := 0; v_amt numeric; v_id uuid; v_kind text; b public.biz_maint_bills; a public.biz_maint_adjustments; lc public.biz_late_charges; seen text[] := '{}';
begin
  if jsonb_typeof(p_selection) <> 'array' then raise exception 'allocations must be an array' using errcode = '22023'; end if;
  for x in select value from jsonb_array_elements(p_selection) loop
    if jsonb_typeof(x) <> 'object' then raise exception 'each allocation must be an object' using errcode = '22023'; end if;
    if (x ? 'bill')::int + (x ? 'adjustment')::int + (x ? 'late_charge')::int <> 1 then raise exception 'each allocation names exactly one bill, adjustment or late charge' using errcode = '22023'; end if;
    v_kind := case when x ? 'bill' then 'bill' when x ? 'adjustment' then 'adjustment' else 'late_charge' end;
    v_id := (x->>v_kind)::uuid; v_amt := (x->>'amount')::numeric
    ; if v_id is null or v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, p_digits) then raise exception 'each allocation needs a bill and a positive amount within the currency decimals' using errcode = '22023'; end if;
    if (v_kind || v_id::text) = any (seen) then raise exception 'a bill may appear once per request' using errcode = '22023'; end if; seen := seen || (v_kind || v_id::text);
    if v_kind = 'bill' then
      select * into b from public.biz_maint_bills where id = v_id and apartment_id = p_apartment;
      if b.id is null or b.flat_id <> p_flat then raise exception 'a selected bill does not belong to this flat' using errcode = '22023'; end if;
      if b.status <> 'published' then raise exception 'only a published bill can receive a payment' using errcode = '55000'; end if;
      if v_amt > b.total - public.biz_i_bill_paid(b.id) then raise exception 'an allocation exceeds what the bill still owes' using errcode = '23514'; end if;
    elsif v_kind = 'adjustment' then
      select * into a from public.biz_maint_adjustments where id = v_id and apartment_id = p_apartment;
      if a.id is null or a.flat_id is distinct from p_flat then raise exception 'a selected adjustment does not belong to this flat' using errcode = '22023'; end if;
      if a.direction <> 'charge' then raise exception 'only a charge adjustment can receive a payment (a credit already reduces what the flat owes)' using errcode = '22023'; end if;
      if v_amt > public.biz_i_adj_open(a.id) then raise exception 'an allocation exceeds what the adjustment still owes' using errcode = '23514'; end if;
    else
      select * into lc from public.biz_late_charges where id = v_id and apartment_id = p_apartment;
      if lc.id is null or lc.flat_id <> p_flat then raise exception 'a selected late charge does not belong to this flat' using errcode = '22023'; end if;
      if v_amt > public.biz_i_late_open(lc.id) then raise exception 'an allocation exceeds what the late charge still owes' using errcode = '23514'; end if;
    end if;
    v_sum := v_sum + v_amt;
  end loop;
  return v_sum;
end $$;
-- records a validated selection against a payment (bills in the allocation events, adjustments and late charges in their own tables)
create function public.biz_i_record_selection(p_apartment uuid, p_payment uuid, p_selection jsonb, p_mode text, p_batch text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare x jsonb;
begin
  for x in select value from jsonb_array_elements(coalesce(p_selection, '[]'::jsonb)) loop
    if x ? 'bill' then
      insert into public.biz_allocation_events (apartment_id, payment_id, bill_id, kind, mode, amount, reason, batch_key, created_by)
      values (p_apartment, p_payment, (x->>'bill')::uuid, 'allocate', case when p_mode = 'reallocation' then 'reallocation' else 'explicit' end, (x->>'amount')::numeric, p_reason, p_batch, auth.uid());
    elsif x ? 'adjustment' then
      insert into public.biz_adjustment_allocations (apartment_id, payment_id, adjustment_id, kind, mode, amount, reason, batch_key, created_by)
      values (p_apartment, p_payment, (x->>'adjustment')::uuid, 'allocate', p_mode, (x->>'amount')::numeric, p_reason, p_batch, auth.uid());
    else
      insert into public.biz_late_charge_allocations (apartment_id, payment_id, charge_id, amount) values (p_apartment, p_payment, (x->>'late_charge')::uuid, (x->>'amount')::numeric);
    end if;
  end loop;
end $$;
-- what a flat owes apart from a selection: principal (bills and charge adjustments) and late charges
create function public.biz_i_flat_open(p_apartment uuid, p_flat uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'bills', coalesce((select sum(b.total - public.biz_i_bill_paid(b.id)) from public.biz_maint_bills b where b.apartment_id = p_apartment and b.flat_id = p_flat and b.status = 'published'), 0),
    'adjustments', coalesce((select sum(public.biz_i_adj_open(x.id)) from public.biz_maint_adjustments x where x.apartment_id = p_apartment and x.flat_id = p_flat and x.direction = 'charge'), 0),
    'late_charges', coalesce((select sum(public.biz_i_late_open(c.id)) from public.biz_late_charges c where c.apartment_id = p_apartment and c.flat_id = p_flat), 0))
$$;
-- how a remainder would be split by the given choices (amounts only; nothing is written)
create function public.biz_i_remainder_plan(p_apartment uuid, p_flat uuid, p_selection jsonb, p_remainder numeric, p_choices jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o jsonb := public.biz_i_flat_open(p_apartment, p_flat); v_left numeric := p_remainder; v_prin numeric; v_late numeric; v_c text; i int := 0; n int;
        r jsonb := jsonb_build_object('other_dues', 0, 'late_charges', 0, 'advance', 0, 'unapplied', 0); seen text[] := '{}';
begin
  v_prin := (o->>'bills')::numeric + (o->>'adjustments')::numeric - coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(p_selection) x where x ? 'bill' or x ? 'adjustment'), 0);
  v_late := (o->>'late_charges')::numeric - coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(p_selection) x where x ? 'late_charge'), 0);
  if p_choices is null or jsonb_typeof(p_choices) <> 'array' then raise exception 'the remainder choices must be a list' using errcode = '22023'; end if;
  n := jsonb_array_length(p_choices);
  for v_c in select value #>> '{}' from jsonb_array_elements(p_choices) loop
    i := i + 1;
    if v_c is null or v_c not in ('other_dues', 'late_charges', 'advance', 'unapplied') then raise exception 'a remainder choice must be other_dues, late_charges, advance or unapplied' using errcode = '22023'; end if;
    if v_c = any (seen) then raise exception 'a remainder choice may appear once' using errcode = '22023'; end if; seen := seen || v_c;
    if v_c in ('advance', 'unapplied') and i <> n then raise exception '% takes everything left, so it can only be the last choice', v_c using errcode = '22023'; end if;
    if v_c = 'other_dues' then r := r || jsonb_build_object('other_dues', least(v_left, greatest(v_prin, 0))); v_left := v_left - least(v_left, greatest(v_prin, 0));
    elsif v_c = 'late_charges' then r := r || jsonb_build_object('late_charges', least(v_left, greatest(v_late, 0))); v_left := v_left - least(v_left, greatest(v_late, 0));
    else r := r || jsonb_build_object(v_c, v_left); v_left := 0; end if;
  end loop;
  return r || jsonb_build_object('left', v_left);
end $$;

-- ═══ 4. Preview (nothing is written) ═══
create function public.biz_preview_payment_remainder(p_apartment uuid, p_flat uuid, p_amount numeric, p_allocations jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_digits int; v_sel numeric; v_rem numeric; o jsonb; v_prin numeric; v_late numeric; rec jsonb := '[]'::jsonb; v_late_on boolean; v_adv_policy boolean; v_why text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be positive' using errcode = '22023'; end if;
  v_digits := public.biz_i_digits(p_apartment, current_date);
  v_sel := public.biz_i_validate_selection(p_apartment, p_flat, coalesce(p_allocations, '[]'::jsonb), v_digits);
  if v_sel > p_amount then raise exception 'the selected allocations (%) exceed the payment (%)', v_sel, p_amount using errcode = '23514'; end if;
  v_rem := p_amount - v_sel; o := public.biz_i_flat_open(p_apartment, p_flat);
  v_prin := greatest((o->>'bills')::numeric + (o->>'adjustments')::numeric - coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) x where x ? 'bill' or x ? 'adjustment'), 0), 0);
  v_late := greatest((o->>'late_charges')::numeric - coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) x where x ? 'late_charge'), 0), 0);
  v_late_on := exists (select 1 from public.biz_late_charge_policies q where q.apartment_id = p_apartment and q.status = 'active' and q.enabled);
  v_adv_policy := (public.biz_i_adjustment_policy(p_apartment, date_trunc('month', current_date)::date)).id is not null;
  if v_rem > 0 then
    if v_prin > 0 then rec := rec || '["other_dues"]'::jsonb; end if;
    if v_late > 0 and v_late_on and v_rem > v_prin then rec := rec || '["late_charges"]'::jsonb; end if;
    if v_rem > v_prin + (case when v_late_on then v_late else 0 end) then rec := rec || to_jsonb(case when v_adv_policy then 'advance' else 'unapplied' end); end if;
    v_why := case when v_prin > 0 then 'Other unpaid dues are settled first (principal before late charges). ' else '' end
          || case when v_late > 0 and v_late_on and v_rem > v_prin then 'Late charges are in use and some are unpaid. ' else '' end
          || case when v_rem > v_prin + case when v_late_on then v_late else 0 end then case when v_adv_policy then 'The apartment applies advances to new bills automatically, so the rest is kept as advance.' else 'The apartment does not apply advances automatically, so the rest is held as unapplied money for a later decision.' end else '' end;
  end if;
  return jsonb_build_object('amount', p_amount, 'selected', v_sel, 'remainder', v_rem, 'other_dues_open', v_prin, 'late_charges_open', v_late, 'late_charges_in_use', v_late_on,
    'advance_now', -public.biz_i_balance(p_apartment, p_flat, 'RESIDENT_ADVANCE'), 'unapplied_now', -public.biz_i_balance(p_apartment, p_flat, 'RESIDENT_UNAPPLIED'),
    'options', case when v_rem > 0 then jsonb_build_object(
       'other_dues', public.biz_i_remainder_plan(p_apartment, p_flat, coalesce(p_allocations, '[]'::jsonb), v_rem, '["other_dues"]'),
       'late_charges', public.biz_i_remainder_plan(p_apartment, p_flat, coalesce(p_allocations, '[]'::jsonb), v_rem, '["late_charges"]'),
       'advance', public.biz_i_remainder_plan(p_apartment, p_flat, coalesce(p_allocations, '[]'::jsonb), v_rem, '["advance"]'),
       'unapplied', public.biz_i_remainder_plan(p_apartment, p_flat, coalesce(p_allocations, '[]'::jsonb), v_rem, '["unapplied"]'),
       'recommended', public.biz_i_remainder_plan(p_apartment, p_flat, coalesce(p_allocations, '[]'::jsonb), v_rem, rec)) else '{}'::jsonb end,
    'recommended', rec, 'why', coalesce(v_why, ''));
end $$;

-- ═══ 5. Recording a payment with a selection ═══
drop function public.biz_record_resident_payment_v2(uuid, text, date, uuid, numeric, text, text, text, text, jsonb);
create function public.biz_record_resident_payment_v2(p_apartment uuid, p_key text, p_date date, p_flat uuid, p_amount numeric, p_into text, p_method text, p_confirmation text,
    p_reference text default null, p_allocations jsonb default null, p_remainder text[] default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old public.biz_resident_payments; q public.biz_payment_requests; v_id uuid; v_sel numeric; v_rem numeric; v_digits int; plan jsonb; v_left numeric; v_recv numeric; r jsonb; v_entries jsonb; v_out jsonb;
begin
  if p_allocations is null then return public.biz_record_resident_payment(p_apartment, p_key, p_date, p_flat, p_amount, p_into, p_method, p_confirmation, p_reference); end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_into not in ('BANK', 'CASH') then raise exception 'payments go into BANK or CASH' using errcode = '22023'; end if;
  if p_method not in ('bank_transfer', 'cash', 'cheque', 'upi', 'other') then raise exception 'unsupported payment method' using errcode = '22023'; end if;
  if p_confirmation not in ('manager_confirmed_bank_statement', 'manager_confirmed_cash_receipt', 'manager_confirmed_cheque_cleared') then raise exception 'a payment is recorded only after a manager has confirmed it against a bank statement, a cash receipt or a cleared cheque' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be positive' using errcode = '22023'; end if;
  select * into v_old from public.biz_resident_payments where apartment_id = p_apartment and idem_key = p_key;
  if v_old.id is not null then
    select * into q from public.biz_payment_requests where payment_id = v_old.id;
    if v_old.flat_id = p_flat and v_old.amount = p_amount and v_old.paid_date = p_date and q.payment_id is not null and q.selection = p_allocations and q.remainder is not distinct from to_jsonb(p_remainder)
      then return q.outcome || jsonb_build_object('replayed', true); end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  if not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  v_digits := public.biz_i_digits(p_apartment, p_date);
  v_sel := public.biz_i_validate_selection(p_apartment, p_flat, p_allocations, v_digits);
  if v_sel > p_amount then raise exception 'the selected allocations (%) exceed the payment (%)', v_sel, p_amount using errcode = '23514'; end if;
  v_rem := p_amount - v_sel;
  if v_rem > 0 and (p_remainder is null or cardinality(p_remainder) = 0) then
    raise exception 'this payment is % more than the dues selected: choose what happens to the remainder (other_dues, late_charges, advance or unapplied); biz_preview_payment_remainder shows each option', v_rem using errcode = '22023';
  end if;
  plan := case when v_rem > 0 then public.biz_i_remainder_plan(p_apartment, p_flat, p_allocations, v_rem, to_jsonb(p_remainder))
               else jsonb_build_object('other_dues', 0, 'late_charges', 0, 'advance', 0, 'unapplied', 0, 'left', 0) end;
  if (plan->>'left')::numeric > 0 then raise exception '% would be left after the choices made: end the choices with advance or unapplied', plan->>'left' using errcode = '23514'; end if;
  v_recv := v_sel + (plan->>'other_dues')::numeric + (plan->>'late_charges')::numeric;
  v_entries := jsonb_build_array(jsonb_build_object('account', p_into, 'side', 'debit', 'amount', p_amount));
  if v_recv > 0 then v_entries := v_entries || jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'credit', 'amount', v_recv, 'flat', p_flat); end if;
  if (plan->>'advance')::numeric > 0 then v_entries := v_entries || jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'credit', 'amount', (plan->>'advance')::numeric, 'flat', p_flat); end if;
  if (plan->>'unapplied')::numeric > 0 then v_entries := v_entries || jsonb_build_object('account', 'RESIDENT_UNAPPLIED', 'side', 'credit', 'amount', (plan->>'unapplied')::numeric, 'flat', p_flat); end if;
  r := public.fnd_post_transaction(p_apartment, 'biz:pay:' || p_key, p_date, 'resident_payment', 'Resident payment', 'resident_payment', null, v_entries);
  insert into public.biz_resident_payments (apartment_id, flat_id, amount, paid_date, method, confirmation, reference, txn_id, idem_key, unallocated, recorded_by)
  values (p_apartment, p_flat, p_amount, p_date, p_method, p_confirmation, p_reference, (r->>'txn_id')::uuid, p_key, p_amount - v_recv, auth.uid()) returning id into v_id;
  perform public.biz_i_record_selection(p_apartment, v_id, p_allocations, 'explicit', 'pay:' || p_key, null);
  if (plan->>'other_dues')::numeric > 0 then
    v_left := public.biz_i_allocate_principal(p_apartment, v_id, p_flat, (plan->>'other_dues')::numeric, 'payrest:' || p_key, 'explicit', 'remainder: other dues');
    if v_left <> 0 then raise exception 'the other dues changed while recording; try again' using errcode = '40001'; end if;
  end if;
  if (plan->>'late_charges')::numeric > 0 then
    v_left := public.biz_i_allocate_late(p_apartment, v_id, p_flat, (plan->>'late_charges')::numeric);
    if v_left <> 0 then raise exception 'the late charges changed while recording; try again' using errcode = '40001'; end if;
  end if;
  if (plan->>'unapplied')::numeric > 0 then
    insert into public.biz_payment_remainders (apartment_id, payment_id, kind, amount, reason, batch_key, txn_id, created_by) values (p_apartment, v_id, 'hold', (plan->>'unapplied')::numeric, 'remainder held as unapplied money', 'pay:' || p_key, (r->>'txn_id')::uuid, auth.uid());
  end if;
  v_out := jsonb_build_object('payment_id', v_id, 'txn_id', r->>'txn_id', 'allocated', v_sel, 'remainder', v_rem, 'to_other_dues', (plan->>'other_dues')::numeric, 'to_late_charges', (plan->>'late_charges')::numeric,
                              'to_advance', (plan->>'advance')::numeric, 'unapplied', (plan->>'unapplied')::numeric, 'unallocated', (plan->>'advance')::numeric + (plan->>'unapplied')::numeric, 'replayed', false);
  insert into public.biz_payment_requests (payment_id, apartment_id, selection, remainder, outcome) values (v_id, p_apartment, p_allocations, to_jsonb(p_remainder), v_out - 'replayed');
  perform public.fnd_audit(p_apartment, 'resident_payment_recorded', 'resident_payment', v_id::text, jsonb_build_object('flat', p_flat, 'amount', p_amount, 'mode', 'explicit', 'allocated', v_sel, 'remainder_choices', to_jsonb(p_remainder), 'remainder', plan));
  return v_out;
end $$;

-- an automatic payment allocates only what the ledger applies to the receivable (the flat's net due, after any credit adjustment); the rest is advance, as posted.
-- Before 7g a credit adjustment lowered the ledger due but not the itemised dues, so a payment that cleared the flat allocated more than the ledger applied.
select pg_temp.swap('public.biz_record_resident_payment(uuid,text,date,uuid,numeric,text,text,text,text)'::regprocedure, 'declare v_old public.biz_resident_payments; r jsonb; v_id uuid; v_left numeric;',
  'declare v_old public.biz_resident_payments; r jsonb; v_id uuid; v_left numeric; v_apply numeric;');
select pg_temp.swap('public.biz_record_resident_payment(uuid,text,date,uuid,numeric,text,text,text,text)'::regprocedure, '  r := public.fnd_post_resident_payment(',
  '  v_apply := least(p_amount, greatest(public.biz_i_balance(p_apartment, p_flat, ''MAINT_RECEIVABLE''), 0));   -- 7g: the part the ledger applies to the receivable
  r := public.fnd_post_resident_payment(');
select pg_temp.swap('public.biz_record_resident_payment(uuid,text,date,uuid,numeric,text,text,text,text)'::regprocedure, 'v_left := public.biz_i_allocate(p_apartment, v_id, p_flat, p_amount);',
  'v_left := public.biz_i_allocate(p_apartment, v_id, p_flat, v_apply) + (p_amount - v_apply);');

-- ═══ 6. Applying unapplied money later ═══
create function public.biz_apply_unapplied_money(p_payment uuid, p_key text, p_allocations jsonb, p_to_advance numeric, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_resident_payments; v_digits int; v_sel numeric := 0; v_adv numeric := coalesce(p_to_advance, 0); v_held numeric; r jsonb; v_entries jsonb;
begin
  select * into p from public.biz_resident_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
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
end $$;

-- ═══ 7. Reallocation: bills and charge adjustments, allocate and release (late-charge allocations carry no batch, so they are not reallocated) ═══
create or replace function public.biz_reallocate_payment(p_payment uuid, p_key text, p_release jsonb, p_allocate jsonb, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_resident_payments; x jsonb; v_digits int; v_rel numeric := 0; v_all numeric := 0; v_amt numeric; v_id uuid; v_free numeric; v_net numeric; v_adv numeric; r jsonb;
begin
  select * into p from public.biz_resident_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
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
end $$;

-- ═══ 8. Reversal also reverses every later move of the payment's unapplied money ═══
select pg_temp.swap('public.biz_i_reverse_resident_payment_exec(uuid,text,text,date)'::regprocedure, 'declare p public.biz_resident_payments; r jsonb;', 'declare p public.biz_resident_payments; r jsonb; mv record;');
select pg_temp.swap('public.biz_i_reverse_resident_payment_exec(uuid,text,text,date)'::regprocedure,
  'r := public.fnd_post_reversal(p.apartment_id, ''biz:payrev:'' || p_key, p.txn_id, p_date, p_reason);',
  'r := public.fnd_post_reversal(p.apartment_id, ''biz:payrev:'' || p_key, p.txn_id, p_date, p_reason);
  -- 7g: the later moves of its unapplied money are reversed too, so nothing of the payment is left in the receivable, the advance or the unapplied money
  for mv in select distinct m.txn_id from public.biz_payment_remainders m where m.payment_id = p.id and m.kind in (''apply'', ''to_advance'') loop
    perform public.fnd_post_reversal(p.apartment_id, ''biz:payrev:'' || p_key || '':'' || mv.txn_id::text, mv.txn_id, p_date, p_reason);
  end loop;');

-- ═══ 9. Views (each runs as its owner behind security_barrier and filters by who is asking; clients may only read). Sums are written out, not taken from the
--     internal helpers: a function called in a view is checked against the person reading, and the helpers are closed to clients. ═══
create view public.biz_v_manual_adjustments with (security_barrier = true) as
  select x.id as adjustment_id, x.apartment_id, x.flat_id, (select f.flat_no from public.living_flats f where f.id = x.flat_id) as flat_no, x.period_id, coalesce(p.billing_month, p.month) as month,
         x.direction, x.amount, case when x.direction = 'charge' then (select coalesce(sum(case a.kind when 'allocate' then a.amount else -a.amount end), 0) from public.biz_adjustment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.adjustment_id = x.id and rp.status = 'posted') else 0 end as settled, case when x.direction = 'charge' then x.amount - (select coalesce(sum(case a.kind when 'allocate' then a.amount else -a.amount end), 0) from public.biz_adjustment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.adjustment_id = x.id and rp.status = 'posted') else 0 end as outstanding,
         x.reason, x.created_at, x.txn_id
    from public.biz_maint_adjustments x join public.biz_maint_periods p on p.id = x.period_id
   where public.fnd_is_manager(x.apartment_id) or x.flat_id in (select public.fnd_my_flat_ids(x.apartment_id));
-- every settlement of every payment, with what the target still owes now
create view public.biz_v_payment_settlements with (security_barrier = true) as
  with s as (
    select a.payment_id, 'bill'::text as target_kind, a.bill_id as target_id, a.amount, 'automatic'::text as mode, null::text as batch_key, null::timestamptz as at from public.biz_payment_allocations a
    union all select e.payment_id, 'bill', e.bill_id, case e.kind when 'allocate' then e.amount else -e.amount end, e.mode, e.batch_key, e.created_at from public.biz_allocation_events e
    union all select a.payment_id, 'adjustment', a.adjustment_id, case a.kind when 'allocate' then a.amount else -a.amount end, a.mode, a.batch_key, a.created_at from public.biz_adjustment_allocations a
    union all select a.payment_id, 'late_charge', a.charge_id, a.amount, 'automatic', null, a.created_at from public.biz_late_charge_allocations a
    union all select m.payment_id, 'unapplied', null, case m.kind when 'hold' then m.amount else -m.amount end, m.kind, m.batch_key, m.created_at from public.biz_payment_remainders m)
  select rp.id as payment_id, rp.apartment_id, rp.flat_id, (select f.flat_no from public.living_flats f where f.id = rp.flat_id) as flat_no, rp.paid_date, rp.amount as payment_amount, rp.status as payment_status,
         (select r.receipt_no from public.biz_receipts r where r.payment_id = rp.id) as receipt_no,
         s.target_kind, s.target_id, s.amount, s.mode, s.batch_key, s.at,
         case s.target_kind when 'bill' then (select coalesce(pp.billing_month, pp.month) from public.biz_maint_bills b join public.biz_maint_periods pp on pp.id = b.period_id where b.id = s.target_id)
                            when 'adjustment' then (select coalesce(pp.billing_month, pp.month) from public.biz_maint_adjustments x join public.biz_maint_periods pp on pp.id = x.period_id where x.id = s.target_id)
                            when 'late_charge' then (select c.original_month from public.biz_late_charges c where c.id = s.target_id) end as target_month,
         case s.target_kind when 'bill' then (select b.total - (select coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = b.id and rp.status = 'posted'), 0) + coalesce((select sum(case e.kind when 'allocate' then e.amount else -e.amount end) from public.biz_allocation_events e join public.biz_resident_payments rp on rp.id = e.payment_id where e.bill_id = b.id and rp.status = 'posted'), 0)) from public.biz_maint_bills b where b.id = s.target_id)
                            when 'adjustment' then (select x.amount - (select coalesce(sum(case a.kind when 'allocate' then a.amount else -a.amount end), 0) from public.biz_adjustment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.adjustment_id = x.id and rp.status = 'posted') from public.biz_maint_adjustments x where x.id = s.target_id)
                            when 'late_charge' then (select c.amount - coalesce((select sum(a.amount) from public.biz_late_charge_adjustments a where a.charge_id = c.id), 0) - coalesce((select sum(a.amount) from public.biz_late_charge_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.charge_id = c.id and rp.status = 'posted'), 0) from public.biz_late_charges c where c.id = s.target_id) end as target_outstanding_now
    from s join public.biz_resident_payments rp on rp.id = s.payment_id
   where public.fnd_is_manager(rp.apartment_id) or rp.flat_id in (select public.fnd_my_flat_ids(rp.apartment_id));
create view public.biz_v_unapplied_money with (security_barrier = true) as
  select rp.id as payment_id, rp.apartment_id, rp.flat_id, (select f.flat_no from public.living_flats f where f.id = rp.flat_id) as flat_no, rp.paid_date, rp.amount, rp.status,
         coalesce(sum(m.amount) filter (where m.kind = 'hold'), 0) as held_at_receipt, coalesce(sum(m.amount) filter (where m.kind = 'apply'), 0) as applied_to_dues,
         coalesce(sum(m.amount) filter (where m.kind = 'to_advance'), 0) as moved_to_advance,
         case when rp.status = 'posted' then (select coalesce(sum(case m2.kind when 'hold' then m2.amount else -m2.amount end), 0) from public.biz_payment_remainders m2 where m2.payment_id = rp.id) else 0 end as unapplied_now
    from public.biz_resident_payments rp join public.biz_payment_remainders m on m.payment_id = rp.id
   where public.fnd_is_manager(rp.apartment_id) or rp.flat_id in (select public.fnd_my_flat_ids(rp.apartment_id))
   group by rp.id;
-- the resident money summary gains what the flat's charge adjustments still owe and the money it has paid that is not yet applied (two new columns at the end)
create or replace view public.biz_v_flat_money_summary with (security_barrier = true) as
  select fp.apartment_id, fp.flat_id, fp.flat_no,
         cur.month as current_month, coalesce(cur.billed, 0) as current_billed, coalesce(cur.paid, 0) as current_paid, coalesce(cur.outstanding, 0) as current_outstanding, cur.due_date as current_due_date,
         coalesce(prev.outstanding, 0) as previous_outstanding, coalesce(prev.bills, 0) as previous_bills_unpaid,
         fp.outstanding - coalesce(cur.outstanding, 0) - coalesce(prev.outstanding, 0) - coalesce(lc.outstanding, 0) as other_outstanding,
         fp.outstanding as total_outstanding,
         fp.payments_received as payments_confirmed, fp.advance_applied_to_bills, fp.reimbursement_applied_to_bills,
         fp.advance_balance as advance_available, fp.pending_reimbursement as owed_to_flat,
         coalesce(adj.credited, 0) as adjustments_credited, coalesce(adj.charged, 0) as adjustments_charged,
         (lc.n > 0 or exists (select 1 from public.biz_late_charge_policies q where q.apartment_id = fp.apartment_id and q.status = 'active' and q.enabled)) as late_charges_in_use, coalesce(lc.outstanding, 0) as late_charges,
         coalesce(dep.held, 0) as deposits_held, coalesce(dep.n, 0) as deposits,
         lp.paid_date as last_payment_date, lp.amount as last_payment_amount, lp.payment_id as last_payment_id, lp.receipt_no as last_receipt_no, lp.receipt_id as last_receipt_id,
         coalesce(od.n, 0) as overdue_bills,
         coalesce(ma.outstanding, 0) as adjustments_outstanding, coalesce(um.held, 0) as unapplied_money
    from public.biz_v_flat_position fp
    left join lateral (select d.billing_month as month, sum(d.total) as billed, sum(d.paid) as paid, sum(d.outstanding) as outstanding, max(d.due_date) as due_date from public.biz_v_bill_dues d
                        where d.flat_id = fp.flat_id and d.billing_month = (select max(x.billing_month) from public.biz_v_bill_dues x where x.flat_id = fp.flat_id) group by d.billing_month) cur on true
    left join lateral (select sum(d.outstanding) as outstanding, count(*) filter (where d.outstanding > 0) as bills from public.biz_v_bill_dues d where d.flat_id = fp.flat_id and d.billing_month < cur.month) prev on true
    left join lateral (select sum(l.amount) filter (where l.line_type = 'adjustment_credit') as credited, sum(l.amount) filter (where l.line_type = 'adjustment_debit') as charged from public.biz_v_flat_ledger l where l.flat_id = fp.flat_id and l.head = 'receivable') adj on true
    left join lateral (select sum(v.held) as held, count(*) filter (where v.held > 0) as n from public.biz_v_deposits v where v.flat_id = fp.flat_id) dep on true
    left join lateral (select p.id as payment_id, p.paid_date, p.amount, (select r.receipt_no from public.biz_receipts r where r.payment_id = p.id) as receipt_no, (select r.id from public.biz_receipts r where r.payment_id = p.id) as receipt_id from public.biz_resident_payments p
                        where p.flat_id = fp.flat_id and p.status = 'posted' and p.method not in ('advance', 'reimbursement_adjustment') order by p.paid_date desc, p.recorded_at desc limit 1) lp on true
    left join lateral (select count(*) as n from public.biz_v_bill_dues d where d.flat_id = fp.flat_id and d.due_status = 'overdue') od on true
    left join lateral (select count(*) as n, sum(c.outstanding) as outstanding from public.biz_v_late_charges c where c.flat_id = fp.flat_id) lc on true
    left join lateral (select sum(m.outstanding) as outstanding from public.biz_v_manual_adjustments m where m.flat_id = fp.flat_id) ma on true
    left join lateral (select sum(u.unapplied_now) as held from public.biz_v_unapplied_money u where u.flat_id = fp.flat_id) um on true;

drop function pg_temp.swap(regprocedure, text, text);

-- ═══ 10. Privileges ═══
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
      'biz_i_adj_paid', 'biz_i_adj_open', 'biz_i_adj_pair', 'biz_i_unapplied_held', 'biz_i_payment_allocated', 'biz_i_allocate', 'biz_i_allocate_principal', 'biz_i_allocate_late',
      'biz_i_validate_selection', 'biz_i_record_selection', 'biz_i_flat_open', 'biz_i_remainder_plan', 'biz_i_reverse_resident_payment_exec',
      'biz_preview_payment_remainder', 'biz_record_resident_payment_v2', 'biz_record_resident_payment', 'biz_apply_unapplied_money', 'biz_reallocate_payment') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  revoke all on public.biz_v_manual_adjustments, public.biz_v_payment_settlements, public.biz_v_unapplied_money from public, anon, authenticated;
  grant select on public.biz_v_manual_adjustments, public.biz_v_payment_settlements, public.biz_v_unapplied_money to authenticated;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
