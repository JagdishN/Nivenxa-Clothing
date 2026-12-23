-- LIVING INDEPENDENT OPENING-BALANCE REVIEWER (package 6z, 20261231910000): RE-ENABLE after opening-reviewer-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted to signed-in users.
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_opening_reviewers') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_opening_reviewers', 'public.biz_opening_review_log']::text[] loop
    if not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    execute format('grant select on %s to authenticated', s);
  end loop;
  foreach s in array array['public.biz_v_opening_reviewers', 'public.biz_v_opening_review_log', 'public.biz_v_my_reviews', 'public.biz_v_review_items', 'public.biz_v_review_earlier_records']::text[] loop execute format('grant select on %s to authenticated', s); end loop;
  foreach s in array array['public.biz_opening_accept_review(text)', 'public.biz_opening_invite_reviewer(uuid,text,text,text,integer,text,boolean)', 'public.biz_opening_review_comment(uuid,uuid,text)', 'public.biz_opening_review_decide(uuid,boolean,text,boolean)', 'public.biz_opening_revoke_reviewer(uuid,text)']::text[] loop if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if; end loop;
end $$;
commit;
