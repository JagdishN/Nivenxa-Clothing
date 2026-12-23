-- LIVING PACKAGE 7k (20261231999500): INITIAL REGIONAL SETTINGS (R50) AND APARTMENT LIFECYCLE AND ACTIVATION (R53). Revision 4, 16 December 2026.
-- PROPOSED. Built by tools/r50-r53/build.cjs, which embeds the EXACT committed strict reconciliation script (R49) and its SHA-256.
--
-- R50. The first regional settings of an apartment moving from earlier records may apply from a chosen date, bounded and explained:
--   fnd_apply_initial_settings(apartment, template, effective_from, cutover, reason): administrator only; only while the apartment has NO settings and NO ledger
--   transaction; the cutover is the first day of a month, at most one month after the apartment's LOCAL today (no limit on how far back: revision 3); the settings apply
--   from a date between the first day of the month before the cutover and the day before it, never after local today; a reason of 10 to 300 characters; the
--   cutover must match opening balances already being prepared. Who, the dates and why go to the audit record. Later changes keep using fnd_set_regional_config
--   and its unchanged guard. fnd_apply_regional_template no longer takes a client-chosen historical date (local today or yesterday only); the database owner is
--   not limited.
--
-- R53. LIFECYCLE, from database state only (biz_i_lifecycle; members read it through biz_v_apartment_lifecycle):
--   legacy           the apartment keeps its earlier records and workflows (no freeze, no opening balances in preparation); also every apartment without settings
--   migrating        its earlier records are frozen, or opening balances are being prepared
--   openings_posted  its opening balances are posted; it is not activated yet
--   active           activated after its cutover, OR a new apartment: regional settings and no earlier financial records, so nothing to migrate
--   EARLIER RECORDS (revision 3) means: the apartment ever had a row in any of the 14 earlier-record tables, or a non-zero earlier opening cash balance. It is kept as
--   a permanent mark (biz_earlier_record_marks): written for every such apartment at installation, and by the earlier-record guard whenever an earlier record is
--   written. Deleting earlier records never turns an existing apartment into a new one.
--   Revision 4: an apartment CREATED with a non-zero earlier opening cash balance is marked in the same transaction (living_lifecycle_mark), and the earlier-record
--   guard takes the apartment's lock (the one every posting takes) before it reads the lifecycle, so a posting can never slip in while an earlier record is
--   still being written: it waits, then sees the mark and is refused.
-- CONTROLS
--   1. Ledger: every new transaction except an opening balance needs an ACTIVE apartment (opening balances keep the package 6u guard: only from an approved batch).
--   2. New-system money records (bills, periods, payments, allocations, expenses, expense payments, adjustments, receipts, money entries, deposits, transfers,
--      late charges, recovery schedules, budget outcomes, water period snapshots, meter-fault charges, financial requests, payment requests and remainders): every
--      insert and update needs an ACTIVE apartment, except inside the opening-balance posting of the apartment's own APPROVED batch. Configuration, meter readings,
--      disputes and documents stay open during the migration.
--   3. Earlier (legacy) money records: writes need a LEGACY apartment, or one MIGRATING that still has its earlier records (the package 6u freeze then decides). An
--      apartment that is active in the new system, or new, can never write them again. Reading them is unchanged.
--   4. Activation: biz_activate_apartment(apartment, note, confirm), administrator only, on an apartment whose openings are posted. Under the apartment's lock it runs
--      the stored strict reconciliation (the exact R49 script, by SHA-256; no caller input reaches the SQL) and refuses unless shared integrity is PASS (any FAIL
--      anywhere refuses), this apartment is not NOT READY, settings apply on the day before the cutover and today, and earlier records are frozen and loaded as
--      history. It records the apartment, administrator, time, opening batch, cutover, script SHA-256 and the three results (apartment, shared integrity,
--      environment) with every check row; the record cannot change; a second call is a replay. biz_activation_preview shows the same without activating.
-- Nothing is activated by installing this package.
do $$ begin
  if to_regclass('public.biz_apartment_activations') is not null then raise exception 'this migration has already been applied'; end if;
  if to_regclass('public.biz_opening_batches') is null or to_regprocedure('public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)') is null then raise exception 'packages 6u to 7j must be applied first'; end if;
  if to_regprocedure('public.fnd_apply_initial_settings(uuid,text,date,date,text)') is not null then raise exception 'fnd_apply_initial_settings already exists'; end if;
