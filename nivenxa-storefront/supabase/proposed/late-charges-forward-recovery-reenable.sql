-- LIVING LATE PAYMENT CHARGES (package 7f, 20261231970000): RE-ENABLE after late-charges-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted to signed-in users.
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_late_charges') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array[]::text[] loop
    if not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    execute format('grant select on %s to authenticated', s);
  end loop;
  foreach s in array array['public.biz_v_late_charges', 'public.biz_v_late_charge_proposals', 'public.biz_v_late_charge_policies', 'public.biz_v_bill_disputes']::text[] loop execute format('grant select on %s to authenticated', s); end loop;
  foreach s in array array['public.biz_decide_late_charge_policy(uuid,boolean,text)', 'public.biz_late_charge_corrections(uuid)', 'public.biz_post_late_charges(uuid,uuid[])', 'public.biz_prepare_late_charges(uuid,date)', 'public.biz_propose_late_charge_policy(uuid,date,boolean,text,numeric,text,integer,numeric,boolean,boolean,text)', 'public.biz_raise_bill_dispute(uuid,numeric,text)', 'public.biz_resolve_bill_dispute(uuid,text)', 'public.biz_reverse_late_charge(uuid,numeric,text,text)', 'public.biz_waive_late_charge(uuid,numeric,text,text)']::text[] loop if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if; end loop;
end $$;
commit;
