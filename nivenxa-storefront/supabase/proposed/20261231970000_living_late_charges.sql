-- NIVENXA LIVING: LATE-PAYMENT CHARGES (package 7f, v1). PROPOSED, NOT APPLIED to any database. Applied AFTER 7e. It edits no earlier file.
-- Owner decisions L1-L17 of 14 Dec 2026 (proposed by the owner, "subject to owner confirmation"; the feature is OFF until an apartment approves a policy).
-- DEFINITIONS
--   Policy: per apartment, effective from a month, approved like every structural setting (a second approver unless one person may approve everything). No default rate:
--     fixed amount or percentage, one-time or monthly, grace 0 to 60 days (L10), a cumulative cap per bill that is REQUIRED for monthly charges (L12), maintenance only unless
--     the policy includes water and/or shared-cost instalments (L4). A new policy applies only to bills whose own month is on or after its start (never retrospective).
--     The terms come from the policy in force for the bill's own month; a charge is made only while the policy in force on the assessment date is switched on, so switching
--     it off stops future charges and keeps posted ones (L6).
--   Original bill month: the month of the bill. Assessment k (1, 2, ...): on the effective due date (the per-flat extension if any, else the period's due date) plus the grace
--     days, plus (k - 1) calendar months. One-time policies have only k = 1. The assessment month is the month of that date. One charge per (bill, k): unique in the table and
--     in the ledger key 'biz:late:<bill>:<k>' (database-level idempotency).
--   Eligible principal of a bill on an assessment date: its eligible components minus what posted payments dated on or before that date hold against the bill, payments being
--     taken by the bill's components in the order maintenance, water, shared-cost instalments (L9). Late charges are never part of a principal (no compounding).
--     Then (L11) the flat's advance and reimbursements set to "adjust against bills" are deducted, oldest bill first; then open disputed amounts and, when water is included,
--     water made uncertain by an open meter fault (the flat's own meter: its water bills; a common or source meter: the common-water share of maintenance bills) are left
--     out and listed for review (L15); maintenance is never left out because of a meter fault. Opening dues brought in at the move are not bills and are
--     never charged (L3). Amount: fixed, or the percentage of the principal rounded to the paisa (L5); never more than the cap minus what is already charged net on that bill.
--   Missed runs (L16): only the latest assessment due by the chosen date is proposed; earlier ones are not made up.
--   Review (L1): the system prepares proposals; nothing is posted until a manager posts them; every proposal is recalculated when posted and becomes stale if anything changed.
--   Posting: Dr maintenance receivable (flat), Cr LATE_CHARGE_INCOME (its own report line, L7); the resident is told in the app (L8).
--   Payments: bills first, then late charges, oldest first (L17). Waiver (excused) and reversal (was wrong) are separate, need reasons, follow the approval rule and
--     thresholds (L2, L13, package 7d) and post compensating entries (waiver: Dr LATE_CHARGE_WAIVED; reversal: Dr LATE_CHARGE_INCOME). A backdated payment or a later
--     extension can make a posted charge too high: biz_late_charge_corrections lists the excess, which is removed by a reversal of that amount, never by editing (L14).
-- KNOWN LIMIT: a payment recorded with EXPLICIT bill selection keeps any remainder unallocated (existing behaviour); it is not applied to late charges.
do $$
begin
  if to_regclass('public.biz_bill_adjustments') is null then raise exception 'package 7e must be applied first'; end if;
  if to_regclass('public.biz_late_charges') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare f text := pg_get_functiondef(p_fn);
begin
  if (length(f) - length(replace(f, p_old, ''))) <> length(p_old) then raise exception '% is not the expected version (%)', p_fn, left(p_old, 60); end if;
  execute replace(f, p_old, p_new);
end $$;

-- ═══ 1. Ledger: kind and accounts ═══
do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.fnd_ledger_transactions'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%''advance_transfer''%';
  if c is null then raise exception 'the ledger kinds constraint was not found'; end if;
  execute format('alter table public.fnd_ledger_transactions drop constraint %I', c);
end $$;
alter table public.fnd_ledger_transactions add constraint fnd_ledger_transactions_kind_check check (kind in ('opening', 'expense_recognition', 'expense_payment', 'capital_expenditure', 'prepaid_payment', 'prepaid_release', 'bill_publication', 'recovery_billing', 'resident_payment',
  'advance_application', 'reimbursement', 'transfer', 'adjustment', 'reversal', 'refund', 'other_income', 'deposit', 'advance_transfer', 'late_charge'));
insert into public.fnd_ledger_accounts (apartment_id, code, name, type) select apartment_id, 'LATE_CHARGE_INCOME', 'Late charges', 'income' from public.fnd_ledger_accounts where code = 'BANK' on conflict (apartment_id, code) do nothing;
insert into public.fnd_ledger_accounts (apartment_id, code, name, type) select apartment_id, 'LATE_CHARGE_WAIVED', 'Late charges waived', 'income' from public.fnd_ledger_accounts where code = 'BANK' on conflict (apartment_id, code) do nothing;
select pg_temp.swap('public.fnd_init_apartment(uuid)'::regprocedure, '(''OTHER_INCOME'', ''Other income'', ''income''),',
  '(''OTHER_INCOME'', ''Other income'', ''income''), (''LATE_CHARGE_INCOME'', ''Late charges'', ''income''), (''LATE_CHARGE_WAIVED'', ''Late charges waived'', ''income''),');

-- ═══ 2. Tables ═══
create table public.biz_late_charge_policies (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  enabled boolean not null,
  charge_type text check (charge_type in ('fixed', 'percentage')),
  rate numeric(20, 4) check (rate > 0),
  frequency text check (frequency in ('one_time', 'monthly')),
  grace_days int check (grace_days between 0 and 60),
  cap numeric(20, 3) check (cap > 0),
  include_water boolean not null default false, include_instalments boolean not null default false,
  reason text not null check (length(trim(reason)) between 5 and 300),
  status text not null default 'waiting' check (status in ('waiting', 'active', 'rejected', 'withdrawn', 'stale')),
  proposed_by uuid not null, proposed_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text, self_approved boolean not null default false,
  check (not enabled or (charge_type is not null and rate is not null and frequency is not null and grace_days is not null)),
  check (not enabled or frequency <> 'monthly' or cap is not null),
  check (charge_type is distinct from 'percentage' or rate <= 100),
  check ((status = 'waiting') = (decided_at is null)),
  check (status <> 'active' or self_approved or decided_by <> proposed_by),
  check (status <> 'rejected' or decided_by <> proposed_by)
);
create unique index biz_late_charge_policies_one_active on public.biz_late_charge_policies (apartment_id, effective_from) where status = 'active';
create unique index biz_late_charge_policies_one_waiting on public.biz_late_charge_policies (apartment_id) where status = 'waiting';

create table public.biz_bill_disputes (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null, bill_id uuid not null, flat_id uuid not null,
  amount numeric(20, 3) check (amount > 0),        -- null: the whole bill
  reason text not null check (length(trim(reason)) between 5 and 500),
  status text not null default 'open' check (status in ('open', 'resolved')),
  raised_by uuid not null, raised_at timestamptz not null default now(),
  resolved_by uuid, resolved_at timestamptz, resolution text,
  foreign key (bill_id, apartment_id) references public.biz_maint_bills (id, apartment_id) on delete restrict,
  check ((status = 'open') = (resolved_at is null)),
  check (status <> 'resolved' or length(trim(resolution)) >= 5)
);
create index biz_bill_disputes_bill on public.biz_bill_disputes (bill_id) where status = 'open';

create table public.biz_late_charge_batches (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  as_of date not null, prepared_by uuid not null, prepared_at timestamptz not null default now()
);
create table public.biz_late_charge_proposals (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.biz_late_charge_batches (id) on delete restrict,
  apartment_id uuid not null, flat_id uuid not null, bill_id uuid not null references public.biz_maint_bills (id) on delete restrict,
  original_month date not null, assessment_no int not null check (assessment_no >= 1), assessment_date date not null, assessment_month date not null,
  principal_before numeric(20, 3) not null, credits numeric(20, 3) not null, disputed numeric(20, 3) not null, fault_excluded numeric(20, 3) not null,
  principal numeric(20, 3) not null, amount numeric(20, 3) not null check (amount >= 0),
  policy_id uuid not null references public.biz_late_charge_policies (id) on delete restrict, review_reason text,
  status text not null default 'proposed' check (status in ('proposed', 'posted', 'stale', 'nothing_due')),
  charge_id uuid, decided_at timestamptz
);
create index biz_late_charge_proposals_batch on public.biz_late_charge_proposals (batch_id);
create table public.biz_late_charges (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null, flat_id uuid not null,
  bill_id uuid not null references public.biz_maint_bills (id) on delete restrict,
  original_month date not null, assessment_no int not null, assessment_date date not null, assessment_month date not null,
  principal numeric(20, 3) not null check (principal > 0), amount numeric(20, 3) not null check (amount > 0),
  policy_id uuid not null references public.biz_late_charge_policies (id) on delete restrict,
  proposal_id uuid not null references public.biz_late_charge_proposals (id) on delete restrict,
  txn_id uuid not null, posted_by uuid not null, posted_at timestamptz not null default now(),
  unique (bill_id, assessment_no),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict
);
create index biz_late_charges_flat on public.biz_late_charges (apartment_id, flat_id, assessment_date);
create table public.biz_late_charge_adjustments (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null, charge_id uuid not null references public.biz_late_charges (id) on delete restrict,
  kind text not null check (kind in ('waiver', 'reversal')),
  amount numeric(20, 3) not null check (amount > 0), reason text not null check (length(trim(reason)) between 5 and 300),
  txn_id uuid not null, idem_key text not null unique, created_by uuid not null, created_at timestamptz not null default now()
);
create index biz_late_charge_adjustments_charge on public.biz_late_charge_adjustments (charge_id);
create table public.biz_late_charge_allocations (
  id bigint generated always as identity primary key,
  apartment_id uuid not null, payment_id uuid not null references public.biz_resident_payments (id) on delete restrict,
  charge_id uuid not null references public.biz_late_charges (id) on delete restrict,
  amount numeric(20, 3) not null check (amount > 0), created_at timestamptz not null default now()
);
create index biz_late_charge_allocations_charge on public.biz_late_charge_allocations (charge_id);
create index biz_late_charge_allocations_payment on public.biz_late_charge_allocations (payment_id);
do $$
declare t text;
begin
  foreach t in array array['biz_late_charge_policies', 'biz_bill_disputes', 'biz_late_charge_batches', 'biz_late_charge_proposals', 'biz_late_charges', 'biz_late_charge_adjustments', 'biz_late_charge_allocations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create trigger %I before delete on public.%I for each row execute function public.biz_i_forbid_change()', t || '_no_delete', t);
  end loop;
end $$;
create trigger biz_late_charges_immutable before update on public.biz_late_charges for each row execute function public.biz_i_forbid_change();
create trigger biz_late_charge_adjustments_immutable before update on public.biz_late_charge_adjustments for each row execute function public.biz_i_forbid_change();
create trigger biz_late_charge_allocations_immutable before update on public.biz_late_charge_allocations for each row execute function public.biz_i_forbid_change();

-- ═══ 3. Calculation ═══
create function public.biz_i_late_policy(p_apartment uuid, p_month date) returns public.biz_late_charge_policies language sql stable security definer set search_path = '' as $$
  select * from public.biz_late_charge_policies where apartment_id = p_apartment and status = 'active' and effective_from <= date_trunc('month', p_month)::date order by effective_from desc, decided_at desc limit 1
$$;
create function public.biz_i_bill_due(p_bill uuid) returns date language sql stable security definer set search_path = '' as $$
  select coalesce((select e.new_due_date from public.biz_flat_due_extensions e where e.bill_id = p_bill order by e.changed_at desc, e.id desc limit 1),
                  (select p.due_date from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where b.id = p_bill))
$$;
-- what posted payments dated on or before p_on hold against the bill
create function public.biz_i_bill_paid_on(p_bill uuid, p_on date) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = p_bill and rp.status = 'posted' and rp.paid_date <= p_on), 0)
       + coalesce((select sum(case e.kind when 'allocate' then e.amount else -e.amount end) from public.biz_allocation_events e join public.biz_resident_payments rp on rp.id = e.payment_id where e.bill_id = p_bill and rp.status = 'posted' and rp.paid_date <= p_on), 0)
