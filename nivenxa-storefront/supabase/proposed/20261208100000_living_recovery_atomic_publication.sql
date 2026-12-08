-- Living: INTERIM expense-recovery correction, Option B (application code plus ONE atomic database function). PROPOSED, NOT APPLIED. Kept OUT of supabase/migrations
-- until the owner approves this exact text. Independent of NXP-018, NXP-019, D1.x and of the Living financial redesign.
--
-- WHAT IS WRONG TODAY (read from the application code; see Expense-Recovery-Interim-Correction-Proposal.md):
--   * starting a new period consumed one recovery instalment from every open "split across months" expense AT DRAFT CREATION, so an abandoned or superseded draft used instalments up;
--   * the consumption ran as separate statements BEFORE the period row was inserted (a failed insert lost instalments) and as read-then-write (two simultaneous starts could both
--     decrement the same value);
--   * voided expenses were still selected for recovery;
--   * publication (a separate status update) and recovery were never in one transaction.
-- WHAT THIS CHANGES:
--   1. living_maintenance_months.recovery_consumption: 'at_draft_start' (every existing row, and any row an OLD application version inserts: their instalments were ALREADY consumed
--      when they were started) or 'at_publication' (rows the corrected application inserts: nothing is consumed until publication). The default is deliberately the SAFE legacy value, so
--      publishing a period that was started by the old code can never consume its instalments a second time.
--   2. living_publish_period(period_id): ONE transaction that locks the period, checks the caller, consumes the recovery instalments of an 'at_publication' period, and marks it published.
-- DESIGN CHOICES:
--   * SECURITY INVOKER with an empty search_path: the function runs with the CALLER's rights, so row-level security still applies to every row it reads or writes (it cannot be used to
--     do anything the caller could not already do), and it additionally verifies authentication and the caller's role in the period's apartment explicitly, so a change to a policy can
--     only make it refuse more, never less. It does NOT use the legacy LIMIT 1 helpers (living_my_role etc.): it reads the caller's membership for THIS apartment directly.
--   * Only the apartment's latest period (by month, as the application defines "current") can be published; a second call on a published period returns 'already_published' and
--     consumes nothing (idempotent); concurrent calls are serialised by the row lock on the period.
--   * A voided expense is never consumed or offered; it is reported in skipped_voided so the administrator can remove its line from the draft.
--   * The instalment of an expense with N instalments and R remaining is number k = N - R + 1, worth round(amount*k/N, 2) - round(amount*(k-1)/N, 2): the N instalments always add
--     up to the amount exactly (no rounding drift), identical to the TypeScript used when the draft is created. round() is half away from zero (PostgreSQL), as specified.
--   * carry_forward_remaining becomes NULL when it reaches zero (existing application meaning).
--   * No historical row is modified: existing periods and expenses are untouched; no balance is repaired.
-- COMPATIBILITY WITH THE PERMANENT RELATIONAL RECOVERY SCHEDULE: this adds one marker column and one function; it creates no recovery data of its own. The permanent design will
--   migrate each expense's counters into schedule rows and can drop the function and the column afterwards; nothing here conflicts with that.
-- REVISION 2 (supersedes revision 1, SHA-256 32041f968b8fe6d8e07b8f45d8f6e2d9bab0033b73548138ef6a0b169d48f066, which was never applied anywhere): adds a guard trigger that makes recovery_consumption IMMUTABLE after the row is
--   created. Found by test: under revision 1 an administrator (row-level security allows administrators to update their apartment's periods) could flip a legacy draft from at_draft_start to at_publication, so
--   publishing it would consume its instalments a SECOND time. The marker records history; nobody may rewrite it.
-- REVISION 2 also adds the PUBLISH GUARD (section 2c): the application-rollback hazard found by test is closed by refusing, not by deleting drafts.
-- ROLL-OUT ORDER: this migration FIRST, then the application. (The corrected application inserts recovery_consumption explicitly; before this migration that column does not exist
--   and starting a period fails closed.) Rolling back the application leaves the function and column harmlessly unused.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local timezone = 'UTC';

-- ── 0. Preconditions: refuse to run on anything that is not the expected shape ──
do $$
begin
  if to_regclass('public.living_maintenance_months') is null or to_regclass('public.living_expenses') is null or to_regclass('public.living_memberships') is null then
    raise exception 'precondition: a required Living table is missing';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'living_expenses'
        and column_name in ('carry_forward_months', 'carry_forward_remaining', 'voided_at', 'created_at', 'amount', 'apartment_id')) <> 6 then
    raise exception 'precondition: living_expenses does not have the expected recovery columns';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months'
        and column_name in ('status', 'published_at', 'month', 'created_at', 'apartment_id')) <> 5 then
    raise exception 'precondition: living_maintenance_months does not have the expected columns';
  end if;
  -- a different, pre-existing definition of the new objects must not be overwritten silently
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months' and column_name = 'recovery_consumption')
     and not exists (select 1 from pg_constraint where conrelid = 'public.living_maintenance_months'::regclass and pg_get_constraintdef(oid) like '%at_draft_start%at_publication%') then
    raise exception 'precondition: recovery_consumption already exists with a different definition';
  end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'living_publish_period'
             and pg_get_function_identity_arguments(oid) <> 'p_period_id uuid') then
    raise exception 'precondition: another living_publish_period overload exists';
  end if;
