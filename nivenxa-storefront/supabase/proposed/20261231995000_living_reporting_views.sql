-- LIVING package 7i: REPORTING VIEWS. Requires 7h. LOCAL / UNAPPLIED.
--
-- 1. biz_v_report_spending (read-only view): what the apartment spent, by month, by expense heading, by fund and by kind (operating or capital).
--    It reads the SAME ledger rows that the financial statement (biz_i_statement) reads for expenditure: entries on expense-type accounts (operating) and on the
--    FIXED_ASSET account (capital), dated by the ledger transaction. So, for any month, the sum of this view's operating rows equals the statement's
--    expenditure.operating, and its capital rows equal expenditure.capital. A reversal is a negative amount in the month it was posted, under the heading of the
--    expense it reverses. Postings that came from no expense record (for example opening balances) show the heading as null ("not from an expense").
--    Rows are visible only to the apartment's managers (the same rule as the financial report). Nothing is stored; nothing is calculated twice.
-- 2. fnd_txn_date_idx: an index on ledger transactions by apartment and date, which the statement, the report and this view filter on.
-- No table is created or changed. No existing record is touched.

-- ═══ 1. Spending by heading ═══
create view public.biz_v_report_spending with (security_barrier = true) as
  select e.apartment_id,
         date_trunc('month', t.txn_date)::date as month,
         case when a.code = 'FIXED_ASSET' then 'capital' else 'operating' end as kind,
         x.category_code,
         fu.code as fund_code,
         sum(case e.side when 'debit' then e.amount else -e.amount end) as amount,
         count(distinct coalesce(t.source_id, r.source_id)) filter (where coalesce(t.source_type, r.source_type) = 'expense') as expenses
    from public.fnd_ledger_entries e
    join public.fnd_ledger_accounts a on a.id = e.account_id
    join public.fnd_ledger_transactions t on t.id = e.txn_id
    left join public.fnd_ledger_transactions r on r.id = t.reverses_txn_id
    left join public.biz_expenses x on x.id = case when coalesce(t.source_type, r.source_type) = 'expense' then coalesce(t.source_id, r.source_id) end
    left join public.fnd_funds fu on fu.id = e.fund_id
   where (a.type = 'expense' or a.code = 'FIXED_ASSET') and public.fnd_is_manager(e.apartment_id)
   group by e.apartment_id, date_trunc('month', t.txn_date)::date, case when a.code = 'FIXED_ASSET' then 'capital' else 'operating' end, x.category_code, fu.code;

-- ═══ 2. Index ═══
create index if not exists fnd_txn_date_idx on public.fnd_ledger_transactions (apartment_id, txn_date);

-- ═══ 3. Privileges ═══
do $$
begin
  revoke all on public.biz_v_report_spending from public, anon, authenticated;
  grant select on public.biz_v_report_spending to authenticated;
  if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r'
             and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE')) then raise exception 'a client can write to a financial table'; end if;
end $$;