end $$;

-- ═══ R50 ═══
create function public.fnd_i_local_today(p_timezone text) returns date language sql stable set search_path = '' as $$ select (now() at time zone p_timezone)::date $$;
revoke all on function public.fnd_i_local_today(text) from public, anon, authenticated;

create function public.fnd_apply_initial_settings(p_apartment uuid, p_template text, p_effective_from date, p_cutover date, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.fnd_regional_templates; v_today date; v_id uuid; v_batch date;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select * into t from public.fnd_regional_templates where code = p_template;
  if t.code is null then raise exception 'unknown regional template %', p_template using errcode = '22023'; end if;
  if exists (select 1 from public.fnd_apartment_settings where apartment_id = p_apartment) then raise exception 'this apartment already has regional settings; later changes use fnd_set_regional_config' using errcode = '55000'; end if;
  if exists (select 1 from public.fnd_ledger_transactions where apartment_id = p_apartment) then raise exception 'this apartment already has financial transactions' using errcode = '55000'; end if;
  v_today := public.fnd_i_local_today(t.timezone);
  if p_cutover is null or p_cutover <> date_trunc('month', p_cutover)::date then raise exception 'the cutover is the first day of a month' using errcode = '22023'; end if;
  if p_cutover > (date_trunc('month', v_today) + interval '1 month')::date then
    raise exception 'the cutover can be at most next month (local today %)', v_today using errcode = '22023'; end if;
  if p_effective_from is null or p_effective_from < (p_cutover - interval '1 month')::date or p_effective_from > p_cutover - 1 then
    raise exception 'the settings must apply from a date between % and % (the day before the cutover)', (p_cutover - interval '1 month')::date, p_cutover - 1 using errcode = '22023'; end if;
  if p_effective_from > v_today then raise exception 'the settings cannot start in the future (local today %)', v_today using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 10 or length(trim(p_reason)) > 300 then raise exception 'a reason of 10 to 300 characters is required' using errcode = '22023'; end if;
  select cutover_date into v_batch from public.biz_opening_batches where apartment_id = p_apartment and status <> 'cancelled';
  if v_batch is not null and v_batch <> p_cutover then raise exception 'the opening balances being prepared are for %', v_batch using errcode = '22023'; end if;
  insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, created_by)
  values (p_apartment, p_effective_from, t.country_code, t.currency_code, t.timezone, t.fy_start_month, t.fy_start_day, t.default_language, t.display_locale, t.area_unit, t.water_unit, t.payment_methods, auth.uid()) returning id into v_id;
  perform public.fnd_audit(p_apartment, 'initial_settings_applied', 'apartment_settings', v_id::text,
    jsonb_build_object('template', p_template, 'effective_from', p_effective_from, 'cutover', p_cutover, 'reason', trim(p_reason), 'local_today', v_today, 'timezone', t.timezone));
  return v_id;
end $$;
revoke all on function public.fnd_apply_initial_settings(uuid, text, date, date, text) from public, anon;
grant execute on function public.fnd_apply_initial_settings(uuid, text, date, date, text) to authenticated;

