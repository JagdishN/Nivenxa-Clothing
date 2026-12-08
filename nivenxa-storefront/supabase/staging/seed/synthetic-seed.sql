-- SYNTHETIC SEED for the nivenxa-staging project. Every name, address, email, amount and reading below is invented.
-- NEVER run this against production (the guard in scripts/staging/seed-staging.cjs refuses). No production data was copied.
-- Test accounts are looked up by email in auth.users: they must already exist (scripts/staging/create-test-users.cjs creates them).
-- Idempotent: safe to run repeatedly. Deterministic IDs so tests can refer to records.
--
-- Accounts (all @nivenxa-staging.test, a reserved test domain that cannot receive mail):
--   Chess : chess.adult (adult, consent current) / chess.parent (child classification, consent current) / chess.fresh (no consent row yet)
--   Living: living.admin.a / living.treasurer.a / living.owner.a1 / living.owner.a2   (apartment A, "Synthetic Heights A")
--           living.admin.b / living.owner.b1                                          (apartment B, "Synthetic Court B": for cross-apartment tests)
--   Studio: no Supabase accounts (Studio sign-in is handled outside this database); launch-notification rows are in the Studio seed.

create temp table _u on commit drop as
  select split_part(email, '@', 1) as handle, id from auth.users where email like '%@nivenxa-staging.test';

do $$
declare missing text;
begin
  select string_agg(h, ', ') into missing from unnest(array['chess.adult','chess.parent','chess.fresh','living.admin.a','living.treasurer.a','living.owner.a1','living.owner.a2','living.admin.b','living.owner.b1']) h
    where h not in (select handle from _u);
  if missing is not null then raise exception 'test accounts missing in auth.users: % (run scripts/staging/create-test-users.cjs first)', missing; end if;
end $$;

-- ── Chess ───────────────────────────────────────────────────────────────────
insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version)
  select id, 'adult', now(), '2026-10-22-terms' from _u where handle = 'chess.adult'
  on conflict (user_id) do nothing;
insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version)
  select id, 'child', now(), '2026-10-22-terms' from _u where handle = 'chess.parent'
  on conflict (user_id) do nothing;

