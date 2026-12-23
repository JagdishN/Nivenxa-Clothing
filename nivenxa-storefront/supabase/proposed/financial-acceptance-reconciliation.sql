-- LIVING FINANCIAL ACCEPTANCE RECONCILIATION (strict). READ-ONLY: one SELECT. Run as the database owner AFTER the business packages (and any time after). Changes nothing; a FAIL names the check and the number of offending records, nothing is corrected automatically.
-- (Needs package 6l for check 110.) A reallocation made before package 6k posted nothing to the ledger: such a batch is reported as HISTORICAL (check 25, overall HISTORICAL when nothing else is wrong), is allowed for in checks 30 and 40 only by its exact net amount, and any other difference is a FAIL (a new integrity failure). A correction must be posted under the idempotency key biz:realloc:<batch>:<payment> to be recognised. Every comparison is EXACT to the apartment's currency precision (round(x, digits) on both sides): there is no tolerance and no "informational" difference. An unexplained difference is an acceptance FAILURE.
-- It reconciles, per apartment (and per flat where the ledger is per flat): the ledger trial balance, every transaction's balance, the maintenance receivable, resident advances (including advance applications and refunds), vendor payables, reimbursement liabilities, cash and bank against
-- payments, expense payments and refunds, fund balances, recovery schedules and published water periods. Cross-period payments, partial payments, reallocations, reversals and bill corrections are covered because each side is recomputed from its own records, never from the other.
-- READINESS (revision R36, 15 Dec 2026). The amount checks 30, 40, 50, 60, 70, 75, 90 and 110 compare to the apartment's currency precision, which comes from the regional
-- configuration in force today. An apartment with NO configuration in force today (not yet onboarded or cut over) is NOT silently skipped: it is listed by name as NOT READY
-- (check 5) with the checks that could not be completed for it; every other check still covers it, and checks 6 and 7 FAIL if it nevertheless holds financial records or if any
-- ledger transaction disagrees with the configuration in force on its date. Overall: FAIL if anything failed, else NOT READY if any apartment is not ready, else HISTORICAL, else PASS.
-- Row 1 is the integrity outcome of every check that could run (installation readiness); row 2 is cutover readiness. Nothing here catches errors: any other error still stops the query.
with cfg as (select a.id as apartment_id, a.name, s.id as setting_id, cur.minor_unit_digits as dg,
                    (select min(x.effective_from) from public.fnd_apartment_settings x where x.apartment_id = a.id) as first_from
               from public.living_apartments a
               left join lateral (select x.* from public.fnd_apartment_settings x where x.apartment_id = a.id and x.effective_from <= (now() at time zone x.timezone)::date order by x.effective_from desc limit 1) s on true
               left join public.fnd_currencies cur on cur.code = s.currency_code),
d as (select apartment_id, dg from cfg where setting_id is not null and dg is not null),
acct as (select e.apartment_id, e.flat_id, ac.code, fu.kind as fund_kind, case e.side when 'debit' then e.amount else -e.amount end as signed, e.txn_id from public.fnd_ledger_entries e join public.fnd_ledger_accounts ac on ac.id = e.account_id join public.fnd_funds fu on fu.id = e.fund_id),
hist as (select p.flat_id, p.apartment_id, count(*) as batches, sum(b.net) as net from (select e.apartment_id, e.payment_id, e.batch_key, sum(case e.kind when 'release' then e.amount else -e.amount end) as net from (
             select x.apartment_id, x.payment_id, x.batch_key, x.kind, x.amount from public.biz_allocation_events x where x.mode in ('release', 'reallocation')
             union all   -- package 7g, when installed: a reallocation may also release or settle charge adjustments
             select y.apartment_id, y.payment_id, y.batch_key, y.kind, y.amount from xmltable('/table/row' passing query_to_xml(case when to_regclass('public.biz_adjustment_allocations') is null then 'select null::uuid as apartment_id, null::uuid as payment_id, null::text as batch_key, null::text as kind, null::numeric as amount where false'
               else 'select apartment_id, payment_id, batch_key, kind, amount from public.biz_adjustment_allocations where mode in (''release'', ''reallocation'')' end, false, false, '')
               columns apartment_id uuid path 'apartment_id', payment_id uuid path 'payment_id', batch_key text path 'batch_key', kind text path 'kind', amount numeric path 'amount') y) e group by e.apartment_id, e.payment_id, e.batch_key) b join public.biz_resident_payments p on p.id = b.payment_id
           where b.net <> 0 and p.status = 'posted' and not exists (select 1 from public.fnd_ledger_transactions t where t.apartment_id = b.apartment_id and t.idempotency_key = 'biz:realloc:' || b.batch_key || ':' || b.payment_id::text) group by p.flat_id, p.apartment_id),
