-- LIVING package 7j: REPORT FILTERS, SOURCE RECORDS AND BUDGET AGAINST ACTUAL. Requires 7i. LOCAL / UNAPPLIED.
--
-- Three READ-ONLY functions for the apartment's managers (the same rule as the financial report: fnd_is_manager). Nothing is stored; no table, view, trigger or
-- policy is created or changed; no existing function is replaced. Residents are refused by the database, whatever the page or the address asks for.
-- 1. biz_report_entries: the ledger lines behind one report figure (the same metrics and the same account rules as biz_financial_report_lines), filtered by flat,
--    block, expense or income category and status (all, active, reversed), with totals by month, category and flat for the SAME filtered lines, so the page's
--    chart, totals, table and export agree. A flat or block that is not in the apartment is refused. Lines with no flat (for example expenses) are not part of a
--    flat or block filter: that is stated by the page, not hidden. Totals are positive on the side the figure counts (credits for cash paid out, advances received
--    and other income); biz_financial_report_lines signs only other income that way, so its totals for cash paid out and advances received are negative.
-- 2. biz_report_source: for one ledger transaction of the apartment, the record it came from, found only through an AUTHORITATIVE link (a foreign key to the
--    transaction, or the transaction's own source_type and source_id), with that record's documents (metadata only, never the storage path) and approval
--    history, the reversal links and the bank statement lines it is matched to. Where the posting names no record (advance applied to dues, advance refund,
--    prepaid release), it says so instead of guessing.
-- 3. biz_report_budget: the approved budget (biz_maintenance_budgets, approved through the change-request lifecycle) against ACTUAL RECOGNISED operating spending
--    (the ledger's expense-type accounts, exactly the rows of biz_v_report_spending kind 'operating') and, separately, cash PAID for those expenses, by month and
--    by expense category. Each month's budget is the line amount spread over the budget's months with the same deterministic cumulative rounding as package 6l
--    (the months of a line always add up to the approved line amount). Months with no approved budget are null ("no approved budget"), never zero. Draft budgets
--    (change requests not yet applied) are listed apart and never counted. Advances, deposits, transfers and recovery billing post to no expense account, so they
--    are never counted as spending, and a recovered expense is counted once (recovery billing posts to RECOVERY_BILLED, not to an expense account). Capital
--    purchases (FIXED_ASSET) are shown apart and not compared with the budget.

do $$
begin
  if to_regclass('public.biz_v_report_spending') is null then raise exception 'the reporting views package (7i) must be applied first'; end if;
  if to_regclass('public.biz_maintenance_budgets') is null then raise exception 'the budget package (6l) must be applied first'; end if;
  if to_regprocedure('public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. The entries behind a figure, filtered ═══
create function public.biz_report_entries(p_apartment uuid, p_metric text, p_from date, p_to date, p_flat uuid default null, p_block uuid default null, p_category text default null, p_status text default null, p_limit int default 200, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_status text := coalesce(p_status, 'all'); v_sign int; r jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_metric is null or p_metric not in ('billed', 'collections', 'expenditure', 'cash_receipts', 'cash_payments', 'advances_received', 'other_income') then raise exception 'unknown figure %', p_metric using errcode = '22023'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'the start date must be on or before the end date' using errcode = '22023'; end if;
  if v_status not in ('all', 'active', 'reversed') then raise exception 'the status is all, active or reversed' using errcode = '22023'; end if;
  if p_flat is not null and not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '42501'; end if;
  if p_block is not null and not exists (select 1 from public.fnd_blocks where id = p_block and apartment_id = p_apartment) then raise exception 'that block is not in this apartment' using errcode = '42501'; end if;
  if p_category is not null and p_category !~ '^[A-Z][A-Z0-9_]{1,40}$' then raise exception 'a category is given by its code' using errcode = '22023'; end if;
  p_limit := least(greatest(coalesce(p_limit, 200), 1), 500); p_offset := greatest(coalesce(p_offset, 0), 0);
  v_sign := case when p_metric in ('other_income', 'advances_received', 'cash_payments') then -1 else 1 end;   -- every figure is positive on its own side (money out, advances and income are credits)
  with d as (
    select t.id as txn_id, t.txn_date, t.kind, t.description, coalesce(t.source_type, o.source_type) as source_type, t.reverses_txn_id,
           exists (select 1 from public.fnd_ledger_transactions z where z.reverses_txn_id = t.id) as reversed,
           e.flat_id, f.flat_no, b.code as block_code, a.code as account, e.side, e.amount, e.memo, coalesce(x.category_code, e.category_code) as category,
           case e.side when 'debit' then e.amount else -e.amount end * v_sign as signed
      from public.fnd_ledger_entries e
      join public.fnd_ledger_transactions t on t.id = e.txn_id
      join public.fnd_ledger_accounts a on a.id = e.account_id
      left join public.fnd_ledger_transactions o on o.id = t.reverses_txn_id
      left join public.biz_expenses x on x.id = case when coalesce(t.source_type, o.source_type) in ('expense', 'expense_payment') then coalesce(t.source_id, o.source_id) end
      left join public.living_flats f on f.id = e.flat_id
      left join public.fnd_flat_details fd on fd.flat_id = e.flat_id
      left join public.fnd_blocks b on b.id = fd.block_id
     where e.apartment_id = p_apartment and t.txn_date between p_from and p_to
       and case p_metric
             when 'billed' then a.code = 'MAINT_RECEIVABLE' and e.side = 'debit' and t.kind in ('bill_publication', 'recovery_billing')
             when 'collections' then a.code in ('BANK', 'CASH') and e.side = 'debit' and t.kind = 'resident_payment'
             when 'expenditure' then a.type = 'expense' or a.code = 'FIXED_ASSET'
             when 'cash_receipts' then a.code in ('BANK', 'CASH') and e.side = 'debit'
             when 'cash_payments' then a.code in ('BANK', 'CASH') and e.side = 'credit'
             when 'advances_received' then a.code = 'RESIDENT_ADVANCE' and e.side = 'credit' and t.kind <> 'advance_transfer' and not exists (select 1 from public.fnd_ledger_transactions q where q.id = t.reverses_txn_id and q.kind = 'advance_transfer')
             when 'other_income' then a.code in ('OTHER_INCOME', 'EVENT_INCOME') end
       and (p_flat is null or e.flat_id = p_flat)
       and (p_block is null or fd.block_id = p_block)
       and (p_category is null or coalesce(x.category_code, e.category_code) = p_category)),
  s as (select * from d where v_status = 'all' or (v_status = 'active' and reverses_txn_id is null and not reversed) or (v_status = 'reversed' and (reverses_txn_id is not null or reversed))),
  pg as (select * from s order by txn_date, txn_id, account, side, amount limit p_limit offset p_offset)
  select jsonb_build_object(
    'metric', p_metric, 'from', p_from, 'to', p_to, 'flat', p_flat, 'block', p_block, 'category', p_category, 'status', v_status,
    'total_lines', (select count(*) from s),
    'total_amount', (select coalesce(sum(signed), 0) from s),
    'by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', m, 'amount', amt) order by m), '[]') from (select date_trunc('month', txn_date)::date m, sum(signed) amt from s group by 1) q),
    'by_category', (select coalesce(jsonb_agg(jsonb_build_object('category', c, 'amount', amt, 'lines', n) order by amt desc), '[]') from (select category c, sum(signed) amt, count(*) n from s group by 1) q),
    'by_flat', (select coalesce(jsonb_agg(jsonb_build_object('flat_id', fid, 'flat_no', fno, 'block', blk, 'amount', amt) order by fno nulls first), '[]') from (select flat_id fid, flat_no fno, block_code blk, sum(signed) amt from s group by 1, 2, 3) q),
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('txn_id', txn_id, 'date', txn_date, 'kind', kind, 'description', description, 'source_type', source_type, 'flat_no', flat_no, 'block', block_code,
                     'category', category, 'account', account, 'side', side, 'amount', amount, 'memo', memo, 'is_reversal', reverses_txn_id is not null, 'reversed', reversed)
                     order by txn_date, txn_id, account, side, amount), '[]') from pg))
    into r;
  return r;