$$;
-- eligible principal of one bill on a date, by component, payments taken in the order maintenance, water, instalments
create function public.biz_i_late_principal(p_bill uuid, p_on date, p_water boolean, p_instalments boolean) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b public.biz_maint_bills; per public.biz_maint_periods; m numeric := 0; w numeric := 0; i numeric := 0; paid numeric; rm numeric; rw numeric; ri numeric;
begin
  select * into b from public.biz_maint_bills where id = p_bill; select * into per from public.biz_maint_periods where id = b.period_id;
  if per.period_kind = 'water' then w := b.total;
  else
    select coalesce(sum(it.amount) filter (where it.kind = 'regular' and coalesce(it.inputs->>'method', '') <> 'common_water'), 0),
           coalesce(sum(it.amount) filter (where it.kind = 'regular' and it.inputs->>'method' = 'common_water'), 0),
           coalesce(sum(it.amount) filter (where it.kind = 'recovery'), 0) into m, w, i
      from public.biz_maint_bill_items it where it.bill_id = b.id;
  end if;
  paid := public.biz_i_bill_paid_on(b.id, p_on);
  rm := greatest(m - paid, 0); rw := greatest(w - greatest(paid - m, 0), 0); ri := greatest(i - greatest(paid - m - w, 0), 0);
  return jsonb_build_object('maintenance', rm, 'water', rw, 'instalments', ri, 'paid', paid,
                            'eligible', rm + case when p_water then rw else 0 end + case when p_instalments then ri else 0 end);