create or replace function public.fnd_apply_regional_template(p_apartment uuid, p_template text default 'IN', p_effective_from date default current_date) returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.fnd_regional_templates; v_id uuid; v_today date;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into t from public.fnd_regional_templates where code = p_template;
  if t.code is null then raise exception 'unknown regional template %', p_template using errcode = '22023'; end if;
  if exists (select 1 from public.fnd_apartment_settings where apartment_id = p_apartment) then raise exception 'templates apply to NEW apartments only; use fnd_set_regional_config' using errcode = '55000'; end if;
  v_today := public.fnd_i_local_today(t.timezone);
  -- a client may not choose a historical date here (that is fnd_apply_initial_settings, bounded and explained). session_user is the LOGIN role: a PostgREST request
  -- (authenticator) is limited; the database owner running a migration or a local test fixture is not
  if session_user not in (select r.rolname from pg_catalog.pg_roles r where r.rolsuper or r.rolname = 'postgres') and (p_effective_from is null or p_effective_from not between v_today - 1 and v_today) then
    raise exception 'the settings apply from today (%); an apartment moving from earlier records uses fnd_apply_initial_settings', v_today using errcode = '22023'; end if;
  insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, created_by)
  values (p_apartment, p_effective_from, t.country_code, t.currency_code, t.timezone, t.fy_start_month, t.fy_start_day, t.default_language, t.display_locale, t.area_unit, t.water_unit, t.payment_methods, auth.uid()) returning id into v_id;
  perform public.fnd_audit(p_apartment, 'regional_template_applied', 'apartment_settings', v_id::text, jsonb_build_object('template', p_template, 'effective_from', p_effective_from));
  return v_id;
end $$;

-- ═══ R53: stored reconciliation, activation record ═══
create table public.biz_recon_definitions (
  sha256 text primary key check (sha256 ~ '^[0-9a-f]{64}$'),
  body text not null,
  label text not null,
  installed_at timestamptz not null default clock_timestamp(),
  check (encode(sha256(convert_to(body, 'UTF8')), 'hex') = sha256)
);
alter table public.biz_recon_definitions enable row level security;
revoke all on public.biz_recon_definitions from public, anon, authenticated;
create trigger biz_recon_definitions_immutable before update or delete on public.biz_recon_definitions for each row execute function public.biz_i_forbid_change();
insert into public.biz_recon_definitions (sha256, body, label) values ('a9bda2a7989a3b921cf3e12826636f9dc4e45aaff053bd3f42790e9205d7f6d1', $recon$-- LIVING FINANCIAL ACCEPTANCE RECONCILIATION (strict). READ-ONLY: one SELECT. Run as the database owner AFTER the business packages (and any time after). Changes nothing; a FAIL names the check and the number of offending records, nothing is corrected automatically.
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
               left join lateral public.fnd_settings_on(a.id, current_date) s on true
               left join public.fnd_currencies cur on cur.code = s.currency_code),
d as (select apartment_id, dg from cfg where setting_id is not null and dg is not null),
acct as (select e.apartment_id, e.flat_id, ac.code, fu.kind as fund_kind, case e.side when 'debit' then e.amount else -e.amount end as signed, e.txn_id from public.fnd_ledger_entries e join public.fnd_ledger_accounts ac on ac.id = e.account_id join public.fnd_funds fu on fu.id = e.fund_id),
hist as (select p.flat_id, p.apartment_id, count(*) as batches, sum(b.net) as net from (select e.apartment_id, e.payment_id, e.batch_key, sum(case e.kind when 'release' then e.amount else -e.amount end) as net from (
             select x.apartment_id, x.payment_id, x.batch_key, x.kind, x.amount from public.biz_allocation_events x where x.mode in ('release', 'reallocation')
             union all   -- package 7g, when installed: a reallocation may also release or settle charge adjustments
             select y.apartment_id, y.payment_id, y.batch_key, y.kind, y.amount from xmltable('/table/row' passing query_to_xml(case when to_regclass('public.biz_adjustment_allocations') is null then 'select null::uuid as apartment_id, null::uuid as payment_id, null::text as batch_key, null::text as kind, null::numeric as amount where false'
               else 'select apartment_id, payment_id, batch_key, kind, amount from public.biz_adjustment_allocations where mode in (''release'', ''reallocation'')' end, false, false, '')
               columns apartment_id uuid path 'apartment_id', payment_id uuid path 'payment_id', batch_key text path 'batch_key', kind text path 'kind', amount numeric path 'amount') y) e group by e.apartment_id, e.payment_id, e.batch_key) b join public.biz_resident_payments p on p.id = b.payment_id
           where b.net <> 0 and not exists (select 1 from public.fnd_ledger_transactions t where t.apartment_id = b.apartment_id and t.idempotency_key = 'biz:realloc:' || b.batch_key || ':' || b.payment_id::text) group by p.flat_id, p.apartment_id),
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
$recon$, 'financial-acceptance-reconciliation.sql, R49 (commit 03694b0)');

