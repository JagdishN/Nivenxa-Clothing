-- LIVING RESIDENT EXPENSE CLAIMS (package 7l, 20261231999700): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if every check passes.
-- The behaviour (states, rounds, who may decide, duplicates, reuse of documents, settlement, views, isolation, concurrency) is proved by the DB test living-resident-claims, signed in.
with tb(t) as (select unnest(array['biz_expense_events', 'biz_expense_duplicate_matches', 'biz_expense_duplicate_reviews', 'biz_expense_round_policies'])),
pub(s) as (select unnest(array['public.biz_return_expense(uuid,text)', 'public.biz_update_expense_claim(uuid,numeric,date,text,text,text,uuid)', 'public.biz_review_duplicate(uuid,text,text)', 'public.biz_claim_decision_status(uuid)'])),
inn(s) as (select unnest(array['public.biz_i_claim_block(uuid,uuid)', 'public.biz_i_claim_event(uuid,uuid,integer,text,text,jsonb)', 'public.biz_i_claim_detect(uuid)'])),
rep(s, marker) as (values ('public.biz_submit_expense(uuid)', 'biz_i_claim_detect'), ('public.biz_approve_expense(uuid)', 'biz_i_claim_block'), ('public.biz_reject_expense(uuid,text)', 'biz_i_claim_block'),
  ('public.biz_add_expense_document(uuid,text,text,text,bigint)', 'only the person who made that claim'), ('public.biz_expense_doc_access(text,boolean)', '''returned'''), ('public.biz_remove_expense_document(uuid,text)', '''returned''')),
vw(v) as (select unnest(array['biz_v_my_expense_claims', 'biz_v_my_claim_settlements', 'biz_v_my_claim_events', 'biz_v_expense_claim_review'])),
-- 7l's installation time from the runner's history, read at run time (query_to_xml) so this check also parses on a database without nivenxa_ops
h7l(f) as (select case when to_regclass('nivenxa_ops.migration_history') is null then null else
        (xpath('/row/f/text()', query_to_xml('select max(finished_at)::text as f from nivenxa_ops.migration_history where file_name = ''20261231999700_living_resident_expense_claims.sql'' and status = ''committed''', false, true, '')))[1]::text::timestamptz end),
rc90(bad) as (select concat_ws(' ',
    case when exists (select 1 from public.biz_expenses e
                      where (case when (select f from h7l) is not null
                                  then e.created_at < (select f from h7l)
                                  else not exists (select 1 from public.biz_expense_events v where v.expense_id = e.id) end)
                        and (e.claim_round <> 1 or e.suspected_duplicate or e.status = 'returned'
                             or (e.previous_claim_id is not null and to_regclass('nivenxa_ops.migration_history') is not null)
                             or exists (select 1 from public.biz_expense_approvals a where a.expense_id = e.id and a.round <> 1))) then 'a:pre-7l-record-changed' end,
    case when exists (select 1 from public.biz_expenses e where e.claim_round > 1 and (
                        not exists (select 1 from public.biz_expense_events v where v.expense_id = e.id and v.round = e.claim_round - 1 and v.action = 'returned')
                        or not exists (select 1 from public.biz_expense_events v where v.expense_id = e.id and v.round = e.claim_round and v.action = 'resubmitted'))) then 'b:round-without-return-and-resubmission' end,
    case when exists (select 1 from public.biz_expenses e where e.status = 'returned'
                        and not exists (select 1 from public.biz_expense_events v where v.expense_id = e.id and v.round = e.claim_round and v.action = 'returned')) then 'c:returned-without-event' end,
    case when exists (select 1 from public.biz_expense_approvals a join public.biz_expenses e on e.id = a.expense_id where a.round > e.claim_round) then 'd:approval-in-later-round' end,
    case when exists (select 1 from public.biz_expenses e where e.suspected_duplicate
                        and not exists (select 1 from public.biz_expense_duplicate_matches m where m.expense_id = e.id and m.round = e.claim_round)
                        and not exists (select 1 from public.biz_expense_events v where v.expense_id = e.id and v.round = e.claim_round and v.action = 'duplicate_flagged')) then 'e:flag-without-evidence' end,
    case when exists (select 1 from public.biz_expenses e join public.biz_expenses o on o.id = e.previous_claim_id where o.status not in ('rejected', 'voided')) then 'f:linked-to-live-claim' end)),