end $$;

-- ═══ 2. The record a ledger transaction came from ═══
create function public.biz_report_source(p_apartment uuid, p_txn uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t public.fnd_ledger_transactions; o public.fnd_ledger_transactions; v_type text; v_sid uuid; v_base uuid; v_exp uuid; v_pay uuid;
        v_kind text; v_rec jsonb; v_docs jsonb := '[]'; v_appr jsonb := '[]'; v_rel jsonb := '[]'; v_reason text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into t from public.fnd_ledger_transactions where id = p_txn and apartment_id = p_apartment;
  if t.id is null then raise exception 'that entry was not found' using errcode = 'P0002'; end if;
  if t.reverses_txn_id is not null then select * into o from public.fnd_ledger_transactions where id = t.reverses_txn_id and apartment_id = p_apartment; end if;
  v_type := coalesce(t.source_type, o.source_type); v_sid := coalesce(t.source_id, o.source_id); v_base := coalesce(o.id, t.id);

  if v_type = 'expense' then v_exp := (select id from public.biz_expenses where id = v_sid and apartment_id = p_apartment);
  elsif v_type = 'expense_payment' then v_exp := (select id from public.biz_expenses where id = v_sid and apartment_id = p_apartment);
    v_pay := (select id from public.biz_expense_payments where apartment_id = p_apartment and (txn_id = v_base or reversal_txn_id = t.id) limit 1);
  elsif v_type = 'vendor_payment' then
    select id, expense_id into v_pay, v_exp from public.biz_expense_payments where apartment_id = p_apartment and (txn_id = v_base or reversal_txn_id = t.id) limit 1;
  end if;

  if v_exp is not null then
    v_kind := 'expense';
    select jsonb_build_object('id', x.id, 'category', x.category_code, 'vendor', coalesce(x.vendor_name, pa.name), 'description', x.description, 'amount', x.amount, 'expense_date', x.expense_date,
             'recognition_date', x.recognition_date, 'treatment', x.treatment, 'funding', x.funding, 'fund', x.fund_code, 'paid_by_flat', pf.flat_no, 'status', x.status, 'recovery', x.recovery_decision,
             'submitted_at', x.submitted_at, 'approved_at', x.approved_at, 'rejected_reason', x.rejected_reason, 'void_reason', x.void_reason, 'recognised_txn_id', x.recognised_txn_id, 'void_txn_id', x.void_txn_id,
             'payment', (select jsonb_build_object('kind', ep.kind, 'amount', ep.amount, 'paid_date', ep.paid_date, 'status', ep.status) from public.biz_expense_payments ep where ep.id = v_pay))
      into v_rec from public.biz_expenses x left join public.fnd_parties pa on pa.id = x.party_id left join public.living_flats pf on pf.id = x.paid_by_flat_id where x.id = v_exp;
    v_docs := (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'mime_type', d.mime_type, 'bytes', d.bytes, 'sha256', d.sha256, 'added_at', d.added_at, 'added_by', coalesce(up.display_name, ''),
                 'removed_at', rm.removed_at, 'removed_reason', rm.reason) order by d.added_at), '[]')
                 from public.biz_expense_documents d left join public.biz_expense_document_removals rm on rm.document_id = d.id left join public.fnd_user_profiles up on up.user_id = d.added_by where d.expense_id = v_exp);
    v_appr := (select coalesce(jsonb_agg(jsonb_build_object('action', ap.decision, 'by', coalesce(up.display_name, ''), 'at', ap.decided_at, 'note', ap.note, 'approval_no', ap.approval_no, 'mode', ap.policy_mode) order by ap.decided_at), '[]')
                 from public.biz_expense_approvals ap left join public.fnd_user_profiles up on up.user_id = ap.approver where ap.expense_id = v_exp);
    v_rel := (select coalesce(jsonb_agg(jsonb_build_object('label', 'expense_payment', 'txn_id', ep.txn_id, 'date', ep.paid_date, 'amount', ep.amount, 'status', ep.status) order by ep.paid_date, ep.recorded_at), '[]')
                from public.biz_expense_payments ep where ep.expense_id = v_exp and ep.txn_id is not null)
             || (select coalesce(jsonb_agg(jsonb_build_object('label', k, 'txn_id', id) order by k), '[]') from (values ('expense_recognised', (select recognised_txn_id from public.biz_expenses where id = v_exp)), ('expense_voided', (select void_txn_id from public.biz_expenses where id = v_exp))) v(k, id) where id is not null);

  elsif v_type = 'money_entry' then
    v_kind := 'money_entry';
    select jsonb_build_object('id', m.id, 'kind', m.kind, 'category', m.category_code, 'amount', m.amount, 'date', m.entry_date, 'account', m.account, 'fund', m.fund_code, 'to_account', m.to_account, 'to_fund', m.to_fund_code,
             'payer_kind', m.payer_kind, 'payer_flat', pf.flat_no, 'payer_name', m.payer_name, 'method', m.method, 'reference', m.reference, 'description', m.description, 'status', m.status,
             'reversal_reason', m.reversal_reason, 'reversal_date', m.reversal_date, 'expense_id', m.expense_id,
             'deposit', (select jsonb_build_object('purpose', dp.purpose_code, 'flat', df.flat_no, 'payer_name', dp.payer_name, 'description', dp.description) from public.biz_deposits dp left join public.living_flats df on df.id = dp.flat_id where dp.id = m.deposit_id))
      into v_rec from public.biz_money_entries m left join public.living_flats pf on pf.id = m.payer_flat_id
     where m.apartment_id = p_apartment and (m.id = v_sid or m.txn_id = v_base or m.reversal_txn_id = t.id) limit 1;
    if v_rec is not null then
      v_docs := (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'mime_type', d.mime_type, 'bytes', d.bytes, 'sha256', d.sha256, 'added_at', d.added_at, 'added_by', coalesce(up.display_name, ''), 'removed_at', d.removed_at, 'removed_reason', d.removed_reason) order by d.added_at), '[]')
                   from public.biz_money_entry_documents d left join public.fnd_user_profiles up on up.user_id = d.added_by where d.entry_id = (v_rec->>'id')::uuid);
      v_appr := (select coalesce(jsonb_agg(jsonb_build_object('action', dc.action, 'approved', dc.approved, 'by', coalesce(up.display_name, ''), 'at', dc.decided_at, 'note', dc.note) order by dc.decided_at), '[]')
                   from public.biz_money_entry_decisions dc left join public.fnd_user_profiles up on up.user_id = dc.decided_by where dc.entry_id = (v_rec->>'id')::uuid);
    end if;

  elsif v_type in ('resident_payment', 'payment_reallocation', 'payment_unapplied') then
    v_kind := 'resident_payment';
    select jsonb_build_object('id', p.id, 'flat', f.flat_no, 'amount', p.amount, 'paid_date', p.paid_date, 'method', p.method, 'reference', p.reference, 'status', p.status, 'unallocated', p.unallocated, 'recorded_at', p.recorded_at,
             'allocations', (select coalesce(jsonb_agg(jsonb_build_object('month', per.month, 'period_kind', per.period_kind, 'amount', al.amount) order by per.month), '[]')
                               from public.biz_payment_allocations al join public.biz_maint_bills bl on bl.id = al.bill_id join public.biz_maint_periods per on per.id = bl.period_id where al.payment_id = p.id),
             'remainders', (select coalesce(jsonb_agg(jsonb_build_object('kind', rm.kind, 'amount', rm.amount, 'reason', rm.reason, 'txn_id', rm.txn_id) order by rm.created_at), '[]') from public.biz_payment_remainders rm where rm.payment_id = p.id))
      into v_rec from public.biz_resident_payments p left join public.living_flats f on f.id = p.flat_id
     where p.apartment_id = p_apartment and (case when v_type = 'resident_payment' then p.txn_id = v_base or p.reversal_txn_id = t.id else p.id = v_sid end) limit 1;
    if v_rec is not null then
      v_rel := (select coalesce(jsonb_agg(jsonb_build_object('label', k, 'txn_id', id) order by k), '[]') from (select 'payment_recorded' k, txn_id id from public.biz_resident_payments where id = (v_rec->>'id')::uuid union all select 'payment_reversed', reversal_txn_id from public.biz_resident_payments where id = (v_rec->>'id')::uuid) v where id is not null and id <> t.id);
    end if;

  elsif v_type = 'advance_transfer' then
    v_kind := 'advance_transfer';
    select jsonb_build_object('id', a.id, 'from_flat', ff.flat_no, 'to_flat', tf.flat_no, 'amount', a.amount, 'date', a.transfer_date, 'reason', a.reason, 'consent', a.consent, 'consent_reference', a.consent_reference,
             'status', a.status, 'reversal_reason', a.reversal_reason, 'reversal_date', a.reversal_date)
      into v_rec from public.biz_advance_transfers a left join public.living_flats ff on ff.id = a.from_flat_id left join public.living_flats tf on tf.id = a.to_flat_id
     where a.apartment_id = p_apartment and (a.id = v_sid or a.txn_id = v_base or a.reversal_txn_id = t.id) limit 1;
    if v_rec is not null then
      v_appr := (select coalesce(jsonb_agg(jsonb_build_object('action', dc.action, 'approved', dc.approved, 'by', coalesce(up.display_name, ''), 'at', dc.decided_at, 'note', dc.note) order by dc.decided_at), '[]')
                   from public.biz_advance_transfer_decisions dc left join public.fnd_user_profiles up on up.user_id = dc.decided_by where dc.transfer_id = (v_rec->>'id')::uuid);
    end if;

  elsif v_type = 'late_charge' then
    v_kind := 'late_charge';
    select jsonb_build_object('id', c.id, 'flat', f.flat_no, 'original_month', c.original_month, 'assessment_no', c.assessment_no, 'assessment_date', c.assessment_date, 'principal', c.principal, 'amount', c.amount, 'posted_at', c.posted_at)
      into v_rec from public.biz_late_charges c left join public.living_flats f on f.id = c.flat_id where c.apartment_id = p_apartment and (c.id = v_sid or c.txn_id = v_base) limit 1;

  elsif v_type = 'maintenance_adjustment' then
    v_kind := 'maintenance_adjustment';
    select jsonb_build_object('id', a.id, 'month', per.month, 'flat', f.flat_no, 'direction', a.direction, 'amount', a.amount, 'reason', a.reason, 'created_at', a.created_at)
      into v_rec from public.biz_maint_adjustments a left join public.biz_maint_periods per on per.id = a.period_id left join public.living_flats f on f.id = a.flat_id where a.apartment_id = p_apartment and a.txn_id = v_base limit 1;

  elsif v_type = 'maintenance_period' then
    v_kind := 'maintenance_period';
    select jsonb_build_object('id', per.id, 'month', per.month, 'period_kind', per.period_kind, 'status', per.status, 'published_at', per.published_at, 'publication_date', per.publication_date, 'due_date', per.due_date,
             'supplementary_reason', per.supplementary_reason, 'bills', (select count(*) from public.biz_maint_bills bl where bl.period_id = per.id), 'billed', (select coalesce(sum(bl.total), 0) from public.biz_maint_bills bl where bl.period_id = per.id))
      into v_rec from public.biz_maint_periods per where per.id = v_sid and per.apartment_id = p_apartment;

  elsif v_type = 'recovery_instalment' then
    v_kind := 'recovery_instalment';
    select jsonb_build_object('id', i.id, 'seq', i.seq, 'cycle_month', i.cycle_month, 'amount', i.amount, 'kind', i.kind, 'status', i.status, 'note', i.note, 'expense_id', rs.expense_id)
      into v_rec from public.biz_recovery_instalments i left join public.biz_recovery_schedules rs on rs.id = i.schedule_id where i.apartment_id = p_apartment and (i.id = v_sid or i.published_txn_id = v_base) limit 1;
    if v_rec is not null and v_rec->>'expense_id' is not null then
      v_rel := (select coalesce(jsonb_agg(jsonb_build_object('label', 'expense_recognised', 'txn_id', recognised_txn_id)), '[]') from public.biz_expenses where id = (v_rec->>'expense_id')::uuid and recognised_txn_id is not null);
    end if;

  elsif v_type = 'opening_balance' then
    v_kind := 'opening_balance';
    select jsonb_build_object('id', i.id, 'kind', i.kind, 'label', i.label, 'flat', f.flat_no, 'party_name', i.party_name, 'fund', i.fund_code, 'proposed_amount', i.proposed_amount, 'amount', i.amount, 'basis', i.basis,
             'source', i.source, 'detail', i.detail, 'evidence', i.evidence, 'decision', i.decision, 'decided_at', i.decided_at, 'decided_by', coalesce(up.display_name, ''))
      into v_rec from public.biz_opening_items i left join public.living_flats f on f.id = i.flat_id left join public.fnd_user_profiles up on up.user_id = i.decided_by
     where i.apartment_id = p_apartment and (i.id = v_sid or i.txn_id = v_base) limit 1;
  end if;

  if v_rec is null then
    v_reason := case when v_type in ('advance_application', 'advance_refund', 'prepaid_release') then 'no_source_record'
                     when v_type is null then 'not_linked' else 'source_not_found' end;
  end if;

  return jsonb_build_object(
    'txn', jsonb_build_object('id', t.id, 'date', t.txn_date, 'kind', t.kind, 'description', t.description, 'source_type', v_type, 'posted_at', t.posted_at,
             'posted_by', coalesce((select display_name from public.fnd_user_profiles where user_id = t.posted_by), ''), 'reversal_reason', t.reversal_reason),
    'entries', (select coalesce(jsonb_agg(jsonb_build_object('account', a.code, 'account_name', a.name, 'side', e.side, 'amount', e.amount, 'flat', f.flat_no, 'fund', fu.code, 'category', e.category_code, 'memo', e.memo) order by e.line_no), '[]')
                  from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id left join public.living_flats f on f.id = e.flat_id left join public.fnd_funds fu on fu.id = e.fund_id where e.txn_id = t.id),
    'reverses', case when o.id is null then null else jsonb_build_object('txn_id', o.id, 'date', o.txn_date, 'kind', o.kind, 'description', o.description) end,
    'reversed_by', (select coalesce(jsonb_agg(jsonb_build_object('txn_id', z.id, 'date', z.txn_date, 'reason', z.reversal_reason) order by z.txn_date, z.posted_at), '[]') from public.fnd_ledger_transactions z where z.reverses_txn_id = t.id),
    'bank', (select coalesce(jsonb_agg(jsonb_build_object('date', bl.txn_date, 'direction', bl.direction, 'amount', bl.amount, 'reference', bl.reference, 'description', bl.description, 'matched', bm.amount, 'origin', bm.origin) order by bl.txn_date, bl.line_no), '[]')
               from public.biz_bank_matches bm join public.biz_bank_lines bl on bl.id = bm.line_id where bm.apartment_id = p_apartment and bm.txn_id in (t.id, v_base) and bm.undone_at is null),
    'source', jsonb_build_object('available', v_rec is not null, 'kind', v_kind, 'reason', v_reason, 'record', v_rec, 'documents', v_docs, 'approvals', v_appr, 'related', v_rel));