create table public.biz_apartment_activations (
  apartment_id uuid primary key references public.living_apartments (id) on delete restrict,
  opening_batch_id uuid not null unique references public.biz_opening_batches (id) on delete restrict,
  cutover_date date not null,
  activated_by uuid not null,
  activated_at timestamptz not null default now(),
  note text not null check (length(trim(note)) >= 10),
  recon_sha256 text not null references public.biz_recon_definitions (sha256) on delete restrict,
  apartment_result text not null check (apartment_result = 'READY'),
  shared_integrity text not null check (shared_integrity = 'PASS'),
  environment_result text not null check (environment_result in ('PASS', 'NOT READY', 'HISTORICAL')),
  evidence jsonb not null
);
alter table public.biz_apartment_activations enable row level security;
revoke all on public.biz_apartment_activations from public, anon, authenticated;
grant select on public.biz_apartment_activations to authenticated;
create policy biz_apartment_activations_manager_read on public.biz_apartment_activations for select to authenticated using (public.fnd_is_manager(apartment_id));
create trigger biz_apartment_activations_immutable before update or delete on public.biz_apartment_activations for each row execute function public.biz_i_forbid_change();

-- ═══ R53: lifecycle ═══
-- an apartment that has ever had earlier financial records (revision 3): written once, never changed or removed; no client access
create table public.biz_earlier_record_marks (
  apartment_id uuid primary key references public.living_apartments (id) on delete restrict,
  marked_at timestamptz not null default now(),
  source text not null check (source in ('installation', 'earlier_record'))
);
alter table public.biz_earlier_record_marks enable row level security;
revoke all on public.biz_earlier_record_marks from public, anon, authenticated;
create trigger biz_earlier_record_marks_immutable before update or delete on public.biz_earlier_record_marks for each row execute function public.biz_i_forbid_change();
do $$
declare t text;
begin
  insert into public.biz_earlier_record_marks (apartment_id, source) select a.id, 'installation' from public.living_apartments a where coalesce(a.opening_cash_balance, 0) <> 0 on conflict do nothing;
  foreach t in array array['living_maintenance_months', 'living_flat_ledger', 'living_payments', 'living_expenses', 'living_reimbursement_settlements', 'living_advance_transfers', 'living_water_readings', 'living_water_bill_snapshots', 'living_water_supply_costs',
                           'living_financial_statements', 'living_event_collections', 'living_event_expenses', 'living_slab_configs', 'living_tanker_rates'] loop
    execute format('insert into public.biz_earlier_record_marks (apartment_id, source) select distinct x.apartment_id, %L from public.%I x where x.apartment_id is not null on conflict do nothing', 'installation', t);
  end loop;
end $$;
create function public.biz_i_has_earlier_records(p_apartment uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.biz_earlier_record_marks k where k.apartment_id = p_apartment)
$$;
create function public.biz_i_lifecycle(p_apartment uuid) returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.biz_apartment_activations a where a.apartment_id = p_apartment) then 'active'
    when exists (select 1 from public.biz_opening_batches b where b.apartment_id = p_apartment and b.status = 'posted') then 'openings_posted'
    when exists (select 1 from public.biz_legacy_freeze f where f.apartment_id = p_apartment and f.lifted_at is null)
      or exists (select 1 from public.biz_opening_batches b where b.apartment_id = p_apartment and b.status <> 'cancelled') then 'migrating'
    when exists (select 1 from public.fnd_apartment_settings s where s.apartment_id = p_apartment) and not public.biz_i_has_earlier_records(p_apartment) then 'active'
    else 'legacy' end
$$;
revoke all on function public.biz_i_has_earlier_records(uuid), public.biz_i_lifecycle(uuid) from public, anon, authenticated;

