-- LIVING BILLING TIMING, DUE DATES AND DUPLICATE-BILLING PREVENTION (package 6g, 20261222): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261222100000_living_billing_timing.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 4 client function(s) and SELECT on its 3 table(s) and 5 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: billing-timing-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_billing_config') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_apartment_today(uuid)', 'public.biz_extend_due_date(uuid,date,text)', 'public.biz_set_billing_config(uuid,date,text,integer,integer,integer,text,text,text)', 'public.biz_set_water_billing_month(uuid,date)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_billed_service', 'public.biz_billing_config', 'public.biz_due_date_history', 'public.biz_v_bill_dues', 'public.biz_v_bill_lines', 'public.biz_v_billed_service', 'public.biz_v_billing_config', 'public.biz_v_due_date_history'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_apartment_today(uuid)', 'public.biz_extend_due_date(uuid,date,text)', 'public.biz_set_billing_config(uuid,date,text,integer,integer,integer,text,text,text)', 'public.biz_set_water_billing_month(uuid,date)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
