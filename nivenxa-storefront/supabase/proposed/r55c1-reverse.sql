-- NIVENXA LIVING: R55-C1 REVERSE. Restores the 7l body of biz_i_claim_detect() exactly (which brings the hosted defect back: resident-funded expenses cannot be
-- submitted on hosted Supabase). Use only if the correction itself causes a problem; the forward path is preferred.
do $$ begin
  if (select prosrc !~ 'delete from pg_temp\.claim_match where true;' from pg_proc where oid = 'public.biz_i_claim_detect(uuid)'::regprocedure) then raise exception 'R55-C1 reverse: the corrected body is not in place (nothing to reverse)'; end if;
end $$;

create or replace function public.biz_i_claim_detect(p_expense uuid) returns int language plpgsql volatile security definer set search_path = '' as $$
declare e public.biz_expenses; v_prev uuid; n int;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null or e.paid_by_flat_id is null then return 0; end if;
  -- candidates: every other expense of the apartment, except the voided original this claim corrects (biz_correct_expense)
  create temporary table if not exists pg_temp.claim_match (matched uuid, rule text) on commit drop;
  delete from pg_temp.claim_match;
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
do $$ begin
  if md5(replace((select prosrc from pg_proc where oid = 'public.biz_i_claim_detect(uuid)'::regprocedure), chr(13), '')) <> 'e2b035615dafe6c239f034a011314417' then raise exception 'R55-C1 reverse: body not restored'; end if;
end $$;
