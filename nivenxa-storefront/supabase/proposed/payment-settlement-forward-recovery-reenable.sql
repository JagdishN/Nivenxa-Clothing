-- LIVING PAYMENT SETTLEMENT (package 7g, 20261231980000): RE-ENABLE after payment-settlement-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted to signed-in users.
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_adjustment_allocations') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array[]::text[] loop
    if not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    execute format('grant select on %s to authenticated', s);
  end loop;
  foreach s in array array['public.biz_v_manual_adjustments', 'public.biz_v_payment_settlements', 'public.biz_v_unapplied_money']::text[] loop execute format('grant select on %s to authenticated', s); end loop;
  foreach s in array array['public.biz_preview_payment_remainder(uuid,uuid,numeric,jsonb)', 'public.biz_record_resident_payment_v2(uuid,text,date,uuid,numeric,text,text,text,text,jsonb,text[])', 'public.biz_apply_unapplied_money(uuid,text,jsonb,numeric,text)']::text[] loop if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if; end loop;
end $$;
commit;
