-- NIVENXA LIVING: RECEIPTS (package 6x, v1). PROPOSED, NOT APPLIED to staging or production. Applied AFTER 6w. It edits no earlier file and changes no financial figure.
--   1. Every payment from a resident, and every other income that names a payer, gets one numbered receipt when the transaction that recorded it commits. Nothing is created by looking at a receipt, so asking again never makes a second one.
--   2. A receipt keeps what was true when it was issued and can never be changed or deleted. If the payment is reversed later the same receipt shows as cancelled, with the date and reason.
--   3. No receipt for advances used, reimbursements set against bills, bank interest, transfers, or anything still waiting for approval: no money was received from anybody.
--   4. A resident sees receipts of their own flat recorded while they were connected to it. Managers see all.
--   5. Payments recorded before this package get their receipts when a manager asks for the missing ones.
do $$
begin
  if to_regclass('public.biz_money_entries') is null then raise exception 'package 6w must be applied first'; end if;
  if to_regclass('public.biz_receipts') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

create table public.biz_receipts (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  seq int not null check (seq > 0), receipt_no text not null generated always as ('R-' || lpad(seq::text, greatest(6, length(seq::text)), '0')) stored,
  payment_id uuid unique, entry_id uuid unique, flat_id uuid,
  amount numeric(20, 3) not null check (amount > 0), received_on date not null,
  content jsonb not null, recorded_at timestamptz not null, issued_at timestamptz not null default now(), issued_by uuid,
  unique (apartment_id, seq),
  check ((payment_id is null) <> (entry_id is null)),
  foreign key (payment_id, apartment_id) references public.biz_resident_payments (id, apartment_id) on delete restrict,
  foreign key (entry_id, apartment_id) references public.biz_money_entries (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create index biz_receipts_flat_idx on public.biz_receipts (flat_id) where flat_id is not null;
create trigger biz_receipts_immutable before update or delete on public.biz_receipts for each row execute function public.biz_i_forbid_change();

create function public.biz_i_receipt_write(p_payment uuid, p_entry uuid, p_by uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare p public.biz_resident_payments; m public.biz_money_entries; v_ap uuid; v_id uuid; v_seq int; x jsonb; v_lines jsonb; v_flat uuid; v_no text; v_cat text; v_fund text; v_left numeric;
begin
  if p_payment is not null then
    select * into p from public.biz_resident_payments where id = p_payment;
    if p.id is null or p.method in ('advance', 'reimbursement_adjustment') then return null; end if;
    v_ap := p.apartment_id; v_flat := p.flat_id;
  else
    select * into m from public.biz_money_entries where id = p_entry;
    if m.id is null or m.kind <> 'income' or m.txn_id is null or m.payer_kind = 'bank' or (m.payer_flat_id is null and m.payer_name is null) then return null; end if;
    v_ap := m.apartment_id; v_flat := m.payer_flat_id;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || v_ap::text, 0));   -- numbers are given out one at a time, without gaps
  select id into v_id from public.biz_receipts where payment_id = p_payment or entry_id = p_entry;
  if v_id is not null then return v_id; end if;
  select flat_no into v_no from public.living_flats where id = v_flat;
  select jsonb_build_object('apartment', a.name, 'address', a.address, 'flat_no', v_no) into x from public.living_apartments a where a.id = v_ap;
  x := x || jsonb_build_object('currency', (select currency_code from public.fnd_ledger_transactions where id = coalesce(p.txn_id, m.txn_id)));
  if p.id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('for', per.period_kind, 'month', per.month, 'supplementary', per.seq > 1, 'amount', z.amt) order by per.month, per.period_kind), '[]'::jsonb), p.amount - coalesce(sum(z.amt), 0) into v_lines, v_left
      from (select q.bill_id, sum(q.a) amt from (select bill_id, amount a from public.biz_payment_allocations where payment_id = p.id union all select bill_id, case kind when 'allocate' then amount else -amount end from public.biz_allocation_events where payment_id = p.id) q group by q.bill_id having sum(q.a) <> 0) z
      join public.biz_maint_bills b on b.id = z.bill_id join public.biz_maint_periods per on per.id = b.period_id;
    if v_left > 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('for', 'advance', 'amount', v_left)); end if;
    x := x || jsonb_build_object('kind', 'payment', 'method', p.method, 'reference', p.reference, 'lines', v_lines);
  else
    select c.name into v_cat from public.biz_income_categories c where c.code = m.category_code and (c.apartment_id = v_ap or c.apartment_id is null) order by c.apartment_id nulls last limit 1;
    select f.name into v_fund from public.fnd_funds f where f.apartment_id = v_ap and f.code = m.fund_code;
    x := x || jsonb_build_object('kind', 'income', 'payer_name', m.payer_name, 'method', m.method, 'reference', m.reference, 'lines', jsonb_build_array(jsonb_build_object('for', 'income', 'category', m.category_code, 'category_name', v_cat, 'fund', v_fund, 'description', m.description, 'amount', m.amount)));
  end if;
  select coalesce(max(seq), 0) + 1 into v_seq from public.biz_receipts where apartment_id = v_ap;
  insert into public.biz_receipts (apartment_id, seq, payment_id, entry_id, flat_id, amount, received_on, content, recorded_at, issued_by)
  values (v_ap, v_seq, p_payment, p_entry, v_flat, coalesce(p.amount, m.amount), coalesce(p.paid_date, m.entry_date), x, coalesce(p.recorded_at, m.recorded_at), p_by) returning id into v_id;
  perform public.fnd_audit(v_ap, 'receipt_issued', 'receipt', v_id::text, jsonb_build_object('seq', v_seq));
  return v_id;