-- the view repeats biz_i_lifecycle inline (a view calls functions with the CALLER's rights, and the internal functions stay closed to clients); the DB test proves both always agree
create view public.biz_v_apartment_lifecycle with (security_barrier = true) as
  select q.apartment_id,
         case when q.activated_at is not null then 'active'
              when q.opening_status = 'posted' then 'openings_posted'
              when q.frozen or q.opening_status is not null then 'migrating'
              when q.has_settings and not q.has_earlier_records then 'active'
              else 'legacy' end as state,
         q.opening_batch_id, q.cutover_date, q.opening_status, q.activated_at, q.has_earlier_records
    from (select a.id as apartment_id, b.id as opening_batch_id, b.cutover_date, b.status as opening_status, x.activated_at,
                 exists (select 1 from public.biz_legacy_freeze f where f.apartment_id = a.id and f.lifted_at is null) as frozen,
                 exists (select 1 from public.fnd_apartment_settings s where s.apartment_id = a.id) as has_settings,
                 exists (select 1 from public.biz_earlier_record_marks k where k.apartment_id = a.id) as has_earlier_records
            from public.living_apartments a
            left join public.biz_opening_batches b on b.apartment_id = a.id and b.status <> 'cancelled'
            left join public.biz_apartment_activations x on x.apartment_id = a.id
           where public.fnd_is_member(a.id)) q;
revoke all on public.biz_v_apartment_lifecycle from public, anon, authenticated;
grant select on public.biz_v_apartment_lifecycle to authenticated;

-- ═══ R53: controls ═══
-- 1. ledger
create function public.biz_i_activation_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  if new.kind = 'opening' then return new; end if;   -- package 6u decides who may post an opening balance
  s := public.biz_i_lifecycle(new.apartment_id);
  if s <> 'active' then raise exception 'this apartment is not active in the new system (%): nothing but its opening balances can be posted yet', s using errcode = '55000'; end if;
  return new;
end $$;
revoke all on function public.biz_i_activation_guard() from public, anon, authenticated;
create trigger biz_activation_guard before insert on public.fnd_ledger_transactions for each row execute function public.biz_i_activation_guard();

-- 2. new-system money records
create function public.biz_i_lifecycle_records_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new); v_apt uuid := (to_jsonb(new)->>'apartment_id')::uuid; s text;
begin
  if v_apt is null then return new; end if;
  s := public.biz_i_lifecycle(v_apt);
  if s = 'active' then return new; end if;
  -- the opening-balance posting (biz_opening_post) of this apartment's own APPROVED batch, and ONLY the records it creates: the brought-forward period and its bills,
  -- expenses recognised by an opening entry with their recovery schedules, deposits held at the cutover. Nothing else, even with the marker set.
  if exists (select 1 from public.biz_opening_batches b where b.id::text = current_setting('biz.opening_batch', true) and b.apartment_id = v_apt and b.status = 'approved')
     and (case tg_table_name
           when 'biz_maint_periods' then j->>'period_kind' = 'opening'
           when 'biz_maint_bills' then exists (select 1 from public.biz_maint_periods p where p.id = (j->>'period_id')::uuid and p.period_kind = 'opening')
           when 'biz_maint_publications' then exists (select 1 from public.biz_maint_periods p where p.id = (j->>'period_id')::uuid and p.period_kind = 'opening')
           when 'biz_maint_bill_items' then exists (select 1 from public.biz_maint_bills x join public.biz_maint_periods p on p.id = x.period_id where x.id = (j->>'bill_id')::uuid and p.period_kind = 'opening')
           when 'biz_expenses' then exists (select 1 from public.fnd_ledger_transactions t where t.id = (j->>'recognised_txn_id')::uuid and t.kind = 'opening')
           when 'biz_recovery_schedules' then exists (select 1 from public.biz_expenses e join public.fnd_ledger_transactions t on t.id = e.recognised_txn_id where e.id = (j->>'expense_id')::uuid and t.kind = 'opening')
           when 'biz_recovery_instalments' then exists (select 1 from public.biz_recovery_schedules r join public.biz_expenses e on e.id = r.expense_id join public.fnd_ledger_transactions t on t.id = e.recognised_txn_id where r.id = (j->>'schedule_id')::uuid and t.kind = 'opening')
           when 'biz_deposits' then j->>'source' = 'opening' and j->>'opening_item_id' is not null
           else false end) then return new; end if;
  raise exception 'this apartment is not active in the new system (%): money records cannot be created or changed yet', s using errcode = '55000';
