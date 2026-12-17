-- LIVING RESIDENT EXPENSE CLAIMS (package 7l, 20261231999700): RE-ENABLE after resident-claims-forward-recovery.sql, once the defect is understood. Grants EXECUTE on the three functions back to signed-in users only.
-- Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_expense_events') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_return_expense(uuid,text)', 'public.biz_update_expense_claim(uuid,numeric,date,text,text,text,uuid)', 'public.biz_review_duplicate(uuid,text,text)'] loop
    execute format('revoke all on function %s from public, anon', s);
    execute format('grant execute on function %s to authenticated', s);
  end loop;
end $$;
commit;
