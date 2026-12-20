-- LIVING PAYMENT REVERSAL (package 7p, 20261231999910, CR-13): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- Use it when a reversal made by 7p is suspected of being wrong. From then on a payment that was reallocated (or whose held-back money was placed) cannot be reversed: the request is refused with the reason, and
-- nothing is posted. Payments without later entries are reversed as before. It changes no record and loses none. It does NOT bring back the earlier behaviour, which left money in the ledger.
-- To resume: payment-reversal-forward-recovery-reenable.sql. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$ begin if to_regprocedure('public.biz_i_payment_moves(uuid)') is null then raise exception 'the package is not installed'; end if; end $$;
create or replace function public.biz_i_payment_reversal_check(p_payment uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from public.biz_i_payment_moves(p_payment)) then raise exception 'reversing a payment that was changed after it was recorded is switched off for now' using errcode = '55000'; end if;
end $$;
commit;