checks(seq, name, status, detail) as (
  select 5, 'CUTOVER PREREQUISITE NOT MET: this apartment has no regional configuration in force today, so the amount checks that need its currency precision cannot be completed for it',
         'NOT READY', 'apartment=' || c.apartment_id || ' name=' || c.name || ': ' || case when c.first_from is null then 'no regional configuration exists' else 'its first regional configuration starts ' || c.first_from end
           || '; not completed for this apartment: checks 30, 40, 50, 60, 70, 75, 90, 110; still covering it: checks 6, 7, 10, 20, 25, 45, 47, 48, 49, 80, 100'
    from cfg c where c.setting_id is null or c.dg is null
  union all
  select 6, 'NO FINANCIAL RECORDS WITHOUT A REGIONAL CONFIGURATION: no ledger transaction is dated before its apartment''s first regional configuration, and an apartment with no configuration in force today holds no ledger transaction, bill, payment or expense',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'transactions_without_configuration=' || a.n || ' unconfigured_apartments_with_records=' || b.n
    from (select count(*) n from public.fnd_ledger_transactions t where (public.fnd_settings_on(t.apartment_id, t.txn_date)).id is null) a,
         (select count(*) n from cfg c where (c.setting_id is null or c.dg is null) and (exists (select 1 from public.fnd_ledger_transactions t where t.apartment_id = c.apartment_id)
            or exists (select 1 from public.biz_maint_bills b where b.apartment_id = c.apartment_id) or exists (select 1 from public.biz_resident_payments p where p.apartment_id = c.apartment_id)
            or exists (select 1 from public.biz_expenses e where e.apartment_id = c.apartment_id))) b
  union all
  select 7, 'REGIONAL CONFIGURATION CONSISTENT WITH THE LEDGER: every ledger transaction is in the currency of the regional configuration in force on its date',
         case when n = 0 then 'PASS' else 'FAIL' end, 'transactions_in_another_currency=' || n
    from (select count(*) n from public.fnd_ledger_transactions t where t.currency_code is distinct from (public.fnd_settings_on(t.apartment_id, t.txn_date)).currency_code
            and (public.fnd_settings_on(t.apartment_id, t.txn_date)).id is not null) q
  union all
  select 10, 'every ledger transaction balances: total debits equal total credits',
         case when n = 0 then 'PASS' else 'FAIL' end, 'unbalanced_transactions=' || n
    from (select count(*) n from (select txn_id from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) x) q
  union all
  select 20, 'the trial balance of every apartment is zero (all debits equal all credits), and so is every fund of every apartment',
         case when a.n = 0 and b.n = 0 then 'PASS' else 'FAIL' end, 'apartments=' || a.n || ' funds=' || b.n
    from (select count(*) n from (select apartment_id from acct group by apartment_id having sum(signed) <> 0) x) a,
         (select count(*) n from (select apartment_id, fund_kind from acct group by apartment_id, fund_kind having sum(signed) <> 0) y) b
  union all
  select 25, 'HISTORICAL DISCREPANCIES (not a new failure): payment reallocations made before package 6k posted nothing to the ledger; each such batch is listed by historical-reallocation-evidence.sql for a separate authorisation and is never corrected automatically. Checks 30 and 40 allow for exactly these amounts and nothing else',
         case when n = 0 then 'PASS' else 'HISTORICAL' end, 'flats=' || n || ' batches=' || m
    from (select count(*) n, coalesce(sum(batches), 0) m from hist) q
  union all
  select 30, 'RECEIVABLE per flat: the ledger balance equals published bills plus charge adjustments minus credit adjustments minus what posted payments hold against the bills and (package 7g) against charge adjustments (partial, cross-period, reallocated, advance-applied and reimbursement-adjusted payments all arrive as allocations)',
         case when n = 0 then 'PASS' else 'FAIL' end, 'flats_with_difference=' || n
    from (select count(*) n from (
      select f.id, f.apartment_id, d.dg, coalesce((select h.net from hist h where h.flat_id = f.id), 0) as h,
             coalesce((select sum(signed) from acct where acct.flat_id = f.id and code = 'MAINT_RECEIVABLE'), 0) as ledger,
             coalesce((select sum(b.total - public.biz_i_bill_paid(b.id)) from public.biz_maint_bills b where b.flat_id = f.id and b.status = 'published'), 0)
               + coalesce((select sum(case x.direction when 'charge' then x.amount else -x.amount end) from public.biz_maint_adjustments x where x.flat_id = f.id), 0)
               - case when to_regclass('public.biz_adjustment_allocations') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(format('select coalesce(sum(public.biz_i_adj_paid(x.id)), 0) as s from public.biz_maint_adjustments x where x.flat_id = %L and x.direction = ''charge''', f.id), false, true, '')))[1]::text::numeric, 0) end
               + case when to_regclass('public.biz_late_charges') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(format('select coalesce(sum(public.biz_i_late_open(c.id)), 0) as s from public.biz_late_charges c where c.flat_id = %L', f.id), false, true, '')))[1]::text::numeric, 0) end as sub
        from public.living_flats f join d on d.apartment_id = f.apartment_id) z where round(z.ledger, z.dg) <> round(z.sub - z.h, z.dg)) q
  union all
  select 40, 'ADVANCES per flat: the ledger balance equals the approved opening advance posted at cutover (package 6u, when installed), plus the unallocated part of posted payments (amount minus what the allocations and reallocation events hold), minus advances applied to dues, minus advances refunded, plus advances moved in from other flats and minus advances moved out (package 7c, when installed)',
         case when n = 0 then 'PASS' else 'FAIL' end, 'flats_with_difference=' || n
    from (select count(*) n from (
      select f.id, d.dg, coalesce((select h.net from hist h where h.flat_id = f.id), 0) as h,
             -coalesce((select sum(signed) from acct where acct.flat_id = f.id and code = 'RESIDENT_ADVANCE'), 0) as ledger,
             coalesce((select sum(p.amount - public.biz_i_payment_allocated(p.id)) from public.biz_resident_payments p where p.flat_id = f.id and p.status = 'posted' and p.method not in ('advance', 'reimbursement_adjustment')), 0)
               - coalesce((select sum(p.amount) from public.biz_resident_payments p where p.flat_id = f.id and p.status = 'posted' and p.method = 'advance'), 0)
               + coalesce((select sum(p.amount - coalesce(p.unallocated, 0) - public.biz_i_payment_allocated(p.id)) from public.biz_resident_payments p where p.flat_id = f.id and p.status = 'posted' and p.method in ('advance', 'reimbursement_adjustment')), 0)
               - coalesce((select sum(signed) from acct join public.fnd_ledger_transactions t on t.id = acct.txn_id where acct.flat_id = f.id and acct.code = 'RESIDENT_ADVANCE' and t.kind = 'refund' and t.reverses_txn_id is null), 0)
               + case when to_regclass('public.biz_advance_transfers') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(format('select coalesce(sum(case when t.to_flat_id = %1$L then t.amount else -t.amount end), 0) as s from public.biz_advance_transfers t where (t.from_flat_id = %1$L or t.to_flat_id = %1$L) and t.status in (''posted'', ''reversal_waiting'')', f.id), false, true, '')))[1]::text::numeric, 0) end
               -- R49 (owner-approved 16 Dec 2026): advances brought in at cutover. The expected side reads the APPROVED, POSTED opening items (package 6u), an independent record,
               -- never the ledger itself; an opening whose ledger transaction was reversed (a correction) no longer counts
               + case when to_regclass('public.biz_opening_items') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(format('select coalesce(sum(i.amount), 0) as s from public.biz_opening_items i join public.biz_opening_batches b on b.id = i.batch_id where i.flat_id = %1$L and i.kind = ''advance'' and i.decision = ''confirmed'' and b.status = ''posted'' and i.txn_id is not null and not exists (select 1 from public.fnd_ledger_transactions r where r.reverses_txn_id = i.txn_id)', f.id), false, true, '')))[1]::text::numeric, 0) end as sub
        from public.living_flats f join d on d.apartment_id = f.apartment_id) z where round(z.ledger, z.dg) <> round(z.sub - z.h, z.dg)) q
  union all
  select 45, 'ADVANCE MOVES between flats (package 7c, when installed): every move posts exactly two lines, both on resident advances, for two different flats, equal and opposite and equal to the recorded amount; nothing else is touched, so the total of advances is unchanged',
         case when n = 0 then 'PASS' else 'FAIL' end, 'moves_with_difference=' || n
    from (select count(*) n from public.fnd_ledger_transactions t where t.kind = 'advance_transfer' and (
            (select count(*) from public.fnd_ledger_entries e where e.txn_id = t.id) <> 2
         or exists (select 1 from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.txn_id = t.id and a.code <> 'RESIDENT_ADVANCE')
         or (select count(distinct e.flat_id) from public.fnd_ledger_entries e where e.txn_id = t.id and e.flat_id is not null) <> 2
         or (select count(distinct e.amount) from public.fnd_ledger_entries e where e.txn_id = t.id) <> 1
         or to_regclass('public.biz_advance_transfers') is null
         or coalesce((xpath('/row/s/text()', query_to_xml(format('select count(*) as s from public.biz_advance_transfers x where x.txn_id = %L and x.amount = %s', t.id, (select max(e.amount) from public.fnd_ledger_entries e where e.txn_id = t.id)), false, true, '')))[1]::text::numeric, 0) <> 1)) q
  union all
  select 47, 'AUTOMATIC BILL ADJUSTMENTS (package 7e, when installed): every recorded adjustment matches its payment (same flat, same amount, method advance or reimbursement adjustment as recorded) and its ledger entry (that amount credited to the flat''s maintenance receivable, from resident advances or reimbursements payable, never bank or cash); closing balance = opening - amount',
         case when n = 0 then 'PASS' else 'FAIL' end, 'adjustments_with_difference=' || n
    from (select case when to_regclass('public.biz_bill_adjustments') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(
      'select count(*) as s from public.biz_bill_adjustments x join public.biz_resident_payments p on p.id = x.payment_id
        where p.flat_id <> x.flat_id or p.amount <> x.amount or p.txn_id <> x.txn_id or x.closing_balance <> x.opening_balance - x.amount
           or p.method <> case x.source when ''advance'' then ''advance'' else ''reimbursement_adjustment'' end
           or (select coalesce(sum(e.amount), 0) from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.txn_id = x.txn_id and a.code = ''MAINT_RECEIVABLE'' and e.side = ''credit'' and e.flat_id = x.flat_id) <> x.amount
           or exists (select 1 from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.txn_id = x.txn_id and a.code not in (''MAINT_RECEIVABLE'', ''RESIDENT_ADVANCE'', ''REIMBURSEMENT_PAYABLE''))',
      false, true, '')))[1]::text::numeric, 0) end as n) q
  union all
  select 48, 'LATE CHARGES (package 7f, when installed): per apartment, the late-charge income in the ledger equals the charges posted minus those reversed, the waived-charges line equals the waivers, and every posted charge has exactly its two ledger lines',
         case when n = 0 then 'PASS' else 'FAIL' end, 'apartments_or_charges_with_difference=' || n
    from (select case when to_regclass('public.biz_late_charges') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(
      'select (select count(*) from public.living_apartments ap where
          coalesce((select sum(case e.side when ''credit'' then e.amount else -e.amount end) from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = ap.id and a.code = ''LATE_CHARGE_INCOME''), 0)
            <> coalesce((select sum(amount) from public.biz_late_charges where apartment_id = ap.id), 0) - coalesce((select sum(amount) from public.biz_late_charge_adjustments where apartment_id = ap.id and kind = ''reversal''), 0)
       or coalesce((select sum(case e.side when ''debit'' then e.amount else -e.amount end) from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = ap.id and a.code = ''LATE_CHARGE_WAIVED''), 0)
            <> coalesce((select sum(amount) from public.biz_late_charge_adjustments where apartment_id = ap.id and kind = ''waiver''), 0))
        + (select count(*) from public.biz_late_charges c where (select count(*) from public.fnd_ledger_entries e where e.txn_id = c.txn_id) <> 2
             or (select coalesce(sum(e.amount), 0) from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.txn_id = c.txn_id and a.code = ''MAINT_RECEIVABLE'' and e.side = ''debit'' and e.flat_id = c.flat_id) <> c.amount) as s',
      false, true, '')))[1]::text::numeric, 0) end as n) q
  union all
  select 49, 'PAYMENT SETTLEMENT (package 7g, when installed): per flat, the money received but not yet applied in the ledger equals the unapplied money that posted payments still hold; no charge adjustment is settled for more than it is or below zero, no credit adjustment is settled, a payment settles only adjustments of its own flat, and no payment holds negative unapplied money',
         case when n is null then 'N/A' when n = 0 then 'PASS' else 'FAIL' end, coalesce('problems=' || n, 'package 7g is not installed')
    from (select case when to_regclass('public.biz_adjustment_allocations') is null then null else (xpath('/row/n/text()', query_to_xml('select (select count(*) from public.living_flats f where round(coalesce((select -sum(case e.side when ''debit'' then e.amount else -e.amount end) from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.flat_id = f.id and a.code = ''RESIDENT_UNAPPLIED''), 0), 3) <> round(coalesce((select sum(public.biz_i_unapplied_held(p.id)) from public.biz_resident_payments p where p.flat_id = f.id and p.status = ''posted''), 0), 3))
      + (select count(*) from public.biz_maint_adjustments x where public.biz_i_adj_paid(x.id) < 0 or public.biz_i_adj_paid(x.id) > x.amount or (x.direction = ''credit'' and exists (select 1 from public.biz_adjustment_allocations a where a.adjustment_id = x.id)))
      + (select count(*) from public.biz_adjustment_allocations a join public.biz_resident_payments p on p.id = a.payment_id join public.biz_maint_adjustments x on x.id = a.adjustment_id where p.flat_id is distinct from x.flat_id or p.apartment_id <> x.apartment_id)
      + (select count(*) from public.biz_resident_payments p where public.biz_i_unapplied_held(p.id) < 0) as n', false, true, '')))[1]::text::int end as n) q
  union all
  select 50, 'VENDOR PAYABLES per apartment: the ledger balance equals the recognised vendor-payable expenses minus what has been paid against them',
         case when n = 0 then 'PASS' else 'FAIL' end, 'apartments_with_difference=' || n
    from (select count(*) n from (
      select d.apartment_id, d.dg, -coalesce((select sum(signed) from acct where acct.apartment_id = d.apartment_id and code = 'VENDOR_PAYABLE'), 0) as ledger,
             coalesce((select sum(s.amount - s.paid_amount) from public.biz_i_expense_state s where s.apartment_id = d.apartment_id and s.status = 'recognised' and s.funding = 'payable'), 0) as sub
        from d) z where round(z.ledger, z.dg) <> round(z.sub, z.dg)) q
  union all
  select 60, 'REIMBURSEMENT LIABILITIES per apartment: the ledger balance equals the recognised resident-funded expenses minus what has been reimbursed or adjusted against bills',
         case when n = 0 then 'PASS' else 'FAIL' end, 'apartments_with_difference=' || n
    from (select count(*) n from (
      select d.apartment_id, d.dg, -coalesce((select sum(signed) from acct where acct.apartment_id = d.apartment_id and code = 'REIMBURSEMENT_PAYABLE'), 0) as ledger,
             coalesce((select sum(s.amount - s.paid_amount) from public.biz_i_expense_state s where s.apartment_id = d.apartment_id and s.status = 'recognised' and s.funding = 'resident'), 0) as sub
        from d) z where round(z.ledger, z.dg) <> round(z.sub, z.dg)) q
  union all
  select 70, 'CASH AND BANK per apartment: the ledger balance equals opening balances, plus resident payments received in cash or bank, minus expense payments made from cash or bank, minus expenses settled from bank, cash or reserve at the moment they were recognised, minus advance refunds, plus other income and deposits received less deposits refunded when packages 6w and 7a are installed (transfers move money between bank and cash and net to zero; reversed payments, expense payments and entries net to zero in the ledger and are excluded here)',
         case when n = 0 then 'PASS' else 'FAIL' end, 'apartments_with_difference=' || n
    from (select count(*) n from (
      select d.apartment_id, d.dg, coalesce((select sum(signed) from acct where acct.apartment_id = d.apartment_id and code in ('CASH', 'BANK')), 0) as ledger,
             coalesce((select sum(signed) from acct where acct.apartment_id = d.apartment_id and code in ('CASH', 'BANK') and exists (select 1 from acct o where o.txn_id = acct.txn_id and o.code = 'OPENING_BALANCE')), 0)
               + coalesce((select sum(p.amount) from public.biz_resident_payments p where p.apartment_id = d.apartment_id and p.status = 'posted' and p.method not in ('advance', 'reimbursement_adjustment')), 0)
               - coalesce((select sum(x.amount) from public.biz_expense_payments x where x.apartment_id = d.apartment_id and x.status = 'posted' and x.resident_payment_id is null), 0)
               - coalesce((select sum(x.amount) from public.biz_expenses x join public.fnd_ledger_transactions t on t.id = x.recognised_txn_id where x.apartment_id = d.apartment_id and x.status = 'recognised' and x.funding in ('bank', 'cash', 'reserve') and t.source_type is distinct from 'opening_balance'), 0)
               + coalesce((select sum(signed) from acct join public.fnd_ledger_transactions t on t.id = acct.txn_id where acct.apartment_id = d.apartment_id and acct.code in ('CASH', 'BANK') and t.kind = 'refund' and t.reverses_txn_id is null), 0)
               + case when to_regclass('public.biz_money_entries') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(format('select sum(case when m.kind in (''income'', ''deposit_received'') then m.amount when m.kind = ''deposit_refund'' then -m.amount else 0 end) as s from public.biz_money_entries m where m.apartment_id = %L and m.status in (''posted'', ''reversal_waiting'')', d.apartment_id), false, true, '')))[1]::text::numeric, 0) end as sub
        from d) z where round(z.ledger, z.dg) <> round(z.sub, z.dg)) q
  union all
  select 75, 'REFUNDABLE DEPOSITS per apartment (package 7a, when installed): the deposits-held liability in the ledger equals the deposits recorded (collected or brought in at the move) less what was refunded or deducted; never negative for any deposit',
         case when to_regclass('public.biz_deposits') is null then 'PASS' when n = 0 and m = 0 then 'PASS' else 'FAIL' end, 'apartments_with_difference=' || n || ' deposits_below_zero=' || m
    from (select count(*) filter (where round(z.ledger, z.dg) <> round(z.sub, z.dg)) n, coalesce(max(z.neg), 0) m from (
      select d.apartment_id, d.dg, -coalesce((select sum(signed) from acct where acct.apartment_id = d.apartment_id and code = 'DEPOSITS_HELD'), 0) as ledger,
             case when to_regclass('public.biz_deposits') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(format('select coalesce((select sum(x.opening_amount) from public.biz_deposits x where x.apartment_id = %1$L and x.source = ''opening''), 0) + coalesce((select sum(case m.kind when ''deposit_received'' then m.amount else -m.amount end) from public.biz_money_entries m where m.apartment_id = %1$L and m.kind like ''deposit%%'' and m.status in (''posted'', ''reversal_waiting'')), 0) as s', d.apartment_id), false, true, '')))[1]::text::numeric, 0) end as sub,
             case when to_regclass('public.biz_deposits') is null then 0 else coalesce((xpath('/row/s/text()', query_to_xml(format('select count(*) as s from public.biz_v_deposits v where v.apartment_id = %L and v.held < 0', d.apartment_id), false, true, '')))[1]::text::numeric, 0) end as neg
        from d) z) q
  union all
  select 80, 'RECOVERY SCHEDULES: an active or completed schedule equals the sum of its live instalments, never exceeds its expense, and a published instalment is billed exactly once for exactly its amount',
         case when a.n = 0 and b.n = 0 and c.n = 0 then 'PASS' else 'FAIL' end, 'schedules_unequal=' || a.n || ' over_recovering=' || b.n || ' instalments_misbilled=' || c.n
    from (select count(*) n from public.biz_recovery_schedules s where s.status in ('active', 'completed') and s.total_amount <> (select coalesce(sum(i.amount), 0) from public.biz_recovery_instalments i where i.schedule_id = s.id and i.status <> 'cancelled')) a,
         (select count(*) n from public.biz_recovery_schedules s join public.biz_expenses e on e.id = s.expense_id where s.status in ('active', 'completed') and s.total_amount > e.amount) b,
         (select count(*) n from public.biz_recovery_instalments i where i.status = 'published' and i.amount <> (select coalesce(sum(it.amount), 0) from public.biz_maint_bill_items it join public.biz_maint_bills bl on bl.id = it.bill_id join public.biz_maint_periods pp on pp.id = bl.period_id where it.instalment_id = i.id and bl.status = 'published')) c
  union all
  select 90, 'PUBLISHED WATER PERIODS: the snapshot gap equals the water cost minus the individual charges, the common water recovered and the common water funded by the association, and the water bills equal the snapshot individual charges',
         case when n = 0 then 'PASS' else 'FAIL' end, 'periods_with_difference=' || n
    from (select count(*) n from public.biz_water_period_snapshots s join public.biz_maint_periods p on p.id = s.period_id join d on d.apartment_id = p.apartment_id
           where p.status in ('published', 'collection', 'closed') and (round(s.gap, d.dg) <> round(case when s.total_cost > 0 then s.total_cost - (case when s.tariff_id is null and s.fixed_tariff_id is null then s.recoverable else s.individual_charges end) - s.common_recovered - s.association_funded else 0 end, d.dg)
              or round(case when s.tariff_id is null and s.fixed_tariff_id is null then s.recoverable else s.individual_charges end, d.dg) <> round((select coalesce(sum(b.total), 0) from public.biz_maint_bills b where b.period_id = p.id), d.dg))) q
  union all
  select 100, 'PUBLISHED BILLS: every published bill equals the sum of its items, every item of a published bill carries its period, and no payment allocation exceeds either its payment or its bill',
         case when a.n = 0 and b.n = 0 and c.n = 0 then 'PASS' else 'FAIL' end, 'bill_total_mismatch=' || a.n || ' over_allocated_payments=' || b.n || ' over_allocated_bills=' || c.n
    from (select count(*) n from public.biz_maint_bills b where b.status = 'published' and b.total <> (select coalesce(sum(i.amount), 0) from public.biz_maint_bill_items i where i.bill_id = b.id)) a,
         (select count(*) n from public.biz_resident_payments p where p.status = 'posted' and public.biz_i_payment_allocated(p.id) > p.amount) b,
         (select count(*) n from public.biz_maint_bills bl where public.biz_i_bill_paid(bl.id) > bl.total) c
  union all
  select 110, 'BUDGET OUTCOMES: every applied charge or credit outcome equals the controlled adjustments it posted (by its request), never exceeds the recorded variance and has the right sign (a charge only for a shortfall, a credit only for a surplus); an outcome that moves no money posted nothing',
         case when n = 0 then 'PASS' else 'FAIL' end, 'outcomes_with_difference=' || n
    from (select count(*) n from public.biz_budget_outcomes o join d on d.apartment_id = o.apartment_id
           where round(coalesce((select sum(x.amount) from public.biz_maint_adjustments x where x.idem_key like 'budget:' || o.request_id::text || ':%'), 0), d.dg) <> case when o.outcome in ('charge_flats', 'credit_flats') then round(o.amount, d.dg) else 0 end
              or (o.outcome = 'charge_flats' and (o.amount > -o.signed_variance)) or (o.outcome = 'credit_flats' and (o.amount > o.signed_variance))
              or (o.outcome in ('accept_variance', 'carry_forward') and round(o.amount, d.dg) <> round(abs(o.signed_variance), d.dg))) q
)
select 0 as seq, 'OVERALL: financial acceptance reconciliation (PASS only when every check ran for every apartment and passed)' as check_name,
       case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' when exists (select 1 from checks where status = 'NOT READY') then 'NOT READY'
            when exists (select 1 from checks where status = 'HISTORICAL') then 'HISTORICAL' else 'PASS' end as status, '' as detail
union all select 1, 'INSTALLATION INTEGRITY: the outcome of every check that could run (apartments that are NOT READY excluded only from the checks listed against them)',
       case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' when exists (select 1 from checks where status = 'HISTORICAL') then 'HISTORICAL' else 'PASS' end,
       'checks_run=' || (select count(*) from checks where status <> 'NOT READY')
union all select 2, 'CUTOVER READINESS: every apartment has a regional configuration in force today (required before cutover, final financial acceptance and release)',
       case when exists (select 1 from checks where status = 'NOT READY') then 'NOT READY' else 'PASS' end,
       'apartments_not_ready=' || (select count(*) from checks where status = 'NOT READY') || ' of ' || (select count(*) from cfg)
union all select seq, name, status, detail from checks order by seq;