end $$;
revoke all on function public.biz_i_lifecycle_records_guard() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['biz_maint_periods', 'biz_maint_bills', 'biz_maint_bill_items', 'biz_maint_adjustments', 'biz_maint_publications', 'biz_resident_payments', 'biz_payment_allocations',
                           'biz_allocation_events', 'biz_adjustment_allocations', 'biz_bill_adjustments', 'biz_expenses', 'biz_expense_payments', 'biz_recovery_schedules', 'biz_recovery_instalments',
                           'biz_money_entries', 'biz_receipts', 'biz_deposits', 'biz_advance_transfers', 'biz_late_charges', 'biz_late_charge_adjustments', 'biz_late_charge_allocations',
                           'biz_late_charge_batches', 'biz_budget_outcomes', 'biz_water_period_snapshots', 'biz_meter_fault_charges', 'biz_financial_requests', 'biz_payment_requests', 'biz_payment_remainders'] loop
    if to_regclass('public.' || t) is null or not exists (select 1 from pg_attribute where attrelid = ('public.' || t)::regclass and attname = 'apartment_id' and not attisdropped) then
      raise exception 'expected table % with apartment_id', t; end if;
    execute format('create trigger biz_lifecycle_guard before insert or update on public.%I for each row execute function public.biz_i_lifecycle_records_guard()', t);
  end loop;
end $$;

-- 3. earlier (legacy) money records
create function public.biz_i_legacy_lifecycle_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare k text := case when tg_table_name = 'living_apartments' then 'id' else 'apartment_id' end; v uuid; s text;
begin
  foreach v in array array[case when tg_op <> 'INSERT' then (to_jsonb(old)->>k)::uuid end, case when tg_op <> 'DELETE' then (to_jsonb(new)->>k)::uuid end] loop
    continue when v is null;
    -- revision 4: the apartment's lock, held to the end of the transaction, BEFORE the lifecycle is read: a posting of this apartment (fnd_post_transaction and
    -- every biz_ money function take the same lock) cannot interleave with an earlier record being written; it waits and then sees this record's mark
    perform pg_advisory_xact_lock(hashtextextended('fnd:' || v::text, 0));
    s := public.biz_i_lifecycle(v);
    if s = 'legacy' or (s = 'migrating' and public.biz_i_has_earlier_records(v)) then continue; end if;   -- the package 6u freeze decides for a migrating apartment
    raise exception 'this apartment uses the new billing system (%): its earlier financial records cannot be written', s using errcode = '55000';
  end loop;
  -- an earlier financial record is being written: the apartment has earlier records from now on, whatever happens to the row later (revision 3)
  if tg_op <> 'DELETE' and tg_table_name <> 'living_bill_documents' and (tg_table_name <> 'living_apartments' or coalesce((to_jsonb(new)->>'opening_cash_balance')::numeric, 0) <> 0) then
    insert into public.biz_earlier_record_marks (apartment_id, source) values ((to_jsonb(new)->>k)::uuid, 'earlier_record') on conflict do nothing;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.biz_i_legacy_lifecycle_guard() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['living_maintenance_months', 'living_flat_ledger', 'living_payments', 'living_expenses', 'living_reimbursement_settlements', 'living_advance_transfers', 'living_water_readings', 'living_water_bill_snapshots', 'living_water_supply_costs',
                           'living_financial_statements', 'living_event_collections', 'living_event_expenses', 'living_slab_configs', 'living_tanker_rates'] loop
    execute format('create trigger living_lifecycle_guard before insert or update or delete on public.%I for each row execute function public.biz_i_legacy_lifecycle_guard()', t);
  end loop;