checks(seq, name, status, detail) as (
  select 10, 'the four new tables exist with row-level security, and no client (anon, signed-in) holds any privilege on them', case when (select count(*) from tb join pg_class c on c.oid = to_regclass('public.' || tb.t) where c.relrowsecurity
      and not has_table_privilege('anon', c.oid, 'SELECT') and not has_table_privilege('authenticated', c.oid, 'SELECT') and not has_table_privilege('authenticated', c.oid, 'INSERT') and not has_table_privilege('authenticated', c.oid, 'UPDATE') and not has_table_privilege('authenticated', c.oid, 'DELETE')) = 4 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the four new tables are append-only: a change, deletion or truncation is refused', case when (select count(*) from tb join pg_trigger g on g.tgrelid = to_regclass('public.' || tb.t) and not g.tgisinternal and g.tgfoid = 'public.biz_i_forbid_change()'::regprocedure
      and g.tgname in (tb.t || '_immutable', tb.t || '_no_truncate')) = 8 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the new expense columns exist; the states include returned; a returned expense needs its reason', case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'biz_expenses' and column_name in ('claim_round', 'suspected_duplicate', 'previous_claim_id', 'returned_by', 'returned_at', 'returned_reason')) = 6
      and position('returned' in pg_get_constraintdef((select oid from pg_constraint where conrelid = 'public.biz_expenses'::regclass and conname = 'biz_expenses_status_check'))) > 0
      and exists (select 1 from pg_constraint where conrelid = 'public.biz_expenses'::regclass and conname = 'biz_expenses_returned_check') and exists (select 1 from pg_constraint where conrelid = 'public.biz_expenses'::regclass and conname = 'biz_expenses_previous_claim_fk') then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'approvals are counted per round: the unique key is (expense, approver, decision, round), the old key is gone', case when exists (select 1 from pg_constraint where conrelid = 'public.biz_expense_approvals'::regclass and conname = 'biz_expense_approvals_round_key' and pg_get_constraintdef(oid) = 'UNIQUE (expense_id, approver, decision, round)')
      and not exists (select 1 from pg_constraint where conrelid = 'public.biz_expense_approvals'::regclass and conname = 'biz_expense_approvals_expense_id_approver_decision_key') then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the four new client functions are SECURITY DEFINER with an empty search_path, callable by signed-in users, not by anonymous users or PUBLIC',
    case when (select count(*) from pub join pg_proc p on p.oid = to_regprocedure(pub.s) where p.prosecdef and p.proconfig @> array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')
                 and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) = 4 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the three internal functions have an empty search_path and are closed to every client', case when (select count(*) from inn join pg_proc p on p.oid = to_regprocedure(inn.s) where p.proconfig @> array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')) = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'the six replaced functions keep their signatures, are SECURITY DEFINER with an empty search_path, closed to anonymous users, and are the new versions', case when (select count(*) from rep join pg_proc p on p.oid = to_regprocedure(rep.s) where p.prosecdef and p.proconfig @> array['search_path=""']
      and not has_function_privilege('anon', p.oid, 'EXECUTE') and position(rep.marker in p.prosrc) > 0) = 6 then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(rep.s, ', ') from rep left join pg_proc p on p.oid = to_regprocedure(rep.s) where p.oid is null or position(rep.marker in p.prosrc) = 0), '')
  union all
  select 80, 'the four views are security barriers, readable by signed-in users only', case when (select count(*) from vw join pg_class c on c.oid = to_regclass('public.' || vw.v) where c.reloptions @> array['security_barrier=true'] and has_table_privilege('authenticated', c.oid, 'SELECT') and not has_table_privilege('anon', c.oid, 'SELECT')
      and not has_table_privilege('authenticated', c.oid, 'INSERT')) = 4 then 'PASS' else 'FAIL' end, ''
  union all
  -- Check 90 is LIFECYCLE-AWARE since 18 Dec 2026 (the text as installed is in verification-history/resident-claims-post-deploy-verification.as-installed.sql).
  -- Installation time (no claim event exists yet): the original assertion, unchanged: every expense in round 1, none flagged, returned or linked, every approval in round 1.
  -- Once claims are in use the same meaning is asserted PERMANENTLY for the records that existed before 7l, and the claim records must be internally consistent:
  --   a. expenses created before 7l's installation (its migration-history entry; without a history table: expenses with no claim event) are still round 1,
  --      unflagged and not returned (and, with the history entry, unlinked), and their approvals are all round 1;
  --   b. a claim in round n > 1 was returned in round n-1 and resubmitted in round n;  c. a returned claim has its 'returned' event in its current round;
  --   d. no approval is in a later round than its expense;  e. a flagged claim has a match row or a 'duplicate_flagged' event in its current round;
  --   f. a claim linked to an earlier claim is linked to a rejected or voided one.  Any breach is a FAIL; the detail names the rules broken and the state.
  select 90, 'existing records keep their meaning: at installation every expense is in round 1, none flagged, returned or linked; once claims are in use, the records that existed before 7l still are, and every claim''s rounds, returns, approvals, flags and links agree with its recorded history',
    case when not exists (select 1 from public.biz_expense_events) then
           case when not exists (select 1 from public.biz_expenses where claim_round <> 1 or suspected_duplicate or status = 'returned' or previous_claim_id is not null)
                 and not exists (select 1 from public.biz_expense_approvals where round <> 1) then 'PASS' else 'FAIL' end
         when (select bad from rc90) = '' then 'PASS' else 'FAIL' end,
    case when not exists (select 1 from public.biz_expense_events) then 'installation time (no claim event yet)' else 'claims in use; ' || coalesce(nullif((select bad from rc90), ''), 'all rules hold') end
  union all
  select 100, 'no internal financial function is callable by a client', case when not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then 'PASS' else 'FAIL' end, ''
  union all
  select 110, 'informational: expenses by state (unchanged by this package)', 'INFO', (select coalesce(string_agg(status || '=' || n, ' ' order by status), 'none') from (select status, count(*) n from public.biz_expenses group by 1) x)
  union all
  select 120, 'informational: size of the ledger (unchanged by this package)', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: resident-claims post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