-- 12 synthetic puzzles built on two valid mate-in-one positions (fool's mate patterns); NOT Lichess data.
insert into public.puzzles (lichess_puzzle_id, fen, moves, rating, themes, popularity)
  select 'SYN' || lpad(g::text, 4, '0'),
         case when g % 2 = 0 then 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2' else 'rnbqkbnr/pppp1ppp/8/4p3/6P1/8/PPPPPP1P/RNBQKBNR w KQkq - 0 2' end,
         case when g % 2 = 0 then 'g2g4 d8h4' else 'f2f3 d8h4' end,
         600 + g * 50, array['mateIn1', 'short'], 90
  from generate_series(1, 12) g
  on conflict (lichess_puzzle_id) do nothing;

insert into public.puzzle_attempts (user_id, puzzle_id, solved, time_taken_seconds, hints_used, wrong_attempts)
  select u.id, p.id, true, 14, 0, 0 from _u u, public.puzzles p where u.handle = 'chess.adult' and p.lichess_puzzle_id = 'SYN0001'
  and not exists (select 1 from public.puzzle_attempts a where a.user_id = u.id and a.puzzle_id = p.id);

insert into public.tournaments (name, country, tournament_type, location_name, time_control, format, organizer_name, start_date, end_date, verified, is_live, source)
  select * from (values
    ('Synthetic Open (staging)', 'IN', 'Local', 'Synthetic Hall, Test City', '15+10', 'swiss', 'Staging Chess Club', date '2027-02-14', date '2027-02-15', true, true, 'manual'),
    ('Synthetic Rapid (staging)', 'IN', 'Academy', 'Synthetic Hall, Test City', '10+5', 'swiss', 'Staging Chess Club', date '2027-03-07', date '2027-03-07', true, true, 'manual')
  ) v(name, country, tournament_type, location_name, time_control, format, organizer_name, start_date, end_date, verified, is_live, source)
  where not exists (select 1 from public.tournaments t where t.name = v.name);

insert into public.feedback_items (app, category, screen_label, route, comment, status, priority)
  select 'chess', 'improvement', 'Synthetic screen', '/chess/play', 'Synthetic feedback item for staging', 'new', 'medium'
  where not exists (select 1 from public.feedback_items where comment = 'Synthetic feedback item for staging');

-- ── Living: apartment A (4 flats) and apartment B (2 flats) ─────────────────
insert into public.living_apartments (id, name, address, admin_contact, join_code, flat_split, flat_count, created_by)
  select 'a0000000-0000-0000-0000-00000000000a', 'Synthetic Heights A', '1 Test Street, Test City', 'living.admin.a@nivenxa-staging.test', 'SYNA-0001', 'equal', 4, id from _u where handle = 'living.admin.a'
  on conflict (id) do nothing;
insert into public.living_apartments (id, name, address, admin_contact, join_code, flat_split, flat_count, created_by)
  select 'b0000000-0000-0000-0000-00000000000b', 'Synthetic Court B', '2 Test Avenue, Test City', 'living.admin.b@nivenxa-staging.test', 'SYNB-0001', 'equal', 2, id from _u where handle = 'living.admin.b'
  on conflict (id) do nothing;

insert into public.living_flats (id, apartment_id, flat_no, owner_name, owner_contact) values
  ('f1000000-0000-0000-0000-000000000101', 'a0000000-0000-0000-0000-00000000000a', '101', 'Synthetic Owner A1', 'living.owner.a1@nivenxa-staging.test'),
  ('f1000000-0000-0000-0000-000000000102', 'a0000000-0000-0000-0000-00000000000a', '102', 'Synthetic Owner A2', 'living.owner.a2@nivenxa-staging.test'),
  ('f1000000-0000-0000-0000-000000000103', 'a0000000-0000-0000-0000-00000000000a', '103', 'Synthetic Owner A3', null),
  ('f1000000-0000-0000-0000-000000000104', 'a0000000-0000-0000-0000-00000000000a', '104', 'Synthetic Owner A4', null),
  ('f2000000-0000-0000-0000-000000000201', 'b0000000-0000-0000-0000-00000000000b', '201', 'Synthetic Owner B1', 'living.owner.b1@nivenxa-staging.test'),
  ('f2000000-0000-0000-0000-000000000202', 'b0000000-0000-0000-0000-00000000000b', '202', 'Synthetic Owner B2', null)
  on conflict (id) do nothing;

insert into public.living_memberships (user_id, apartment_id, role, flat_id, consent_at, consent_policy_version)
  select u.id, m.apt, m.role, m.flat, now(), 'synthetic'
  from (values
    ('living.admin.a', 'a0000000-0000-0000-0000-00000000000a'::uuid, 'admin', null::uuid),
    ('living.treasurer.a', 'a0000000-0000-0000-0000-00000000000a'::uuid, 'treasurer', null::uuid),
    ('living.owner.a1', 'a0000000-0000-0000-0000-00000000000a'::uuid, 'owner', 'f1000000-0000-0000-0000-000000000101'::uuid),
    ('living.owner.a2', 'a0000000-0000-0000-0000-00000000000a'::uuid, 'owner', 'f1000000-0000-0000-0000-000000000102'::uuid),
    ('living.admin.b', 'b0000000-0000-0000-0000-00000000000b'::uuid, 'admin', null::uuid),
    ('living.owner.b1', 'b0000000-0000-0000-0000-00000000000b'::uuid, 'owner', 'f2000000-0000-0000-0000-000000000201'::uuid)
  ) m(handle, apt, role, flat) join _u u on u.handle = m.handle
  on conflict (user_id) do nothing;

insert into public.living_maintenance_months (id, apartment_id, month, period_end, line_items, created_by, status)
  select 'c1000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-00000000000a', date '2026-11-01', date '2026-11-30',
         '[{"name":"Cleaning","amount":4000},{"name":"Security","amount":8000},{"name":"Electricity (common)","amount":2400}]'::jsonb, id, 'draft'
  from _u where handle = 'living.admin.a' on conflict (id) do nothing;
insert into public.living_maintenance_months (id, apartment_id, month, period_end, line_items, created_by, status)
  select 'c2000000-0000-0000-0000-000000000022', 'b0000000-0000-0000-0000-00000000000b', date '2026-11-01', date '2026-11-30',
         '[{"name":"Cleaning","amount":2000}]'::jsonb, id, 'draft'
  from _u where handle = 'living.admin.b' on conflict (id) do nothing;

-- Water readings (fixed ids: the NXP-018 role-matrix tests use the same shape). Flat 103 carries an open dispute for testing.
insert into public.living_water_readings (id, apartment_id, flat_id, month, previous_reading, current_reading) values
  ('20000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000101', date '2026-11-01', 1000, 1012.5),
  ('20000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000102', date '2026-11-01', 900, 908),
  ('20000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000103', date '2026-11-01', 450, 462.25),
  ('20000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000104', date '2026-11-01', 300, 309),
  ('20000000-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-00000000000b', 'f2000000-0000-0000-0000-000000000201', date '2026-11-01', 500, 511)
  on conflict (id) do nothing;
update public.living_water_readings set dispute = jsonb_build_object('raised_by', (select id from _u where handle = 'living.owner.a1'), 'reason', 'Synthetic dispute', 'raised_at', now(), 'status', 'open', 'admin_response', null)
  where id = '20000000-0000-0000-0000-000000000003' and dispute is null;

insert into public.living_slab_configs (id, apartment_id, effective_from, base_rate_per_1000l)
  values ('51000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', date '2026-01-01', 30) on conflict (id) do nothing;
insert into public.living_tanker_rates (id, apartment_id, effective_from, rate_small_5000l, rate_large_10000l, rate_xlarge_25000l)
  values ('52000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', date '2026-01-01', 800, 1400, 3000) on conflict (id) do nothing;
insert into public.living_water_supply_costs (id, apartment_id, month, small_tanker_count, large_tanker_count, majeera_amount, majeera_connection_count)
  values ('53000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', date '2026-11-01', 3, 2, 1500, 4) on conflict (id) do nothing;

insert into public.living_payments (id, apartment_id, maintenance_month_id, flat_id, amount, payment_date, recorded_by, method, receipt_no)
  select 'd1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000011', 'f1000000-0000-0000-0000-000000000101', 3600, date '2026-11-05', id, 'upi', 'SYN-0001'
  from _u where handle = 'living.treasurer.a' on conflict (id) do nothing;
insert into public.living_payments (id, apartment_id, maintenance_month_id, flat_id, amount, payment_date, recorded_by, method, receipt_no)
  select 'd1000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000011', 'f1000000-0000-0000-0000-000000000102', 3600, date '2026-11-07', id, 'cash', 'SYN-0002'
  from _u where handle = 'living.treasurer.a' on conflict (id) do nothing;
insert into public.living_expenses (id, apartment_id, maintenance_month_id, expense_date, amount, recorded_by, category, description, paid_to)
  select 'e1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000011', date '2026-11-10', 1200, id, 'Cleaning', 'Synthetic cleaning supplies', 'Synthetic Vendor'
  from _u where handle = 'living.treasurer.a' on conflict (id) do nothing;