end $$;
create trigger living_lifecycle_guard before update or delete on public.living_bill_documents for each row execute function public.biz_i_legacy_lifecycle_guard();
create trigger living_lifecycle_guard before update on public.living_apartments for each row
  when (old.flat_split is distinct from new.flat_split or old.shared_cost_divisor is distinct from new.shared_cost_divisor or old.opening_cash_balance is distinct from new.opening_cash_balance) execute function public.biz_i_legacy_lifecycle_guard();
-- revision 4: an apartment created with a non-zero earlier opening cash balance (clients may insert apartments directly) is marked in the same transaction. AFTER
-- INSERT: the mark references the apartment row. A new apartment is always legacy at this point, so this trigger never refuses; it only writes the mark.
create trigger living_lifecycle_mark after insert on public.living_apartments for each row
  when (coalesce(new.opening_cash_balance, 0) <> 0) execute function public.biz_i_legacy_lifecycle_guard();

-- an apartment already working in the new system cannot go back to migrating: opening balances come before any other transaction
create function public.biz_i_opening_lifecycle_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.biz_apartment_activations where apartment_id = new.apartment_id) then raise exception 'this apartment is already active in the new system' using errcode = '55000'; end if;
  if exists (select 1 from public.fnd_ledger_transactions where apartment_id = new.apartment_id and kind <> 'opening') then
    raise exception 'this apartment already has transactions in the new system; opening balances come first' using errcode = '55000'; end if;
  return new;
end $$;
revoke all on function public.biz_i_opening_lifecycle_guard() from public, anon, authenticated;
create trigger biz_opening_lifecycle_guard before insert on public.biz_opening_batches for each row execute function public.biz_i_opening_lifecycle_guard();

