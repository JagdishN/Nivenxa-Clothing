-- LIVING PAYMENT REVERSAL (package 7p, 20261231999910, CR-13): RE-ENABLE after payment-reversal-forward-recovery.sql, once the defect is understood. Puts the check of the package back, word for word. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$ begin if to_regprocedure('public.biz_i_payment_moves(uuid)') is null then raise exception 'the package is not installed'; end if; end $$;
create or replace function public.biz_i_payment_reversal_check(p_payment uuid) returns void language plpgsql stable security definer set search_path = '' as $$
declare p public.biz_resident_payments; v_need numeric; v_free numeric;
begin
  select * into p from public.biz_resident_payments where id = p_payment;
  select coalesce(sum(case e.side when 'credit' then e.amount else -e.amount end), 0) into v_need
    from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id
   where a.code = 'RESIDENT_ADVANCE' and e.flat_id = p.flat_id and (e.txn_id = p.txn_id or e.txn_id in (select m.txn_id from public.biz_i_payment_moves(p.id) m));
  if v_need <= 0 then return; end if;
  v_free := public.biz_i_adv_available(p.apartment_id, p.flat_id, null);
  if v_need > v_free then
    raise exception 'reversing this payment takes % out of the advance of the flat, but only % is free: the rest was used, refunded, or moved or promised to another flat; undo that first', v_need, greatest(v_free, 0) using errcode = '55000';
  end if;
end $$;
commit;
