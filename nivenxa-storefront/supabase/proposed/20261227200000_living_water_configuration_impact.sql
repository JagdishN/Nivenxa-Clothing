-- NIVENXA LIVING: WATER CONFIGURATION IMPACT AND BULK METER READINGS (package 6m, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261227 (package 6l) and 20261225 (package 6j). It edits no earlier file; it REPLACES (same signature) biz_propose_water_tariff.
-- WHAT IT ADDS (owner instruction of Dec 2026: exact, estimated and undetermined financial impact previews, clearly distinguished)
--   1. biz_change_impact: for a change request, HOW its financial impact is known: 'exact' (computed from the proposed configuration), 'estimated' (SUFFICIENTLY COMPLETE: priced against the recorded metered consumption of the latest prepared water billing and no applicable component is left out), 'partial' (an estimate, but a component that applies, such as common-area water or non-metered flats, could not be priced: the figure is shown, yet the conservative additional approval applies) or 'undetermined' (nothing to price against, or the tariff has no per-unit price). Immutable, manager-read.
--   2. biz_i_water_tariff_estimate: the estimate, computed while the proposed tariff is installed inside the rolled-back what-if. biz_propose_water_tariff now records it. A sufficiently complete estimate is evaluated against the configured amount and percentage thresholds as such (no arbitrary uncertainty threshold, no extra approval merely for being an estimate); an UNDETERMINED impact keeps the conservative extra approval.
--   2b. biz_water_bulk_readings: bulk meter-reading entry in two steps (validate every row and review the exceptions, then commit the whole batch or nothing) through the existing biz_water_enter_reading; no new table.
--   3. biz_v_change_impact: every request with its basis (requests whose amount is known without an estimate show 'exact'). No other function, table, bill or ledger entry changes.
do $$
begin
  if to_regclass('public.biz_change_requests') is null then raise exception 'the approval lifecycle (20261225, package 6j) must be applied first'; end if;
  if to_regclass('public.biz_change_impact') is not null then raise exception 'this migration has already been applied'; end if;
end $$;
create table public.biz_change_impact (
  request_id uuid primary key references public.biz_change_requests (id) on delete restrict,
  basis text not null check (basis in ('exact', 'estimated', 'partial', 'undetermined')),
  impact numeric(20, 3),
  base numeric(20, 3),
  source_month date,
  note text not null,
  check ((basis in ('estimated', 'partial')) = (impact is not null))
);
create trigger biz_change_impact_immutable before update or delete on public.biz_change_impact for each row execute function public.biz_i_forbid_change();
create function public.biz_i_water_tariff_estimate(p_apartment uuid, p_effective_from date) returns table (basis text, impact numeric, base numeric, from_month date, note text) language plpgsql stable security definer set search_path = '' as $$
declare sn record; v_new uuid; v_oldt public.biz_water_tariffs; v_newt public.biz_water_tariffs; v_ex text[] := '{}'; d jsonb; v_digits int; v_old numeric := 0; v_newamt numeric := 0; o numeric; n numeric; v_flats int := 0; v_units numeric;
begin
  v_new := public.biz_water_tariff_in_force(p_apartment, p_effective_from);
  select s.period_id, s.month, s.tariff_id, s.flat_detail into sn from public.biz_water_period_snapshots s where s.apartment_id = p_apartment and s.tariff_id is not null and s.flat_detail is not null order by s.month desc, s.prepared_at desc limit 1;
  if sn.period_id is null or v_new is null then
    return query select 'undetermined'::text, null::numeric, null::numeric, null::date, 'no earlier water billing has been prepared, so there is no recorded consumption to price the new tariff against'::text; return; end if;
  v_digits := public.biz_i_digits(p_apartment, sn.month);
  for d in select value from jsonb_array_elements(sn.flat_detail) loop
    if coalesce(d->>'non_metered', 'false') in ('true', 't') or nullif(d->>'billed_units', '') is null then continue; end if;
    v_units := (d->>'billed_units')::numeric;
    o := public.biz_i_water_slab_charge(sn.tariff_id, v_units, v_digits); n := public.biz_i_water_slab_charge(v_new, v_units, v_digits);
    if o is null or n is null then
      return query select 'undetermined'::text, null::numeric, null::numeric, sn.month, 'the current or the proposed tariff is cost recovery, which has no per-unit price to estimate with'::text; return; end if;
    v_old := v_old + o; v_newamt := v_newamt + n; v_flats := v_flats + 1;
  end loop;
  if v_flats = 0 then
    return query select 'undetermined'::text, null::numeric, null::numeric, sn.month, 'the latest prepared water billing has no metered consumption to price'::text; return; end if;
  select * into v_oldt from public.biz_water_tariffs where id = sn.tariff_id; select * into v_newt from public.biz_water_tariffs where id = v_new;
  -- applicable components this estimate cannot price: common-area water recovered under either tariff, and non-metered flats whose basis the change touches
  if v_oldt.common_treatment = 'recover' or v_newt.common_treatment = 'recover' then v_ex := v_ex || 'common-area water'::text; end if;
  if exists (select 1 from public.biz_water_flat_modes m where m.apartment_id = p_apartment and m.effective_from <= p_effective_from and m.mode = 'non_metered' and m.effective_from = (select max(y.effective_from) from public.biz_water_flat_modes y where y.flat_id = m.flat_id and y.effective_from <= p_effective_from))
     and (v_oldt.nonmetered_basis, v_oldt.nonmetered_amount, v_oldt.hybrid_equal_share, v_oldt.deemed_source, v_oldt.deemed_units) is distinct from (v_newt.nonmetered_basis, v_newt.nonmetered_amount, v_newt.hybrid_equal_share, v_newt.deemed_source, v_newt.deemed_units) then v_ex := v_ex || 'non-metered flats'::text; end if;
  return query select (case when cardinality(v_ex) = 0 then 'estimated' else 'partial' end)::text, round(v_newamt - v_old, v_digits), round(v_old, v_digits), sn.month,
    ((case when cardinality(v_ex) = 0 then 'estimated' else 'PARTIAL estimate' end) || ' from the metered consumption of ' || to_char(sn.month, 'Mon YYYY') || ' (' || v_flats || ' flats) priced at the proposed tariff against the tariff then in force' || (case when cardinality(v_ex) = 0 then '; no applicable component is left out (future consumption is not known)' else '; NOT included although they apply: ' || array_to_string(v_ex, ', ') || ', so the full impact cannot be established' end))::text;
end $$;

-- the tariff proposal, now recording how its impact is known
create or replace function public.biz_propose_water_tariff(p_apartment uuid, p_effective_from date, p_method text, p_common_treatment text, p_rate numeric, p_slab_mode text, p_slabs jsonb, p_common_allocation text, p_nonmetered_basis text, p_nonmetered_amount numeric, p_hybrid_equal_share numeric, p_deemed_source text, p_deemed_units numeric, p_note text,
  p_common_valuation text, p_common_rate numeric, p_common_slab_mode text, p_common_slabs jsonb, p_common_meter_mode text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; t public.biz_water_tariffs; v_class text; s jsonb; k int := 0; v_basis text; v_imp numeric; v_base numeric; v_note text; v_from date;
begin
  select * into t from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(p_apartment, (p_effective_from - interval '1 month')::date);
  v_class := case when t.id is null or (t.method, t.common_treatment, t.common_allocation, t.nonmetered_basis, t.common_valuation, t.slab_mode, t.common_meter_mode) is distinct from (p_method, p_common_treatment, p_common_allocation, p_nonmetered_basis, p_common_valuation, p_slab_mode, p_common_meter_mode) then 'structural' else 'monetary' end;
  v := public.biz_i_new_request(p_apartment, 'water_tariff', v_class, p_effective_from, p_reason);
  insert into public.biz_change_water_tariff values (v, p_method, p_common_treatment, p_rate, p_slab_mode, p_common_allocation, p_nonmetered_basis, p_nonmetered_amount, p_hybrid_equal_share, p_deemed_source, p_deemed_units, p_note, p_common_valuation, p_common_rate, p_common_slab_mode, p_common_meter_mode);
  for s in select value from jsonb_array_elements(coalesce(p_slabs, '[]'::jsonb)) loop k := k + 1; insert into public.biz_change_tariff_slabs values (v, 'individual', k, (s->>'from')::numeric, nullif(s->>'to', '')::numeric, (s->>'rate')::numeric); end loop;
  k := 0; for s in select value from jsonb_array_elements(coalesce(p_common_slabs, '[]'::jsonb)) loop k := k + 1; insert into public.biz_change_tariff_slabs values (v, 'common', k, (s->>'from')::numeric, nullif(s->>'to', '')::numeric, (s->>'rate')::numeric); end loop;
  begin
    perform public.biz_water_set_tariff(p_apartment, p_effective_from, p_method, p_common_treatment, p_rate, p_slab_mode, p_slabs, p_common_allocation, p_nonmetered_basis, p_nonmetered_amount, p_hybrid_equal_share, p_deemed_source, p_deemed_units, p_note, p_common_valuation, p_common_rate, p_common_slab_mode, p_common_slabs, p_common_meter_mode);
    select x.basis, x.impact, x.base, x.from_month, x.note into v_basis, v_imp, v_base, v_from, v_note from public.biz_i_water_tariff_estimate(p_apartment, p_effective_from) x;   -- priced while the proposed tariff is installed, then undone
    perform public.biz_i_rollback_marker();
  exception when sqlstate 'NX001' then null; end;
  insert into public.biz_change_impact (request_id, basis, impact, base, source_month, note) values (v, coalesce(v_basis, 'undetermined'), case when v_basis in ('estimated', 'partial') then v_imp end, case when v_basis in ('estimated', 'partial') then v_base end, v_from, coalesce(v_note, 'the financial impact of the tariff could not be estimated'));
  perform public.biz_i_finish_request(v, case when v_basis = 'estimated' then v_imp end, coalesce(v_basis = 'estimated', false), case when v_basis = 'estimated' then v_base end);   -- an ESTIMATE is evaluated against thresholds as such; an undetermined impact keeps the conservative extra approval
  return v;
end $$;
-- ═══ BULK METER READINGS: validate every row, review the exceptions, then commit the whole batch or nothing ═══
-- p_rows: [{meter | serial | flat_no, closing, date, opening?, estimated?, note?, expected?}] (expected = the closing reading the grid was loaded with, empty for none: a row whose reading changed meanwhile is an error, so two people cannot silently overwrite each other). A meter is named by id, by serial number, or by the flat number when the flat has exactly one meter in service. With p_commit false nothing is written: every row is classified 'ok', 'warning' (needs confirmation: consumption is zero or far above the meter's recent average, or the row replaces a reading already entered) or 'error' (cannot be entered). With p_commit true the batch is entered only when there is no error and every warning is confirmed (p_confirm_warnings), through the SAME biz_water_enter_reading that a single entry uses, in one transaction. Also reports the meters in service that still have no reading for the month.
create function public.biz_water_bulk_readings(p_apartment uuid, p_month date, p_rows jsonb, p_commit boolean default false, p_confirm_warnings boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; r jsonb; n int := 0; m public.biz_water_meters; cur public.biz_water_readings; prev public.biz_water_readings;
  v_open numeric; v_close numeric; v_date date; v_est boolean; v_note text; v_errs text[]; v_warns text[]; v_out jsonb := '[]'::jsonb; v_apply jsonb := '[]'::jsonb; v_ne int := 0; v_nw int := 0; v_nok int := 0;
  v_seen uuid[] := '{}'; v_avg numeric; v_cons numeric; v_cnt int; v_id uuid; v_fn text; v_locked boolean; v_miss jsonb; v_committed boolean := false; a jsonb; v_status text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'one to 500 reading rows are required' using errcode = '22023'; end if;
  v_locked := public.biz_i_water_locked(p_apartment, v_month);
  for r in select value from jsonb_array_elements(p_rows) loop
    n := n + 1; v_errs := '{}'; v_warns := '{}'; m := null; cur := null; prev := null; v_open := null; v_close := null; v_date := null; v_cons := null; v_avg := null; v_fn := null; v_id := null; v_cnt := 0;
    if jsonb_typeof(r) <> 'object' then v_errs := v_errs || 'the row is not a reading'::text; end if;
    if v_locked then v_errs := v_errs || 'the water billing for this month is published; readings are locked'::text; end if;
    -- which meter
    if nullif(r->>'meter', '') is not null then
      if (r->>'meter') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then select id into v_id from public.biz_water_meters where id = (r->>'meter')::uuid and apartment_id = p_apartment; v_cnt := case when v_id is null then 0 else 1 end; end if;
    elsif nullif(trim(r->>'serial'), '') is not null then
      select count(*), (array_agg(id))[1] into v_cnt, v_id from public.biz_water_meters where apartment_id = p_apartment and lower(serial) = lower(trim(r->>'serial')) and removed_on is null;
    elsif nullif(trim(r->>'flat_no'), '') is not null then
      select count(*), (array_agg(x.id))[1] into v_cnt, v_id from public.biz_water_meters x join public.living_flats f on f.id = x.flat_id where x.apartment_id = p_apartment and x.scope = 'flat' and x.removed_on is null and lower(f.flat_no) = lower(trim(r->>'flat_no'));
    else v_errs := v_errs || 'name the meter (serial number, flat number or meter id)'::text; end if;
    if v_cnt = 0 and nullif(coalesce(r->>'meter', r->>'serial', r->>'flat_no'), '') is not null then v_errs := v_errs || 'no meter in service matches'::text; end if;
    if v_cnt > 1 then v_errs := v_errs || 'more than one meter matches (a flat with several meters, or a repeated serial): name the meter by its meter id'::text; end if;
    if v_cnt = 1 then select * into m from public.biz_water_meters where id = v_id; end if;
    -- the reading
    if coalesce(r->>'closing', '') !~ '^[0-9]+(\.[0-9]+)?$' then v_errs := v_errs || 'the closing reading must be a number (zero or more)'::text; else v_close := (r->>'closing')::numeric; end if;
    begin v_date := (r->>'date')::date; exception when others then v_date := null; end;
    if v_date is null then v_errs := v_errs || 'the reading date is required (YYYY-MM-DD)'::text; elsif v_date > current_date then v_errs := v_errs || 'the reading date is in the future'::text; end if;
    begin v_est := coalesce((r->>'estimated')::boolean, false); exception when others then v_est := false; v_errs := v_errs || 'estimated must be true or false'::text; end;
    v_note := nullif(trim(r->>'note'), '');
    if v_est and (v_note is null or length(v_note) < 3) then v_errs := v_errs || 'an estimated reading needs the reason'::text; end if;
    if m.id is not null then
      v_fn := (select f.flat_no from public.living_flats f where f.id = m.flat_id);
      if v_id = any (v_seen) then v_errs := v_errs || 'this meter appears more than once in the batch'::text; end if;
      v_seen := v_seen || v_id;
      if v_month < date_trunc('month', m.installed_on)::date or (m.removed_on is not null and v_month > date_trunc('month', m.removed_on)::date) then v_errs := v_errs || 'the meter was not in service in this month'::text; end if;
      if exists (select 1 from public.biz_water_readings where meter_id = m.id and month > v_month) then v_errs := v_errs || 'a later reading exists for this meter; readings are entered in order'::text; end if;
      select * into cur from public.biz_water_readings where meter_id = m.id and month = v_month;
      if r ? 'expected' then       -- concurrent-update protection: the closing reading the grid was loaded with (empty = none yet) must still be the current one
        if (cur.id is null and nullif(r->>'expected', '') is not null) or (cur.id is not null and (nullif(r->>'expected', '') is null or coalesce(r->>'expected', '') !~ '^[0-9]+(.[0-9]+)?$' or (r->>'expected')::numeric <> cur.closing)) then
          v_errs := v_errs || format('changed by someone else since you loaded it (now %s): reload and review', coalesce(cur.closing::text, 'no reading'))::text; end if;
      end if;
      if cur.id is not null then v_open := cur.opening;
      else
        select * into prev from public.biz_water_readings where meter_id = m.id and month < v_month order by month desc limit 1;
        if prev.id is not null then v_open := prev.closing;
        elsif coalesce(r->>'opening', '') ~ '^[0-9]+(\.[0-9]+)?$' then v_open := (r->>'opening')::numeric;
        else v_errs := v_errs || 'the first reading of a meter must state its opening reading'::text; end if;
      end if;
      if v_open is not null and coalesce(r->>'opening', '') ~ '^[0-9]+(\.[0-9]+)?$' and (r->>'opening')::numeric <> v_open then v_errs := v_errs || format('the opening reading must equal the carried-forward reading (%s)', v_open); end if;
      if v_open is not null and v_close is not null then
        if v_close < v_open then v_errs := v_errs || format('the closing reading is below the opening reading (%s): if the meter was replaced, use Replace meter', v_open);
        else
          v_cons := v_close - v_open;
          select avg(c), count(*) into v_avg, v_cnt from (select closing - opening as c from public.biz_water_readings where meter_id = m.id and month < v_month and not estimated order by month desc limit 3) h;
          if v_cnt > 0 and v_avg > 0 and v_cons = 0 then v_warns := v_warns || format('no consumption, but this meter averages %s units', round(v_avg, 2));
          elsif v_cnt > 0 and v_avg > 0 and v_cons > 3 * v_avg then v_warns := v_warns || format('consumption %s is more than three times the recent average (%s)', v_cons, round(v_avg, 2)); end if;
          if cur.id is not null and cur.closing <> v_close then v_warns := v_warns || format('replaces the closing reading already entered (%s)', cur.closing); end if;
        end if;
      end if;
    end if;
    v_status := case when cardinality(v_errs) > 0 then 'error' when cardinality(v_warns) > 0 then 'warning' else 'ok' end;
    if v_status = 'error' then v_ne := v_ne + 1; elsif v_status = 'warning' then v_nw := v_nw + 1; else v_nok := v_nok + 1; end if;
    if v_status <> 'error' then v_apply := v_apply || jsonb_build_object('meter', m.id, 'closing', v_close, 'date', v_date, 'opening', case when cur.id is null and prev.id is null then v_open end, 'estimated', v_est, 'note', v_note); end if;
    v_out := v_out || jsonb_build_object('row', n, 'status', v_status, 'messages', to_jsonb(v_errs || v_warns), 'meter_id', m.id, 'serial', m.serial, 'flat_no', v_fn, 'scope', m.scope, 'opening', v_open, 'closing', v_close, 'consumption', v_cons, 'average', case when v_avg is not null then round(v_avg, 2) end, 'date', v_date, 'estimated', v_est, 'note', v_note);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('meter_id', x.id, 'serial', x.serial, 'scope', x.scope, 'flat_no', f.flat_no) order by f.flat_no nulls last, x.serial), '[]'::jsonb) into v_miss
    from public.biz_water_meters x left join public.living_flats f on f.id = x.flat_id
   where x.apartment_id = p_apartment and x.installed_on <= (v_month + interval '1 month - 1 day')::date and (x.removed_on is null or x.removed_on >= v_month) and x.id <> all (v_seen)
     and not exists (select 1 from public.biz_water_readings rd where rd.meter_id = x.id and rd.month = v_month);
  if p_commit and v_ne = 0 and (v_nw = 0 or coalesce(p_confirm_warnings, false)) then
    for a in select value from jsonb_array_elements(v_apply) loop
      perform public.biz_water_enter_reading((a->>'meter')::uuid, v_month, (a->>'closing')::numeric, (a->>'date')::date, nullif(a->>'opening', '')::numeric, (a->>'estimated')::boolean, a->>'note');
    end loop;
    v_committed := true;
    perform public.fnd_audit(p_apartment, 'water_bulk_readings', 'water_readings', to_char(v_month, 'YYYY-MM'), jsonb_build_object('rows', n, 'warnings_confirmed', v_nw));
  end if;
  return jsonb_build_object('month', v_month, 'rows', v_out, 'ok', v_nok, 'warnings', v_nw, 'errors', v_ne, 'committed', v_committed, 'still_missing', v_miss, 'locked', v_locked);
end $$;

create view public.biz_v_change_impact with (security_barrier = true) as
  select q.id as request_id, q.apartment_id, q.kind, q.class, q.status, q.effective_from, q.extra_approval,
         coalesce(i.basis, case when q.impact_known then 'exact' else 'undetermined' end) as basis,
         coalesce(i.impact, q.impact_amount) as impact_amount, coalesce(i.base, q.impact_base) as impact_base, q.impact_percent, i.source_month,
         coalesce(i.note, case when q.impact_known then 'computed exactly from the proposed configuration' else 'the financial impact cannot be determined in advance; the conservative extra approval applies under a threshold rule' end) as note
    from public.biz_change_requests q left join public.biz_change_impact i on i.request_id = q.id where public.fnd_is_manager(q.apartment_id);
do $$
begin
  alter table public.biz_change_impact enable row level security;
  revoke all on table public.biz_change_impact from public, anon, authenticated; grant select on public.biz_change_impact to authenticated;
  create policy biz_change_impact_manager_read on public.biz_change_impact for select to authenticated using (exists (select 1 from public.biz_change_requests q where q.id = request_id and public.fnd_is_manager(q.apartment_id)));
  revoke all on public.biz_v_change_impact from public, anon, authenticated; grant select on public.biz_v_change_impact to authenticated;
  revoke all on function public.biz_i_water_tariff_estimate(uuid, date) from public, anon, authenticated;
  revoke all on function public.biz_water_bulk_readings(uuid, date, jsonb, boolean, boolean) from public, anon; grant execute on function public.biz_water_bulk_readings(uuid, date, jsonb, boolean, boolean) to authenticated;
  if has_table_privilege('authenticated', 'public.biz_change_impact', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_water_tariff_estimate(uuid,date)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