-- 4. activation
create function public.biz_i_activation_status(p_apartment uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.biz_recon_definitions; b public.biz_opening_batches; v_rows jsonb; v_integrity text; v_overall text; v_others jsonb; v_self boolean; v_legacy boolean; v_state text; v_reasons text[] := '{}';
begin
  select * into r from public.biz_recon_definitions order by installed_at desc, sha256 limit 1;
  if r.sha256 is null or encode(sha256(convert_to(r.body, 'UTF8')), 'hex') <> r.sha256 then raise exception 'the stored reconciliation is missing or altered' using errcode = 'XX000'; end if;
  -- the stored, checksummed script only: nothing from the caller reaches this statement
  execute 'select jsonb_agg(jsonb_build_object(''seq'', q.seq, ''status'', q.status, ''detail'', q.detail) order by q.seq) from (' || regexp_replace(r.body, ';\s*$', '') || ') q' into v_rows;
  select x->>'status' into v_integrity from jsonb_array_elements(v_rows) x where (x->>'seq')::int = 1;
  select x->>'status' into v_overall from jsonb_array_elements(v_rows) x where (x->>'seq')::int = 0;
  select coalesce(jsonb_agg(x->>'detail'), '[]') into v_others from jsonb_array_elements(v_rows) x where x->>'status' = 'NOT READY' and (x->>'seq')::int >= 3 and x->>'detail' not like 'apartment=' || p_apartment::text || '%';
  select exists (select 1 from jsonb_array_elements(v_rows) x where x->>'status' = 'NOT READY' and (x->>'seq')::int >= 3 and x->>'detail' like 'apartment=' || p_apartment::text || '%') into v_self;
  select * into b from public.biz_opening_batches where apartment_id = p_apartment and status <> 'cancelled';
  v_legacy := public.biz_i_has_earlier_records(p_apartment);
  v_state := public.biz_i_lifecycle(p_apartment);
  if v_state <> 'openings_posted' then v_reasons := v_reasons || ('the apartment is ' || v_state || ', not waiting for activation after posted opening balances'); end if;
  if v_integrity is distinct from 'PASS' then v_reasons := v_reasons || ('shared integrity is ' || coalesce(v_integrity, 'unknown') || ' (any failure in any apartment refuses activation)'); end if;
  if v_self then v_reasons := v_reasons || 'this apartment is NOT READY in the reconciliation'::text; end if;
  if b.id is not null and (public.fnd_settings_on(p_apartment, b.cutover_date - 1)).id is null then v_reasons := v_reasons || 'no settings apply on the day before the cutover'::text; end if;
  if (public.fnd_settings_on(p_apartment, current_date)).id is null then v_reasons := v_reasons || 'no settings apply today'::text; end if;
  if v_legacy and not exists (select 1 from public.biz_legacy_freeze where apartment_id = p_apartment and lifted_at is null) then v_reasons := v_reasons || 'the earlier records are not frozen'::text; end if;
  if v_legacy and b.run_id is null then v_reasons := v_reasons || 'the earlier records have not been loaded as history'::text; end if;
  return jsonb_build_object(
    'apartment', jsonb_build_object('apartment_id', p_apartment, 'state', v_state, 'opening_batch_id', b.id, 'cutover_date', b.cutover_date, 'result', case when cardinality(v_reasons) = 0 then 'READY' else 'NOT READY' end, 'reasons', to_jsonb(v_reasons), 'has_earlier_records', v_legacy),
    'shared_integrity', v_integrity,
    'environment', jsonb_build_object('overall', v_overall, 'not_ready_elsewhere', v_others),
    'recon_sha256', r.sha256, 'recon_label', r.label, 'checks', v_rows, 'evaluated_at', clock_timestamp());
end $$;
revoke all on function public.biz_i_activation_status(uuid) from public, anon, authenticated;

create function public.biz_activation_preview(p_apartment uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  return public.biz_i_activation_status(p_apartment) - 'checks';
end $$;
revoke all on function public.biz_activation_preview(uuid) from public, anon;
grant execute on function public.biz_activation_preview(uuid) to authenticated;

create function public.biz_activate_apartment(p_apartment uuid, p_note text, p_confirm boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s jsonb; a public.biz_apartment_activations;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  -- the apartment's lock (the same one every posting of this apartment takes): two activations, or an activation and a change to its records, cannot interleave
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select * into a from public.biz_apartment_activations where apartment_id = p_apartment;
  if a.apartment_id is not null then return jsonb_build_object('apartment_id', p_apartment, 'activated_at', a.activated_at, 'replayed', true); end if;
  if p_confirm is distinct from true then raise exception 'confirm explicitly: activation cannot be undone' using errcode = '22023'; end if;
  if p_note is null or length(trim(p_note)) < 10 then raise exception 'a note of at least 10 characters is required' using errcode = '22023'; end if;
  s := public.biz_i_activation_status(p_apartment);
  if s->'apartment'->>'result' <> 'READY' then raise exception 'not ready: %', (select string_agg(x, '; ') from jsonb_array_elements_text(s->'apartment'->'reasons') x) using errcode = '55000'; end if;
  insert into public.biz_apartment_activations (apartment_id, opening_batch_id, cutover_date, activated_by, note, recon_sha256, apartment_result, shared_integrity, environment_result, evidence)
  values (p_apartment, (s->'apartment'->>'opening_batch_id')::uuid, (s->'apartment'->>'cutover_date')::date, auth.uid(), trim(p_note), s->>'recon_sha256', s->'apartment'->>'result', s->>'shared_integrity', s->'environment'->>'overall', s) returning * into a;
  perform public.fnd_audit(p_apartment, 'apartment_activated', 'apartment', p_apartment::text, jsonb_build_object('opening_batch', a.opening_batch_id, 'cutover', a.cutover_date, 'recon_sha256', a.recon_sha256,
    'apartment_result', a.apartment_result, 'shared_integrity', a.shared_integrity, 'environment_result', a.environment_result, 'note', a.note));
  return jsonb_build_object('apartment_id', p_apartment, 'activated_at', a.activated_at, 'opening_batch_id', a.opening_batch_id, 'apartment_result', a.apartment_result, 'shared_integrity', a.shared_integrity, 'environment', s->'environment');
end $$;
revoke all on function public.biz_activate_apartment(uuid, text, boolean) from public, anon;
grant execute on function public.biz_activate_apartment(uuid, text, boolean) to authenticated;