end $$;
-- at commit, so the receipt shows which bills the payment settled (they are worked out after the payment row is written)
create function public.biz_i_trg_receipt_payment() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.biz_i_receipt_write(new.id, null, new.recorded_by); return null; end $$;
create constraint trigger biz_receipt_for_payment after insert on public.biz_resident_payments deferrable initially deferred for each row when (new.method not in ('advance', 'reimbursement_adjustment')) execute function public.biz_i_trg_receipt_payment();
create function public.biz_i_trg_receipt_income() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.biz_i_receipt_write(null, new.id, coalesce(auth.uid(), new.recorded_by)); return null; end $$;
create constraint trigger biz_receipt_for_income after update on public.biz_money_entries deferrable initially deferred for each row when (new.kind = 'income' and old.status = 'waiting' and new.status = 'posted') execute function public.biz_i_trg_receipt_income();

create function public.biz_issue_missing_receipts(p_apartment uuid) returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  for r in select q.* from (select rp.id as payment, null::uuid as entry, rp.recorded_at as at from public.biz_resident_payments rp where rp.apartment_id = p_apartment and rp.method not in ('advance', 'reimbursement_adjustment')
                            union all select null, m.id, m.recorded_at from public.biz_money_entries m where m.apartment_id = p_apartment and m.kind = 'income' and m.txn_id is not null and m.payer_kind <> 'bank' and (m.payer_flat_id is not null or m.payer_name is not null)) q
            where not exists (select 1 from public.biz_receipts x where x.payment_id = q.payment or x.entry_id = q.entry) order by q.at, q.payment, q.entry loop
    if public.biz_i_receipt_write(r.payment, r.entry, auth.uid()) is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;

create view public.biz_v_receipts with (security_barrier = true) as
  select r.id as receipt_id, r.apartment_id, r.receipt_no, r.seq, r.payment_id, r.entry_id, r.flat_id, r.content->>'flat_no' as flat_no, r.content->>'payer_name' as payer_name, r.amount, r.received_on, r.content, r.issued_at,
         case when coalesce(rp.status, m.status) = 'reversed' then 'cancelled' else 'valid' end as status, t.txn_date as cancelled_on, t.reversal_reason as cancel_reason,
         exists (select 1 from public.biz_allocation_events e where e.payment_id = r.payment_id and e.created_at > r.issued_at) as reallocated
    from public.biz_receipts r left join public.biz_resident_payments rp on rp.id = r.payment_id left join public.biz_money_entries m on m.id = r.entry_id left join public.fnd_ledger_transactions t on t.id = coalesce(rp.reversal_txn_id, m.reversal_txn_id)
   where public.fnd_is_manager(r.apartment_id)
      or (r.flat_id in (select public.fnd_my_flat_ids(r.apartment_id)) and exists (select 1 from public.fnd_flat_relationships fr join public.fnd_memberships mm on mm.id = fr.membership_id and mm.apartment_id = fr.apartment_id
            where mm.user_id = auth.uid() and fr.flat_id = r.flat_id and fr.valid_during @> current_date and lower(fr.valid_during) <= r.recorded_at::date));

alter table public.biz_receipts enable row level security;
revoke all on public.biz_receipts from public, anon, authenticated;
grant select on public.biz_receipts to authenticated;
create policy biz_receipts_manager_read on public.biz_receipts for select to authenticated using (public.fnd_is_manager(apartment_id));
revoke all on public.biz_v_receipts from public, anon, authenticated;
grant select on public.biz_v_receipts to authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_i_receipt_write', 'biz_i_trg_receipt_payment', 'biz_i_trg_receipt_income', 'biz_issue_missing_receipts') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'biz\_i\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if has_function_privilege('authenticated', 'public.biz_i_receipt_write(uuid,uuid,uuid)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
