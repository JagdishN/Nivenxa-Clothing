-- LIVING INDEPENDENT OPENING-BALANCE REVIEWER (package 6z, 20261231910000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231910000_living_opening_balance_reviewer.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 5 client function(s) and SELECT on 2 table(s) and 5 view(s) from signed-in users. It deletes nothing. Invitations and the review log stay; a reviewer cannot accept, comment or decide until this is re-enabled. Managers still decide opening balances under the normal approval rule, and the submitter still cannot approve.
-- To resume: opening-reviewer-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_opening_reviewers') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_opening_accept_review(text)', 'public.biz_opening_invite_reviewer(uuid,text,text,text,integer,text,boolean)', 'public.biz_opening_review_comment(uuid,uuid,text)', 'public.biz_opening_review_decide(uuid,boolean,text,boolean)', 'public.biz_opening_revoke_reviewer(uuid,text)']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_opening_reviewers', 'public.biz_opening_review_log', 'public.biz_v_opening_reviewers', 'public.biz_v_opening_review_log', 'public.biz_v_my_reviews', 'public.biz_v_review_items', 'public.biz_v_review_earlier_records']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
