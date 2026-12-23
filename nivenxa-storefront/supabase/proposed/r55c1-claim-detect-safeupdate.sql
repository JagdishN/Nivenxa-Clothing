-- NIVENXA LIVING: R55-C1, CORRECTION TO PACKAGE 7l (PROPOSED). Written 18 Dec 2026 after the hosted staging installation of 7l (history 101).
-- THE DEFECT: biz_i_claim_detect() empties its temporary match table with "delete from pg_temp.claim_match;" (no WHERE clause). Hosted Supabase loads
-- pg-safeupdate for API sessions, which refuses a DELETE without WHERE ("DELETE requires a WHERE clause", 21000). The function runs inside
-- biz_submit_expense() for every resident-funded expense, so on hosted staging no resident claim, and no resident-paid expense recorded by a manager, can be
-- submitted. The transaction is refused as a whole: nothing is written, nothing is posted. Local PostgreSQL has no pg-safeupdate, so every local suite passed.
-- Payable (vendor) expenses do not call the function and are not affected.
-- THE CORRECTION (one function, nothing else): the same statement with "where true". Body otherwise byte-identical. Settings (SECURITY DEFINER, empty
-- search path, volatile), owner and privileges (closed to every client: no EXECUTE for PUBLIC, anon or authenticated; the owner and, where Supabase's
-- default privileges grant it, service_role keep theirs) restated and checked.
-- UNCHANGED: every other function, table, view, policy and row. No data is changed.

-- precondition: package 7l installed and this function exactly the 7l body
do $$ begin
  if to_regprocedure('public.biz_i_claim_detect(uuid)') is null then raise exception 'R55-C1: package 7l is not installed (biz_i_claim_detect is missing)'; end if;
  if md5(replace((select prosrc from pg_proc where oid = 'public.biz_i_claim_detect(uuid)'::regprocedure), chr(13), '')) <> 'e2b035615dafe6c239f034a011314417' then raise exception 'R55-C1: biz_i_claim_detect is not the reviewed 7l body (already corrected, or changed since)'; end if;
end $$;

create or replace function public.biz_i_claim_detect(p_expense uuid) returns int language plpgsql volatile security definer set search_path = '' as $$
declare e public.biz_expenses; v_prev uuid; n int;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null or e.paid_by_flat_id is null then return 0; end if;
  -- candidates: every other expense of the apartment, except the voided original this claim corrects (biz_correct_expense)
  create temporary table if not exists pg_temp.claim_match (matched uuid, rule text) on commit drop;
  delete from pg_temp.claim_match where true; -- R55-C1: hosted Supabase (pg-safeupdate) refuses a DELETE without WHERE from API sessions
  insert into pg_temp.claim_match
  select o.id, 'same_flat_amount_7d' from public.biz_expenses o
   where o.apartment_id = e.apartment_id and o.id <> e.id and o.paid_by_flat_id = e.paid_by_flat_id and o.amount = e.amount and abs(o.expense_date - e.expense_date) <= 7
  union
  select o.id, 'same_vendor_amount_7d' from public.biz_expenses o
   where o.apartment_id = e.apartment_id and o.id <> e.id and nullif(lower(trim(e.vendor_name)), '') is not null and lower(trim(o.vendor_name)) = lower(trim(e.vendor_name)) and o.amount = e.amount and abs(o.expense_date - e.expense_date) <= 7
  union
  select distinct o.expense_id, 'same_document' from public.biz_expense_documents d join public.biz_expense_documents o on o.apartment_id = d.apartment_id and o.sha256 = d.sha256 and o.expense_id <> d.expense_id
   where d.expense_id = e.id and not exists (select 1 from public.biz_expense_document_removals r where r.document_id = d.id);
  delete from pg_temp.claim_match m using public.biz_expense_corrections c where c.original_expense_id = m.matched and c.replacement_expense_id = e.id;
  -- decision 3: a later claim references the earlier rejected (or voided) claim it follows
  v_prev := e.previous_claim_id;
  if v_prev is null then
    select o.id into v_prev from pg_temp.claim_match m join public.biz_expenses o on o.id = m.matched
     where o.status in ('rejected', 'voided') and (o.created_by = e.created_by or o.paid_by_flat_id = e.paid_by_flat_id) order by o.created_at desc, o.id limit 1;
    if v_prev is not null then update public.biz_expenses set previous_claim_id = v_prev where id = e.id; end if;
  end if;
  if v_prev is not null and not exists (select 1 from public.biz_expense_corrections c where c.original_expense_id = v_prev and c.replacement_expense_id = e.id) then
    insert into pg_temp.claim_match values (v_prev, 'previous_claim');
  end if;
  insert into public.biz_expense_duplicate_matches (expense_id, apartment_id, round, matched_expense_id, rule)
  select distinct e.id, e.apartment_id, e.claim_round, m.matched, m.rule from pg_temp.claim_match m on conflict do nothing;
  select count(distinct matched)::int into n from pg_temp.claim_match;
  return n;
end $$;

revoke all on function public.biz_i_claim_detect(uuid) from public, anon, authenticated;

-- self-check
do $$ begin
  if (select prosrc ~* 'delete from pg_temp\.claim_match;' from pg_proc where oid = 'public.biz_i_claim_detect(uuid)'::regprocedure) then raise exception 'R55-C1: the unqualified DELETE is still there'; end if;
  if (select not prosecdef or proconfig is distinct from array['search_path=""'] or pg_get_userbyid(proowner) <> 'postgres' or provolatile <> 'v' from pg_proc where oid = 'public.biz_i_claim_detect(uuid)'::regprocedure) then raise exception 'R55-C1: settings or owner wrong'; end if;
  if exists (select 1 from aclexplode((select coalesce(proacl, acldefault('f', proowner)) from pg_proc where oid = 'public.biz_i_claim_detect(uuid)'::regprocedure)) a where a.privilege_type = 'EXECUTE' and (a.grantee = 0 or pg_get_userbyid(a.grantee) in ('anon', 'authenticated'))) then raise exception 'R55-C1: the function is executable by a client role'; end if;
end $$;