end $$;

-- ═══ 3. Budget against actual ═══
create function public.biz_report_budget(p_apartment uuid, p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_first date; v_last date; v_end date; v_dg int; r jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'the start date must be on or before the end date' using errcode = '22023'; end if;
  v_first := date_trunc('month', p_from)::date; v_last := date_trunc('month', p_to)::date;
  if v_last > (v_first + interval '119 months')::date then raise exception 'a budget comparison covers at most ten years' using errcode = '22023'; end if;
  v_end := (v_last + interval '1 month')::date;   -- whole months: the comparison always covers the months it names
  v_dg := public.biz_i_digits(p_apartment, v_first);
  with m as (select generate_series(v_first, v_last, interval '1 month')::date as month),
  bl as (select b.id as budget_id, b.start_month, b.months, l.category_code, l.amount from public.biz_maintenance_budgets b join public.biz_budget_lines l on l.budget_id = b.id where b.apartment_id = p_apartment),
  bm as (select m.month, bl.category_code, bl.budget_id,
                round(bl.amount * (k.n + 1) / bl.months, v_dg) - round(bl.amount * k.n / bl.months, v_dg) as budget
           from m join bl on m.month >= bl.start_month and m.month <= (bl.start_month + make_interval(months => bl.months - 1))::date
           cross join lateral (select ((extract(year from m.month) - extract(year from bl.start_month)) * 12 + extract(month from m.month) - extract(month from bl.start_month))::int as n) k),
  covered as (select distinct month from bm),
  ledger as (
    select date_trunc('month', t.txn_date)::date as month, x.category_code, a.code as account, a.type as atype, case e.side when 'debit' then e.amount else -e.amount end as amt
      from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_ledger_transactions t on t.id = e.txn_id
      left join public.fnd_ledger_transactions o on o.id = t.reverses_txn_id
      left join public.biz_expenses x on x.id = case when coalesce(t.source_type, o.source_type) in ('expense', 'expense_payment') then coalesce(t.source_id, o.source_id) end
     where e.apartment_id = p_apartment and t.txn_date >= v_first and t.txn_date < v_end
       and (a.type = 'expense' or a.code = 'FIXED_ASSET' or (a.code in ('BANK', 'CASH') and x.id is not null))),
  act as (select month, category_code, sum(amt) as actual from ledger where atype = 'expense' group by 1, 2),
  paid as (select month, category_code, -sum(amt) as paid from ledger where account in ('BANK', 'CASH') group by 1, 2),   -- money paid out (credit) for an expense, less reversals
  cats as (select category_code from bm union select category_code from act union select category_code from paid),
  cm as (select m.month, c.category_code,
                (select sum(budget) from bm where bm.month = m.month and bm.category_code is not distinct from c.category_code) as budget,
                coalesce((select actual from act where act.month = m.month and act.category_code is not distinct from c.category_code), 0) as actual,
                coalesce((select paid from paid where paid.month = m.month and paid.category_code is not distinct from c.category_code), 0) as paid,
                exists (select 1 from covered v where v.month = m.month) as covered
           from m cross join cats c),
  bycat as (select category_code, sum(budget) as budget, sum(actual) as actual, sum(paid) as paid,
                   sum(actual) filter (where covered) as actual_in_budget_months,
                   bool_or(budget is not null) as budgeted
              from cm group by 1),
  bymonth as (select month, covered, case when covered then coalesce(sum(budget), 0) end as budget, sum(actual) as actual, sum(paid) as paid,
                     sum(actual) filter (where budget is not null) as actual_budgeted
                from cm group by 1, 2),
  tot as (select coalesce(sum(budget), 0) as budget, coalesce(sum(actual_in_budget_months) filter (where budgeted), 0) as actual_budgeted,
                 coalesce(sum(actual), 0) as actual_all, coalesce(sum(paid), 0) as paid from bycat)
  select jsonb_build_object(
    'from', v_first, 'to', (v_end - 1), 'digits', v_dg,
    'has_approved_budget', exists (select 1 from covered),
    'months_covered', (select count(*) from covered), 'months', (select count(*) from m),
    'budgets', (select coalesce(jsonb_agg(jsonb_build_object('budget_id', b.id, 'start_month', b.start_month, 'end_month', (b.start_month + make_interval(months => b.months - 1))::date, 'months', b.months,
                 'frequency', b.frequency, 'total', (select sum(amount) from public.biz_budget_lines where budget_id = b.id), 'note', b.note) order by b.start_month), '[]')
                  from public.biz_maintenance_budgets b where b.apartment_id = p_apartment and b.start_month <= v_last and (b.start_month + make_interval(months => b.months - 1))::date >= v_first),
    'drafts', (select coalesce(jsonb_agg(jsonb_build_object('request_id', q.id, 'status', q.status, 'start_month', q.effective_from, 'months', cb.months, 'proposed_at', q.proposed_at,
                 'total', (select sum(amount) from public.biz_change_budget_lines where request_id = q.id)) order by q.proposed_at), '[]')
                 from public.biz_change_requests q join public.biz_change_budget cb on cb.request_id = q.id
                where q.apartment_id = p_apartment and q.kind = 'maintenance_budget' and q.status in ('proposing', 'proposed', 'approved', 'applying')),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('category', category_code, 'budgeted', budgeted, 'budget', case when budgeted then budget end, 'actual', actual, 'actual_in_budget_months', coalesce(actual_in_budget_months, 0), 'paid', paid,
                     'remaining', case when budgeted then budget - coalesce(actual_in_budget_months, 0) end,
                     'over_budget', case when budgeted then greatest(coalesce(actual_in_budget_months, 0) - budget, 0) end,
                     'utilisation', case when budgeted and budget > 0 then round(coalesce(actual_in_budget_months, 0) * 100 / budget, 1) end)
                     order by budgeted desc, category_code nulls last), '[]') from bycat where budgeted or actual <> 0 or paid <> 0),
    'by_month', (select coalesce(jsonb_agg(jsonb_build_object('month', month, 'covered', covered, 'budget', budget, 'actual', actual, 'actual_budgeted', coalesce(actual_budgeted, 0), 'paid', paid,
                   'variance', case when covered then budget - coalesce(actual_budgeted, 0) end) order by month), '[]') from bymonth),
    'overall', (select jsonb_build_object('budget', case when exists (select 1 from covered) then budget end, 'actual_budgeted', actual_budgeted, 'actual_all', actual_all,
                  'actual_unbudgeted', actual_all - actual_budgeted, 'paid', paid,
                  'remaining', case when exists (select 1 from covered) then budget - actual_budgeted end,
                  'over_budget', case when exists (select 1 from covered) then greatest(actual_budgeted - budget, 0) end,
                  'utilisation', case when budget > 0 then round(actual_budgeted * 100 / budget, 1) end) from tot),
    'capital', (select coalesce(sum(amt), 0) from ledger where account = 'FIXED_ASSET'))
    into r;
  return r;
end $$;

-- ═══ 4. Privileges ═══
do $$
declare s text;
begin
  foreach s in array array['public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)', 'public.biz_report_source(uuid,uuid)', 'public.biz_report_budget(uuid,date,date)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', s);
    execute format('grant execute on function %s to authenticated', s);
  end loop;
  if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r'
             and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE')) then raise exception 'a client can write to a financial table'; end if;
end $$;
