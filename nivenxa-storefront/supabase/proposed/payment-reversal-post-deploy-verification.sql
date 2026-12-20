-- LIVING PAYMENT REVERSAL (package 7p, 20261231999910, CR-13): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if every check passes.
-- The behaviour is proved by the DB test living-reversal-after-reallocation-test.
with checks(seq, name, status, detail) as (
  select 10, 'both reversals check the advance first, then reverse everything the payment posted later', case when (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.biz_i_reverse_resident_payment_exec(uuid,text,text,date)'), to_regprocedure('public.biz_i_reverse_expense_payment_exec(uuid,text,text,date)'))
    and p.prosrc like '%public.biz_i_payment_reversal_check(%' and p.prosrc like '%public.biz_i_reverse_payment_moves(%') = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the helpers and both reversals have the owner''s rights, a fixed search_path, and nobody may call them', case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_i_payment_moves', 'biz_i_payment_reversal_check', 'biz_i_reverse_payment_moves', 'biz_i_reverse_resident_payment_exec', 'biz_i_reverse_expense_payment_exec')
    and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'reallocating a payment and placing held-back money take the posting lock first, and signed-in people may still call them', case when (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.biz_reallocate_payment(uuid,text,jsonb,jsonb,text)'), to_regprocedure('public.biz_apply_unapplied_money(uuid,text,jsonb,numeric,text)'))
    and position('pg_advisory_xact_lock' in p.prosrc) < position('for update' in p.prosrc) and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')) = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the payment list leaves out reversal entries, keeps its barrier, and shows a resident only the own flats', case when pg_get_viewdef('public.biz_v_payment_settlements'::regclass) like '%<> ''reversal''::text%' and pg_get_viewdef('public.biz_v_payment_settlements'::regclass) like '%fnd_my_flat_ids(rp.apartment_id)%'
    and (select reloptions::text from pg_class where oid = 'public.biz_v_payment_settlements'::regclass) like '%security_barrier=true%' then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the newest stored reconciliation is the corrected version, unaltered; the earlier version is kept', case when (select sha256 = encode(sha256(convert_to(body, 'UTF8')), 'hex') and body like '%p.status = ''posted'' and not exists (select 1 from public.fnd_ledger_transactions t where%' from public.biz_recon_definitions order by installed_at desc, sha256 limit 1)
    and exists (select 1 from public.biz_recon_definitions where sha256 = 'a9bda2a7989a3b921cf3e12826636f9dc4e45aaff053bd3f42790e9205d7f6d1') then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'no ledger entry was written by the installation', case when not exists (select 1 from public.fnd_ledger_transactions where xmin = pg_current_xact_id()::xid) then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: payment reversal post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