end $$;
create function public.biz_i_late_net_charged(p_bill uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(c.amount), 0) - coalesce((select sum(a.amount) from public.biz_late_charge_adjustments a join public.biz_late_charges c2 on c2.id = a.charge_id where c2.bill_id = p_bill), 0)
    from public.biz_late_charges c where c.bill_id = p_bill
$$;
create function public.biz_i_late_paid(p_charge uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(a.amount), 0) from public.biz_late_charge_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.charge_id = p_charge and rp.status = 'posted'
$$;
create function public.biz_i_late_open(p_charge uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select c.amount - coalesce((select sum(a.amount) from public.biz_late_charge_adjustments a where a.charge_id = c.id), 0) - public.biz_i_late_paid(c.id) from public.biz_late_charges c where c.id = p_charge
$$;
-- the latest assessment due by p_asof for every published bill of a flat, with the credits deducted oldest bill first
create function public.biz_i_late_flat(p_apartment uuid, p_flat uuid, p_asof date)
returns table (bill_id uuid, original_month date, assessment_no int, assessment_date date, principal_before numeric, credits numeric, disputed numeric, fault_excluded numeric,
               principal numeric, amount numeric, policy_id uuid, review_reason text)
language plpgsql stable security definer set search_path = '' as $$
declare b record; pol public.biz_late_charge_policies; cur public.biz_late_charge_policies; v_first date; v_k int; v_on date; pr jsonb; v_pool numeric; v_use numeric; v_p numeric; v_d numeric; v_f numeric; v_amt numeric; v_dg int;
begin
  v_pool := public.biz_i_adv_for_bills(p_apartment, p_flat) + coalesce((select sum(o.open) from public.biz_i_reimb_open(p_apartment, p_flat) o), 0);
  cur := public.biz_i_late_policy(p_apartment, p_asof);
  for b in select bl.id, pe.month, pe.period_kind, coalesce(pe.billing_month, pe.month) as bmonth from public.biz_maint_bills bl join public.biz_maint_periods pe on pe.id = bl.period_id
            where bl.apartment_id = p_apartment and bl.flat_id = p_flat and bl.status = 'published' order by pe.month, pe.seq, bl.id loop
    pol := public.biz_i_late_policy(p_apartment, b.month);
    continue when pol.id is null or not pol.enabled or cur.id is null or not cur.enabled or public.biz_i_bill_due(b.id) is null;
    v_first := public.biz_i_bill_due(b.id) + pol.grace_days;
    continue when p_asof < v_first;
    v_k := case pol.frequency when 'one_time' then 1 else (extract(year from age(p_asof, v_first)) * 12 + extract(month from age(p_asof, v_first)))::int + 1 end;
    continue when exists (select 1 from public.biz_late_charges c where c.bill_id = b.id and c.assessment_no >= v_k);
    v_on := (v_first + make_interval(months => v_k - 1))::date;
    pr := public.biz_i_late_principal(b.id, v_on, pol.include_water, pol.include_instalments);
    v_p := (pr->>'eligible')::numeric;
    v_use := least(v_pool, v_p); v_pool := v_pool - v_use;
    v_d := least(v_p - v_use, coalesce((select sum(coalesce(d.amount, v_p)) from public.biz_bill_disputes d where d.bill_id = b.id and d.status = 'open'), 0));
    -- L15: only the water that a fault makes uncertain is left out. A flat's own faulty meter affects that flat's water bills; a faulty common or source meter affects the
    -- common-water share carried by maintenance bills. Maintenance itself is never left out because of a meter fault. A fault affects a bill when it was reported before the end
    -- of the bill's water month and is still open (reported or confirmed).
    v_f := 0;
    if pol.include_water and (pr->>'water')::numeric > 0 and (
         (b.period_kind = 'water' and exists (select 1 from public.biz_meter_faults mf where mf.flat_id = p_flat and mf.status in ('reported', 'confirmed') and mf.reported_on < (b.bmonth + interval '1 month')::date))
      or (b.period_kind <> 'water' and exists (select 1 from public.biz_utility_meter_faults uf where uf.apartment_id = p_apartment and uf.status in ('reported', 'confirmed') and uf.reported_on < (b.bmonth + interval '1 month')::date))) then
      v_f := least(v_p - v_use - v_d, (pr->>'water')::numeric); end if;
    bill_id := b.id; original_month := b.month; assessment_no := v_k; assessment_date := v_on; principal_before := v_p; credits := v_use; disputed := v_d; fault_excluded := v_f;
    principal := greatest(v_p - v_use - v_d - v_f, 0); policy_id := pol.id;
    v_dg := public.biz_i_digits(p_apartment, v_on);
    v_amt := case pol.charge_type when 'fixed' then pol.rate else round(principal * pol.rate / 100, least(v_dg, 2)) end;
    if pol.cap is not null then v_amt := least(v_amt, greatest(pol.cap - public.biz_i_late_net_charged(b.id), 0)); end if;
    amount := case when principal > 0 then greatest(v_amt, 0) else 0 end;
    review_reason := nullif(concat_ws('; ', case when v_d > 0 then 'disputed amount left out' end, case when v_f > 0 and b.period_kind = 'water' then 'water of a faulty meter left out' when v_f > 0 then 'common water of a faulty common or source meter left out' end), '');
    return next;
  end loop;
end $$;

-- ═══ 4. Policy ═══
create function public.biz_propose_late_charge_policy(p_apartment uuid, p_from date, p_enabled boolean, p_type text, p_rate numeric, p_frequency text, p_grace int, p_cap numeric,
                                                      p_water boolean, p_instalments boolean, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid; v_from date := date_trunc('month', p_from)::date; v_self boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_from is null or p_enabled is null then raise exception 'say from which month, and whether late charges are on' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 300 then raise exception 'give a reason (for example the meeting that decided it)' using errcode = '22023'; end if;
  if p_enabled then
    if p_type is null or p_type not in ('fixed', 'percentage') then raise exception 'choose a fixed amount or a percentage (there is no default)' using errcode = '22023'; end if;
    if p_rate is null or p_rate <= 0 or (p_type = 'percentage' and p_rate > 100) then raise exception 'enter the amount or percentage (there is no default)' using errcode = '22023'; end if;
    if p_frequency is null or p_frequency not in ('one_time', 'monthly') then raise exception 'choose one-time or monthly' using errcode = '22023'; end if;
    if p_grace is null or p_grace not between 0 and 60 then raise exception 'the days allowed after the due date are 0 to 60' using errcode = '22023'; end if;
    if p_frequency = 'monthly' and (p_cap is null or p_cap <= 0) then raise exception 'a monthly charge needs a maximum per bill' using errcode = '22023'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  if v_from < date_trunc('month', public.biz_apartment_today(p_apartment))::date then raise exception 'a policy cannot start in a past month (it is never applied backwards)' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_late_charge_policies where apartment_id = p_apartment and status = 'waiting') then raise exception 'a change is already waiting for approval' using errcode = '55000'; end if;
  v_self := public.biz_i_money_self_ok(p_apartment, 999999999999);
  insert into public.biz_late_charge_policies (apartment_id, effective_from, enabled, charge_type, rate, frequency, grace_days, cap, include_water, include_instalments, reason, status, proposed_by, decided_by, decided_at, self_approved)
  values (p_apartment, v_from, p_enabled, case when p_enabled then p_type end, case when p_enabled then p_rate end, case when p_enabled then p_frequency end, case when p_enabled then p_grace end,
          case when p_enabled then p_cap end, coalesce(p_water, false) and p_enabled, coalesce(p_instalments, false) and p_enabled, trim(p_reason),
          case when v_self then 'active' else 'waiting' end, auth.uid(), case when v_self then auth.uid() end, case when v_self then now() end, v_self) returning id into v;
  if v_self then update public.biz_late_charge_policies set status = 'stale', decision_note = 'replaced' where apartment_id = p_apartment and effective_from = v_from and status = 'active' and id <> v; end if;
  perform public.fnd_audit(p_apartment, 'late_charge_policy_proposed', 'late_charge_policy', v::text, jsonb_build_object('from', v_from, 'enabled', p_enabled, 'type', p_type, 'rate', p_rate, 'frequency', p_frequency, 'grace', p_grace, 'cap', p_cap, 'active_now', v_self));
  return jsonb_build_object('policy_id', v, 'status', case when v_self then 'active' else 'waiting' end);
end $$;
create function public.biz_decide_late_charge_policy(p_policy uuid, p_approve boolean, p_note text) returns text language plpgsql security definer set search_path = '' as $$
declare q public.biz_late_charge_policies;
begin
  select * into q from public.biz_late_charge_policies where id = p_policy;
  if q.id is null or not public.fnd_is_manager(q.apartment_id) then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || q.apartment_id::text, 0));
  select * into q from public.biz_late_charge_policies where id = p_policy for update;
  if q.status <> 'waiting' then raise exception 'this is already %', q.status using errcode = '55000'; end if;
  if q.proposed_by = auth.uid() then
    if p_approve then raise exception 'a different person must approve this' using errcode = '42501'; end if;
    update public.biz_late_charge_policies set status = 'withdrawn', decided_by = auth.uid(), decided_at = now() where id = q.id; return 'withdrawn';
  end if;
  if not public.fnd_can_post(q.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not p_approve then
    if p_note is null or length(trim(p_note)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
    update public.biz_late_charge_policies set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id; return 'rejected';
  end if;
  if q.effective_from < date_trunc('month', public.biz_apartment_today(q.apartment_id))::date then
    update public.biz_late_charge_policies set status = 'stale', decided_by = auth.uid(), decided_at = now(), decision_note = 'its start month passed while it waited' where id = q.id; return 'stale'; end if;
  update public.biz_late_charge_policies set status = 'stale', decision_note = 'replaced' where apartment_id = q.apartment_id and effective_from = q.effective_from and status = 'active';
  update public.biz_late_charge_policies set status = 'active', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '') where id = q.id;
  perform public.fnd_audit(q.apartment_id, 'late_charge_policy_approved', 'late_charge_policy', q.id::text, '{}'::jsonb);
  return 'active';
end $$;

-- ═══ 5. Disputes (L15) ═══
create function public.biz_raise_bill_dispute(p_bill uuid, p_amount numeric, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare b public.biz_maint_bills; v uuid;
begin
  select * into b from public.biz_maint_bills where id = p_bill;
  if b.id is null or b.status <> 'published' then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (public.fnd_can_post(b.apartment_id) or b.flat_id in (select public.fnd_my_flat_ids(b.apartment_id))) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_amount is not null and (p_amount <= 0 or p_amount > b.total) then raise exception 'the disputed amount must be above zero and not more than the bill' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 500 then raise exception 'say what is disputed (5 to 500 characters)' using errcode = '22023'; end if;
  insert into public.biz_bill_disputes (apartment_id, bill_id, flat_id, amount, reason, raised_by) values (b.apartment_id, b.id, b.flat_id, p_amount, trim(p_reason), auth.uid()) returning id into v;
  perform public.fnd_audit(b.apartment_id, 'bill_dispute_raised', 'bill', b.id::text, jsonb_build_object('dispute', v, 'amount', p_amount));
  return v;
end $$;
create function public.biz_resolve_bill_dispute(p_dispute uuid, p_resolution text) returns void language plpgsql security definer set search_path = '' as $$
declare d public.biz_bill_disputes;
begin
  select * into d from public.biz_bill_disputes where id = p_dispute for update;
  if d.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(d.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if d.status <> 'open' then raise exception 'this dispute is already resolved' using errcode = '55000'; end if;
  if p_resolution is null or length(trim(p_resolution)) < 5 then raise exception 'say how it was resolved' using errcode = '22023'; end if;
  update public.biz_bill_disputes set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution = trim(p_resolution) where id = d.id;
  perform public.fnd_audit(d.apartment_id, 'bill_dispute_resolved', 'bill', d.bill_id::text, jsonb_build_object('dispute', d.id));
end $$;

-- ═══ 6. Prepare, review, post (L1) ═══
create function public.biz_prepare_late_charges(p_apartment uuid, p_as_of date default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid; v_on date := coalesce(p_as_of, public.biz_apartment_today(p_apartment)); f record; r record; n int := 0; t numeric := 0; rv int := 0;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_on > public.biz_apartment_today(p_apartment) then raise exception 'the date cannot be in the future' using errcode = '22023'; end if;
  insert into public.biz_late_charge_batches (apartment_id, as_of, prepared_by) values (p_apartment, v_on, auth.uid()) returning id into v;
  for f in select id from public.living_flats where apartment_id = p_apartment order by flat_no loop
    for r in select * from public.biz_i_late_flat(p_apartment, f.id, v_on) loop
      insert into public.biz_late_charge_proposals (batch_id, apartment_id, flat_id, bill_id, original_month, assessment_no, assessment_date, assessment_month, principal_before, credits, disputed, fault_excluded, principal, amount, policy_id, review_reason, status)
      values (v, p_apartment, f.id, r.bill_id, r.original_month, r.assessment_no, r.assessment_date, date_trunc('month', r.assessment_date)::date, r.principal_before, r.credits, r.disputed, r.fault_excluded, r.principal, r.amount, r.policy_id, r.review_reason,
              case when r.amount > 0 then 'proposed' else 'nothing_due' end);
      if r.amount > 0 then n := n + 1; t := t + r.amount; end if;
      if r.review_reason is not null then rv := rv + 1; end if;
    end loop;
  end loop;
  perform public.fnd_audit(p_apartment, 'late_charges_prepared', 'late_charge_batch', v::text, jsonb_build_object('as_of', v_on, 'proposals', n, 'total', t, 'for_review', rv));
  return jsonb_build_object('batch_id', v, 'as_of', v_on, 'proposals', n, 'total', t, 'for_review', rv);
end $$;
create function public.biz_post_late_charges(p_batch uuid, p_proposals uuid[] default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare bt public.biz_late_charge_batches; p public.biz_late_charge_proposals; r record; v uuid; tx jsonb; n int := 0; s int := 0; t numeric := 0;
begin
  select * into bt from public.biz_late_charge_batches where id = p_batch;
  if bt.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(bt.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || bt.apartment_id::text, 0));
  for p in select * from public.biz_late_charge_proposals where batch_id = bt.id and status = 'proposed' and (p_proposals is null or id = any (p_proposals)) order by flat_id, original_month for update loop
    select * into r from public.biz_i_late_flat(bt.apartment_id, p.flat_id, bt.as_of) x where x.bill_id = p.bill_id;   -- revalidated now
    if r.bill_id is null or r.assessment_no <> p.assessment_no or r.amount <> p.amount or r.principal <> p.principal or r.policy_id <> p.policy_id then
      update public.biz_late_charge_proposals set status = 'stale', decided_at = now() where id = p.id; s := s + 1; continue;
    end if;
    v := gen_random_uuid();
    tx := public.fnd_post_transaction(bt.apartment_id, 'biz:late:' || p.bill_id || ':' || p.assessment_no, p.assessment_date, 'late_charge',
            left('Late charge, bill of ' || to_char(p.original_month, 'Mon YYYY') || ', assessment ' || p.assessment_no, 200), 'late_charge', v,
            jsonb_build_array(jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'debit', 'amount', p.amount, 'flat', p.flat_id), jsonb_build_object('account', 'LATE_CHARGE_INCOME', 'side', 'credit', 'amount', p.amount)));
    insert into public.biz_late_charges (id, apartment_id, flat_id, bill_id, original_month, assessment_no, assessment_date, assessment_month, principal, amount, policy_id, proposal_id, txn_id, posted_by)
    values (v, bt.apartment_id, p.flat_id, p.bill_id, p.original_month, p.assessment_no, p.assessment_date, p.assessment_month, p.principal, p.amount, p.policy_id, p.id, (tx->>'txn_id')::uuid, auth.uid());
    update public.biz_late_charge_proposals set status = 'posted', charge_id = v, decided_at = now() where id = p.id;
    insert into public.biz_notifications (apartment_id, audience, flat_id, kind, title, body, data, ref_type, ref_id, created_by)
    values (bt.apartment_id, 'flat', p.flat_id, 'dues_overdue', 'A late charge was added', left('A late charge of ' || p.amount || ' was added because ' || p.principal || ' of the bill for ' || to_char(p.original_month, 'Mon YYYY')
            || ' was still unpaid on ' || to_char(p.assessment_date, 'DD Mon YYYY') || '. Payments clear bills first, then late charges.', 1000), jsonb_build_object('bill_id', p.bill_id, 'charge_id', v), 'late_charge', v, auth.uid());
    n := n + 1; t := t + p.amount;
  end loop;
  perform public.fnd_audit(bt.apartment_id, 'late_charges_posted', 'late_charge_batch', bt.id::text, jsonb_build_object('posted', n, 'total', t, 'stale', s));
  return jsonb_build_object('posted', n, 'total', t, 'stale', s);
end $$;

-- ═══ 7. Waiver and reversal (L2, L13), corrections (L14) ═══
create function public.biz_i_late_fix_exec(p_charge uuid, p_kind text, p_amount numeric, p_reason text, p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.biz_late_charges; o public.biz_late_charge_adjustments; v_open numeric; tx jsonb; v uuid;
begin
  select * into c from public.biz_late_charges where id = p_charge;
  if c.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(c.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into o from public.biz_late_charge_adjustments where idem_key = p_key;
  if o.id is not null then
    if o.charge_id = c.id and o.kind = p_kind and o.amount = p_amount then return jsonb_build_object('adjustment_id', o.id, 'txn_id', o.txn_id, 'replayed', true); end if;
    raise exception 'this key was already used with different figures' using errcode = '23505';
  end if;
  if p_reason is null or length(trim(p_reason)) not between 5 and 300 then raise exception 'a reason is required (5 to 300 characters)' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || c.apartment_id::text, 0));
  v_open := public.biz_i_late_open(c.id);
  if p_amount is null or p_amount <= 0 then raise exception 'the amount must be greater than zero' using errcode = '22023'; end if;
  if p_amount > v_open then raise exception 'only % of this late charge is unpaid; a paid part cannot be waived or reversed until the payment is reversed or released', v_open using errcode = '23514'; end if;
  tx := public.fnd_post_transaction(c.apartment_id, 'biz:latefix:' || p_key, public.biz_apartment_today(c.apartment_id), 'late_charge', left(case p_kind when 'waiver' then 'Late charge waived: ' else 'Late charge reversed: ' end || trim(p_reason), 200), 'late_charge', c.id,
          jsonb_build_array(jsonb_build_object('account', case p_kind when 'waiver' then 'LATE_CHARGE_WAIVED' else 'LATE_CHARGE_INCOME' end, 'side', 'debit', 'amount', p_amount),
                            jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'credit', 'amount', p_amount, 'flat', c.flat_id)));
  insert into public.biz_late_charge_adjustments (apartment_id, charge_id, kind, amount, reason, txn_id, idem_key, created_by) values (c.apartment_id, c.id, p_kind, p_amount, trim(p_reason), (tx->>'txn_id')::uuid, p_key, auth.uid()) returning id into v;
  perform public.fnd_audit(c.apartment_id, 'late_charge_' || case p_kind when 'waiver' then 'waived' else 'reversed' end, 'late_charge', c.id::text, jsonb_build_object('amount', p_amount, 'reason', trim(p_reason)));
  return jsonb_build_object('adjustment_id', v, 'txn_id', tx->>'txn_id', 'replayed', false);
end $$;
alter table public.biz_financial_requests drop constraint biz_financial_requests_operation_check;
alter table public.biz_financial_requests add constraint biz_financial_requests_operation_check check (operation in ('advance_refund', 'payment_reversal', 'expense_payment_reversal', 'adjustment', 'reimbursement_bill_adjustment', 'late_charge_waiver', 'late_charge_reversal'));
select pg_temp.swap('public.biz_i_fin_exec(text,jsonb)'::regprocedure,
  'when ''reimbursement_bill_adjustment'' then public.biz_i_apply_reimbursement_to_bill_exec((a->>''expense'')::uuid, a->>''key'', (a->>''date'')::date, (a->>''amount'')::numeric) end;',
  'when ''reimbursement_bill_adjustment'' then public.biz_i_apply_reimbursement_to_bill_exec((a->>''expense'')::uuid, a->>''key'', (a->>''date'')::date, (a->>''amount'')::numeric)
    when ''late_charge_waiver'' then public.biz_i_late_fix_exec((a->>''charge'')::uuid, ''waiver'', (a->>''amount'')::numeric, a->>''reason'', a->>''key'')
    when ''late_charge_reversal'' then public.biz_i_late_fix_exec((a->>''charge'')::uuid, ''reversal'', (a->>''amount'')::numeric, a->>''reason'', a->>''key'') end;');
create function public.biz_waive_late_charge(p_charge uuid, p_amount numeric, p_reason text, p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.biz_late_charges;
begin
  select * into c from public.biz_late_charges where id = p_charge;
  if c.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  return public.biz_i_fin_gate(c.apartment_id, 'late_charge_waiver', c.flat_id, p_amount, p_key, jsonb_build_object('charge', p_charge, 'amount', p_amount, 'reason', p_reason, 'key', p_key));
end $$;
create function public.biz_reverse_late_charge(p_charge uuid, p_amount numeric, p_reason text, p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.biz_late_charges;
begin
  select * into c from public.biz_late_charges where id = p_charge;
  if c.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  return public.biz_i_fin_gate(c.apartment_id, 'late_charge_reversal', c.flat_id, p_amount, p_key, jsonb_build_object('charge', p_charge, 'amount', p_amount, 'reason', p_reason, 'key', p_key));
end $$;
-- L14: what each posted charge should be with what is known now (backdated payments, extensions); read-only
create function public.biz_late_charge_corrections(p_apartment uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; pol public.biz_late_charge_policies; v_due date; v_first date; pr jsonb; v_ok numeric; v_net numeric; out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  for c in select * from public.biz_late_charges where apartment_id = p_apartment order by assessment_date, id loop
    v_net := c.amount - coalesce((select sum(a.amount) from public.biz_late_charge_adjustments a where a.charge_id = c.id), 0);
    continue when v_net <= 0;
    select * into pol from public.biz_late_charge_policies where id = c.policy_id;
    v_due := public.biz_i_bill_due(c.bill_id); v_first := v_due + pol.grace_days;
    if (v_first + make_interval(months => c.assessment_no - 1))::date > c.assessment_date then v_ok := 0;   -- an extension moved the date past this assessment
    else
      pr := public.biz_i_late_principal(c.bill_id, c.assessment_date, pol.include_water, pol.include_instalments);
      v_ok := case when (pr->>'eligible')::numeric <= 0 then 0 when pol.charge_type = 'fixed' then pol.rate else round((pr->>'eligible')::numeric * pol.rate / 100, 2) end;
      v_ok := least(v_ok, c.amount);
    end if;
    if v_net > v_ok then out := out || jsonb_build_object('charge_id', c.id, 'flat_id', c.flat_id, 'original_month', c.original_month, 'assessment_date', c.assessment_date, 'charged', v_net, 'should_be', v_ok, 'excess', v_net - v_ok,
                                                          'why', case when v_ok = 0 and (v_first + make_interval(months => c.assessment_no - 1))::date > c.assessment_date then 'the due date was extended' else 'a payment dated on or before the assessment was recorded later' end); end if;
  end loop;
  return out;
end $$;

-- ═══ 8. Payments: bills first, then late charges (L17) ═══
select pg_temp.swap('public.biz_i_allocate(uuid,uuid,uuid,numeric)'::regprocedure,
  '  return v_left;',
  '  -- 7f: what is left after the bills settles late charges, oldest first (principal before penalties)
  for b in select lc.id, public.biz_i_late_open(lc.id) as outstanding from public.biz_late_charges lc where lc.apartment_id = p_apartment and lc.flat_id = p_flat order by lc.assessment_date, lc.id loop
    exit when v_left <= 0;
    continue when b.outstanding <= 0;
    v_take := least(v_left, b.outstanding);
    insert into public.biz_late_charge_allocations (apartment_id, payment_id, charge_id, amount) values (p_apartment, p_payment, b.id, v_take);
    v_left := v_left - v_take;
  end loop;
  return v_left;');
create or replace function public.biz_i_payment_allocated(p_payment uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(amount) from public.biz_payment_allocations where payment_id = p_payment), 0)
       + coalesce((select sum(case kind when 'allocate' then amount else -amount end) from public.biz_allocation_events where payment_id = p_payment), 0)
       + coalesce((select sum(amount) from public.biz_late_charge_allocations where payment_id = p_payment), 0)   -- 7f
$$;

-- ═══ 9. Views ═══
create view public.biz_v_late_charges with (security_barrier = true) as
  select c.id as charge_id, c.apartment_id, c.flat_id, (select f.flat_no from public.living_flats f where f.id = c.flat_id) as flat_no, c.bill_id, c.original_month, c.assessment_no, c.assessment_date, c.assessment_month,
         c.principal, c.amount,
         coalesce((select sum(a.amount) from public.biz_late_charge_adjustments a where a.charge_id = c.id and a.kind = 'waiver'), 0) as waived,
         coalesce((select sum(a.amount) from public.biz_late_charge_adjustments a where a.charge_id = c.id and a.kind = 'reversal'), 0) as reversed,
         coalesce((select sum(a.amount) from public.biz_late_charge_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.charge_id = c.id and rp.status = 'posted'), 0) as paid,
         c.amount - coalesce((select sum(a.amount) from public.biz_late_charge_adjustments a where a.charge_id = c.id), 0)
           - coalesce((select sum(a.amount) from public.biz_late_charge_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.charge_id = c.id and rp.status = 'posted'), 0) as outstanding,
         c.posted_at, c.txn_id
    from public.biz_late_charges c
   where public.fnd_is_manager(c.apartment_id) or c.flat_id in (select public.fnd_my_flat_ids(c.apartment_id));
create view public.biz_v_late_charge_proposals with (security_barrier = true) as
  select p.id as proposal_id, p.batch_id, b.as_of, p.apartment_id, p.flat_id, (select f.flat_no from public.living_flats f where f.id = p.flat_id) as flat_no, p.bill_id, p.original_month, p.assessment_no,
         p.assessment_date, p.assessment_month, p.principal_before, p.credits, p.disputed, p.fault_excluded, p.principal, p.amount, p.review_reason, p.status, p.charge_id
    from public.biz_late_charge_proposals p join public.biz_late_charge_batches b on b.id = p.batch_id
   where public.fnd_is_manager(p.apartment_id);
create view public.biz_v_late_charge_policies with (security_barrier = true) as
  select p.id as policy_id, p.apartment_id, p.effective_from, p.enabled, p.charge_type, p.rate, p.frequency, p.grace_days, p.cap, p.include_water, p.include_instalments, p.reason, p.status, p.proposed_at, p.decided_at, p.decision_note,
         p.status = 'waiting' and p.proposed_by <> auth.uid() and public.fnd_can_post(p.apartment_id) as i_can_decide
    from public.biz_late_charge_policies p where public.fnd_is_member(p.apartment_id) and (p.status = 'active' or public.fnd_is_manager(p.apartment_id));
create view public.biz_v_bill_disputes with (security_barrier = true) as
  select d.id as dispute_id, d.apartment_id, d.bill_id, d.flat_id, d.amount, d.reason, d.status, d.raised_at, d.resolved_at, d.resolution
    from public.biz_bill_disputes d where public.fnd_is_manager(d.apartment_id) or d.flat_id in (select public.fnd_my_flat_ids(d.apartment_id));

-- The resident money summary (7b) showed late charges as never in use: it now shows the flat's unpaid late charges, and whether the apartment charges them, and 'other' no longer counts them.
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
         coalesce(od.n, 0) as overdue_bills
    from public.biz_v_flat_position fp
    left join lateral (select d.billing_month as month, sum(d.total) as billed, sum(d.paid) as paid, sum(d.outstanding) as outstanding, max(d.due_date) as due_date from public.biz_v_bill_dues d
                        where d.flat_id = fp.flat_id and d.billing_month = (select max(x.billing_month) from public.biz_v_bill_dues x where x.flat_id = fp.flat_id) group by d.billing_month) cur on true
    left join lateral (select sum(d.outstanding) as outstanding, count(*) filter (where d.outstanding > 0) as bills from public.biz_v_bill_dues d where d.flat_id = fp.flat_id and d.billing_month < cur.month) prev on true
    left join lateral (select sum(l.amount) filter (where l.line_type = 'adjustment_credit') as credited, sum(l.amount) filter (where l.line_type = 'adjustment_debit') as charged from public.biz_v_flat_ledger l where l.flat_id = fp.flat_id and l.head = 'receivable') adj on true
    left join lateral (select sum(v.held) as held, count(*) filter (where v.held > 0) as n from public.biz_v_deposits v where v.flat_id = fp.flat_id) dep on true
    left join lateral (select p.id as payment_id, p.paid_date, p.amount, (select r.receipt_no from public.biz_receipts r where r.payment_id = p.id) as receipt_no, (select r.id from public.biz_receipts r where r.payment_id = p.id) as receipt_id from public.biz_resident_payments p
                        where p.flat_id = fp.flat_id and p.status = 'posted' and p.method not in ('advance', 'reimbursement_adjustment') order by p.paid_date desc, p.recorded_at desc limit 1) lp on true
    left join lateral (select count(*) as n from public.biz_v_bill_dues d where d.flat_id = fp.flat_id and d.due_status = 'overdue') od on true
    left join lateral (select count(*) as n, sum(c.outstanding) as outstanding from public.biz_v_late_charges c where c.flat_id = fp.flat_id) lc on true;

drop function pg_temp.swap(regprocedure, text, text);

-- ═══ 10. Privileges ═══
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
      'biz_i_late_policy', 'biz_i_bill_due', 'biz_i_bill_paid_on', 'biz_i_late_principal', 'biz_i_late_net_charged', 'biz_i_late_paid', 'biz_i_late_open', 'biz_i_late_flat',
      'biz_propose_late_charge_policy', 'biz_decide_late_charge_policy', 'biz_raise_bill_dispute', 'biz_resolve_bill_dispute', 'biz_prepare_late_charges', 'biz_post_late_charges',
      'biz_i_late_fix_exec', 'biz_i_fin_exec', 'biz_waive_late_charge', 'biz_reverse_late_charge', 'biz_late_charge_corrections', 'biz_i_allocate', 'biz_i_payment_allocated') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  revoke all on public.biz_v_late_charges, public.biz_v_late_charge_proposals, public.biz_v_late_charge_policies, public.biz_v_bill_disputes from public, anon, authenticated;
  grant select on public.biz_v_late_charges, public.biz_v_late_charge_proposals, public.biz_v_late_charge_policies, public.biz_v_bill_disputes to authenticated;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then raise exception 'an internal financial function is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