end $$;

-- ── 1. The marker column. Existing rows (and rows inserted by the old application) get the SAFE legacy value. ──
alter table public.living_maintenance_months
  add column if not exists recovery_consumption text not null default 'at_draft_start'
  check (recovery_consumption in ('at_draft_start', 'at_publication'));

-- ── 2. The atomic publication function ──
create or replace function public.living_publish_period(p_period_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_period public.living_maintenance_months%rowtype;
  v_role text;
  v_consumed jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_rows integer;
  v_k integer;
  v_amount numeric;
  v_expected integer;
  v_seen integer := 0;
  r record;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_period_id is null then raise exception 'a period is required' using errcode = '22023'; end if;

  -- Serialises concurrent publications of the same period. Under RLS, a period the caller cannot see is "not found".
  select * into v_period from public.living_maintenance_months where id = p_period_id for update;
  if not found then raise exception 'period not found' using errcode = 'PT404'; end if;

  -- Authorisation for THIS apartment, read directly (never through a LIMIT 1 helper). Because the function is SECURITY INVOKER, every UPDATE below is ALSO checked by row-level security at
  -- write time with the caller's then-current membership, so a revocation between this check and the writes is enforced by the database, not by this read alone.
  select m.role into v_role from public.living_memberships m where m.user_id = v_uid and m.apartment_id = v_period.apartment_id;
  if v_role is null or v_role not in ('admin', 'treasurer') then raise exception 'not allowed' using errcode = '42501'; end if;

  if v_period.status = 'published' then
    return jsonb_build_object('result', 'already_published', 'period_id', v_period.id, 'consumed', '[]'::jsonb, 'skipped_voided', '[]'::jsonb);
  end if;
  if v_period.status <> 'draft' then raise exception 'unexpected period status' using errcode = '55000'; end if;

  -- Only the apartment's current (latest) period can be published.
  if exists (select 1 from public.living_maintenance_months n where n.apartment_id = v_period.apartment_id and n.month > v_period.month) then
    raise exception 'only the current period can be published' using errcode = '55000';
  end if;

  if v_period.recovery_consumption = 'at_publication' then
    -- how many expenses are eligible AS THE CALLER CAN SEE THEM (read rights only); the locking loop below needs UPDATE rights too, and if row-level security hides any of them from it the call must FAIL, never silently skip an instalment
    select count(*) into v_expected from public.living_expenses e
      where e.apartment_id = v_period.apartment_id and e.carry_forward_months > 0 and e.carry_forward_remaining > 0 and e.created_at < v_period.created_at;
    for r in
      select e.id, e.amount, e.carry_forward_months as n, e.carry_forward_remaining as rem, e.voided_at
      from public.living_expenses e
      where e.apartment_id = v_period.apartment_id
        and e.carry_forward_months > 0
        and e.carry_forward_remaining > 0
        and e.created_at < v_period.created_at   -- recorded before this draft started: the same set the draft's instalment lines were built from
      order by e.id
      for update
    loop
      v_seen := v_seen + 1;
      if r.voided_at is not null then
        v_skipped := v_skipped || to_jsonb(r.id);
        continue;
      end if;
      if r.rem > r.n then raise exception 'inconsistent recovery counters on expense %', r.id using errcode = '23514'; end if;
      v_k := r.n - r.rem + 1;
      v_amount := round(r.amount * v_k / r.n, 2) - round(r.amount * (v_k - 1) / r.n, 2);
      update public.living_expenses set carry_forward_remaining = case when r.rem - 1 > 0 then r.rem - 1 else null end where id = r.id;
      get diagnostics v_rows = row_count;
      if v_rows <> 1 then raise exception 'could not update expense %', r.id using errcode = '40001'; end if;
      v_consumed := v_consumed || jsonb_build_object('expense_id', r.id, 'instalment_no', v_k, 'of', r.n, 'amount', v_amount);
    end loop;
    if v_seen <> v_expected then raise exception 'could not lock every eligible expense (% of %)', v_seen, v_expected using errcode = '40001'; end if;
  end if;

  -- tell the publish guard trigger (section 2c) that THIS function, not a direct status update, is publishing this period; transaction-local, gone at commit or rollback
  perform set_config('nivenxa.publish_via_function', v_period.id::text, true);
  update public.living_maintenance_months set status = 'published', published_at = now() where id = v_period.id and status = 'draft';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'could not publish the period' using errcode = '40001'; end if;

  return jsonb_build_object('result', 'published', 'period_id', v_period.id, 'recovery_consumption', v_period.recovery_consumption, 'consumed', v_consumed, 'skipped_voided', v_skipped);
end;
$$;

-- ── 2b. The marker records WHEN a period consumed its instalments: it must never change after the row exists (see REVISION 2 above). Invoker rights, empty search_path. ──
create or replace function public.living_guard_recovery_consumption()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.recovery_consumption is distinct from old.recovery_consumption then
    raise exception 'recovery_consumption cannot be changed after the period is created' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.living_guard_recovery_consumption() from public, anon, authenticated;
drop trigger if exists living_recovery_consumption_immutable on public.living_maintenance_months;
create trigger living_recovery_consumption_immutable
  before update of recovery_consumption on public.living_maintenance_months
  for each row execute function public.living_guard_recovery_consumption();

-- ── 2c. Compatibility guard for APPLICATION ROLLBACK. A period started by the corrected application ('at_publication') must be published through living_publish_period, which consumes its
-- instalments. If the OLD application is redeployed it would publish such a draft with a plain status update and consume nothing (the instalment would be offered again next month). This trigger refuses that
-- direct publication with a clear message: nothing is deleted, nothing is silently under-recovered, the draft stays intact and auditable, and the way forward is to redeploy the corrected application (forward-only
-- recovery) or to publish through the function. Legacy ('at_draft_start') periods are unaffected. Not a security boundary (it protects financial correctness against an old code path). Invoker rights, empty search_path.
create or replace function public.living_guard_direct_publication()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if coalesce(current_setting('nivenxa.publish_via_function', true), '') <> new.id::text then
    raise exception 'this period must be published with living_publish_period so its recovery instalments are consumed (update the application)' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.living_guard_direct_publication() from public, anon, authenticated;
drop trigger if exists living_recovery_publish_guard on public.living_maintenance_months;
create trigger living_recovery_publish_guard
  before update of status on public.living_maintenance_months
  for each row when (old.status is distinct from new.status and new.status = 'published' and new.recovery_consumption = 'at_publication')
  execute function public.living_guard_direct_publication();

-- ── 3. Restricted execution (the function is INVOKER: this limits who may CALL it; RLS still limits what it can touch) ──
revoke all on function public.living_publish_period(uuid) from public, anon;
grant execute on function public.living_publish_period(uuid) to authenticated, service_role;

-- ── 4. Assertions: refuse to commit unless the result is exactly what was designed ──
do $$
begin
  if has_function_privilege('anon', 'public.living_publish_period(uuid)'::regprocedure, 'EXECUTE') then raise exception 'anon can execute living_publish_period'; end if;
  if not has_function_privilege('authenticated', 'public.living_publish_period(uuid)'::regprocedure, 'EXECUTE') then raise exception 'authenticated cannot execute living_publish_period'; end if;
  if (select prosecdef from pg_proc where oid = 'public.living_publish_period(uuid)'::regprocedure) then raise exception 'living_publish_period must be SECURITY INVOKER'; end if;
  if coalesce((select proconfig from pg_proc where oid = 'public.living_publish_period(uuid)'::regprocedure), '{}'::text[]) <> array['search_path=""'] then raise exception 'search_path is not empty'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.living_maintenance_months'::regclass and tgname = 'living_recovery_consumption_immutable' and not tgisinternal and tgenabled = 'O') then raise exception 'the recovery_consumption guard trigger is missing or disabled'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.living_maintenance_months'::regclass and tgname = 'living_recovery_publish_guard' and not tgisinternal and tgenabled = 'O') then raise exception 'the publish guard trigger is missing or disabled'; end if;
  if (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months' and column_name = 'recovery_consumption') not like '''at_draft_start''%' then raise exception 'the default of recovery_consumption is not the safe legacy value'; end if;
end $$;

commit;
