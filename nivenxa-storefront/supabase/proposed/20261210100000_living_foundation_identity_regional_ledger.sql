-- NIVENXA LIVING: FINANCIAL AND IDENTITY FOUNDATION (v1). PROPOSED, NOT APPLIED to any database. Kept OUT of supabase/migrations until the owner approves this exact text.
-- Additive only: every object is new (prefix fnd_). No legacy table, row, JSON column or policy is changed, EXCEPT one additive unique constraint living_flats(id, apartment_id) (implied by the primary key; it only
-- lets the new tables reference a flat together with its apartment so a row can never mix apartments). Historical JSON (living_maintenance_months.line_items etc.) is untouched and is reconciled, not deleted (see the strategy document).
--
-- WHAT THIS CREATES
--   1. Identity and membership: shared user profile; optional blocks; effective-dated memberships (several apartments per user); independent management roles; flat relationships (owner, co_owner, tenant, family; several
--      residents per flat); one financially responsible party per flat at a time (history kept); invitations; revocation.
--   2. Regional configuration, effective-dated and immutable once written (history keeps its original interpretation): country, currency (ISO 4217 with minor-unit digits), time zone, financial year, languages, units,
--      payment methods; India template for NEW apartments only. Nothing about India is hard-coded outside the template rows.
--   3. Model B balanced ledger: chart of accounts, funds, money accounts, parties, monthly financial periods with locks, transaction headers and entries, append-only audit. Entries are written ONLY by posting functions;
--      balance (overall and per fund), currency precision, idempotency, period locks and reversal-at-most-once are enforced by the database. Reversals and adjustments are new transactions; nothing is updated or deleted.
--   4. Posting functions: generic post, reversal, ordinary/capital/prepaid expense, prepaid release, vendor payment, recovery billing, resident payment with advance, plus init, invite, accept, revoke, regional configuration, legacy backfill.
--   5. Read views (SECURITY INVOKER: the caller's row-level security applies): trial balance, flat ledger, flat position, income and expenditure, cash movements.
--   6. Row-level security on every table; clients may only SELECT; all writes go through the functions.
-- DESIGN CHOICES THE OWNER SHOULD KNOW
--   * Posting functions are SECURITY DEFINER with an empty search_path and an EXPLICIT caller check (authenticated; admin or treasurer of THAT apartment, read from the database at call time). The earlier design text said
--     "EXECUTE for the server role only"; that would force a privileged client into the request path, which the architecture forbids, so EXECUTE is granted to authenticated and authorisation lives inside the function.
--   * The extension btree_gist is required (exclusion constraints on effective-dated ranges: no overlapping membership, role, relationship or responsibility).
--   * Amounts are numeric(20,3) and must equal their value rounded to the apartment currency's digits (INR 2, JPY 0, KWD 3). Rounding rules themselves live in the money specification and the application.
-- ROLL-OUT: this migration alone changes nothing the application does. It is validated locally only; staging and production need separate exact approval.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local timezone = 'UTC';

-- ── 0. Preconditions ──
do $$
begin
  if to_regclass('public.living_apartments') is null or to_regclass('public.living_flats') is null or to_regclass('public.living_memberships') is null then raise exception 'precondition: a required Living table is missing'; end if;
  if to_regprocedure('auth.uid()') is null then raise exception 'precondition: auth.uid() is missing'; end if;
  if to_regclass('public.fnd_ledger_transactions') is not null or to_regclass('public.fnd_memberships') is not null then raise exception 'precondition: foundation objects already exist (this migration is for a first run only)'; end if;
  if (select count(*) from pg_available_extensions where name = 'btree_gist') = 0 then raise exception 'precondition: btree_gist is not available on this server'; end if;
end $$;

-- ── 1. Extension and the one additive legacy constraint ──
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then execute 'create extension if not exists btree_gist with schema extensions';
  else execute 'create extension if not exists btree_gist'; end if;
end $$;
alter table public.living_flats add constraint living_flats_id_apartment_uk unique (id, apartment_id);

-- ── 2. Reference data ──
create table public.fnd_currencies (
  code text primary key check (code ~ '^[A-Z]{3}$'),
  name text not null,
  minor_unit_digits smallint not null check (minor_unit_digits between 0 and 3)
);
insert into public.fnd_currencies (code, name, minor_unit_digits) values ('INR', 'Indian rupee', 2), ('USD', 'US dollar', 2), ('EUR', 'Euro', 2), ('GBP', 'Pound sterling', 2), ('JPY', 'Japanese yen', 0), ('KWD', 'Kuwaiti dinar', 3);

create table public.fnd_regional_templates (
  code text primary key,
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  currency_code text not null references public.fnd_currencies (code),
  timezone text not null,
  fy_start_month smallint not null check (fy_start_month between 1 and 12),
  fy_start_day smallint not null check (fy_start_day between 1 and 28),
  default_language text not null,
  display_locale text not null,
  area_unit text not null check (area_unit in ('sq_ft', 'sq_m')),
  water_unit text not null check (water_unit in ('litre', 'kilolitre', 'gallon')),
  payment_methods text[] not null
);
-- India-first defaults for NEW apartments only (owner decision); other countries are added as further template rows, never as code.
insert into public.fnd_regional_templates values ('IN', 'IN', 'INR', 'Asia/Kolkata', 4, 1, 'en', 'en-IN', 'sq_ft', 'litre', array['upi', 'bank_transfer', 'cash', 'cheque']);

-- ── 3. Identity and membership ──
create table public.fnd_user_profiles (
  user_id uuid primary key references auth.users (id) on delete restrict,
  display_name text,
  preferred_language text,
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  created_at timestamptz not null default now()
);

create table public.fnd_blocks (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  code text not null check (length(code) between 1 and 40),
  name text not null,
  unique (apartment_id, code),
  unique (id, apartment_id)
);
create table public.fnd_flat_details (
  flat_id uuid primary key,
  apartment_id uuid not null,
  block_id uuid,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (block_id, apartment_id) references public.fnd_blocks (id, apartment_id) on delete restrict
);

create table public.fnd_memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete restrict,
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'suspended', 'revoked')),
  valid_during daterange not null default daterange(current_date, null, '[)'),
  created_by uuid,
  created_at timestamptz not null default now(),
  revoked_by uuid,
  revoked_at timestamptz,
  revoke_reason text,
  unique (id, apartment_id),
  exclude using gist (user_id with =, apartment_id with =, valid_during with &&),
  check ((status = 'revoked') = (revoked_at is not null))
);
create index fnd_memberships_user_idx on public.fnd_memberships (user_id) where status = 'active';

create table public.fnd_management_roles (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  membership_id uuid not null,
  role text not null check (role in ('admin', 'treasurer', 'secretary', 'auditor')),
  valid_during daterange not null default daterange(current_date, null, '[)'),
  foreign key (membership_id, apartment_id) references public.fnd_memberships (id, apartment_id) on delete restrict,
  exclude using gist (membership_id with =, role with =, valid_during with &&)
);
create table public.fnd_flat_relationships (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  flat_id uuid not null,
  membership_id uuid not null,
  relationship text not null check (relationship in ('owner', 'co_owner', 'tenant', 'family')),
  is_primary_contact boolean not null default false,
  valid_during daterange not null default daterange(current_date, null, '[)'),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (membership_id, apartment_id) references public.fnd_memberships (id, apartment_id) on delete restrict,
  exclude using gist (membership_id with =, flat_id with =, relationship with =, valid_during with &&)
);
create index fnd_flat_relationships_flat_idx on public.fnd_flat_relationships (flat_id);
-- exactly ONE financially responsible membership per flat at any time; past responsibility stays as history
create table public.fnd_flat_responsibility (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  flat_id uuid not null,
  membership_id uuid not null,
  basis text not null check (basis in ('owner', 'tenant', 'other')),
  valid_during daterange not null default daterange(current_date, null, '[)'),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (membership_id, apartment_id) references public.fnd_memberships (id, apartment_id) on delete restrict,
  exclude using gist (flat_id with =, valid_during with &&)
);
create table public.fnd_invitations (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  flat_id uuid,
  email text not null check (email = lower(email) and position('@' in email) > 1),
  relationship text check (relationship in ('owner', 'co_owner', 'tenant', 'family')),
  management_role text check (management_role in ('admin', 'treasurer', 'secretary', 'auditor')),
  token_hash text not null unique,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null,
  invited_by uuid not null,
  created_at timestamptz not null default now(),
  accepted_membership_id uuid,
  closed_at timestamptz,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  check (relationship is not null or management_role is not null)
);
create unique index fnd_invitations_pending_uk on public.fnd_invitations (apartment_id, email, coalesce(flat_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'pending';

-- ── 4. Regional configuration (effective-dated, append-only) ──
create table public.fnd_apartment_settings (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  effective_from date not null,
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  currency_code text not null references public.fnd_currencies (code),
  timezone text not null,
  fy_start_month smallint not null check (fy_start_month between 1 and 12),
  fy_start_day smallint not null check (fy_start_day between 1 and 28),
  default_language text not null,
  display_locale text not null,
  area_unit text not null check (area_unit in ('sq_ft', 'sq_m')),
  water_unit text not null check (water_unit in ('litre', 'kilolitre', 'gallon')),
  payment_methods text[] not null check (cardinality(payment_methods) > 0),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (apartment_id, effective_from)
);

-- ── 5. Ledger (Model B) ──
create table public.fnd_ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  code text not null check (code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  name text not null,
  type text not null check (type in ('asset', 'liability', 'income', 'expense', 'equity')),
  normal_side text generated always as (case when type in ('asset', 'expense') then 'debit' else 'credit' end) stored,
  unique (apartment_id, code),
  unique (id, apartment_id)
);
create table public.fnd_funds (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  code text not null check (code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  name text not null,
  kind text not null check (kind in ('operating', 'reserve', 'event')),
  unique (apartment_id, code),
  unique (id, apartment_id)
);
create table public.fnd_money_accounts (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  kind text not null check (kind in ('bank', 'cash')),
  ledger_account_id uuid not null,
  name text not null,
  masked_reference text check (masked_reference is null or length(masked_reference) <= 12),
  custodian_membership_id uuid,
  foreign key (ledger_account_id, apartment_id) references public.fnd_ledger_accounts (id, apartment_id) on delete restrict,
  foreign key (custodian_membership_id, apartment_id) references public.fnd_memberships (id, apartment_id) on delete restrict,
  unique (id, apartment_id)
);
create table public.fnd_parties (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  kind text not null check (kind in ('vendor')),
  name text not null,
  unique (id, apartment_id)
);
create table public.fnd_financial_periods (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  period_start date not null,
  period_end date not null,
  status text not null default 'open' check (status in ('open', 'locked')),
  locked_at timestamptz,
  locked_by uuid,
  check (period_start <= period_end),
  check ((status = 'locked') = (locked_at is not null)),
  unique (apartment_id, period_start),
  unique (id, apartment_id)
);
create table public.fnd_ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  period_id uuid not null,
  txn_date date not null,
  kind text not null check (kind in ('opening', 'expense_recognition', 'expense_payment', 'capital_expenditure', 'prepaid_payment', 'prepaid_release', 'bill_publication', 'recovery_billing', 'resident_payment',
                                     'advance_application', 'reimbursement', 'transfer', 'adjustment', 'reversal', 'refund')),
  source_type text,
  source_id uuid,
  description text,
  currency_code text not null references public.fnd_currencies (code),
  idempotency_key text not null check (length(idempotency_key) between 1 and 200),
  payload_hash text not null,
  reverses_txn_id uuid unique,
  reversal_reason text,
  posted_at timestamptz not null default now(),
  posted_by uuid not null,
  foreign key (period_id, apartment_id) references public.fnd_financial_periods (id, apartment_id) on delete restrict,
  foreign key (reverses_txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  unique (apartment_id, idempotency_key),
  unique (id, apartment_id),
  check ((kind = 'reversal') = (reverses_txn_id is not null))
);
create index fnd_txn_period_idx on public.fnd_ledger_transactions (apartment_id, period_id);
create table public.fnd_ledger_entries (
  id bigint generated always as identity primary key,
  txn_id uuid not null,
  apartment_id uuid not null,
  line_no smallint not null check (line_no > 0),
  account_id uuid not null,
  fund_id uuid not null,
  flat_id uuid,
  party_id uuid,
  side text not null check (side in ('debit', 'credit')),
  amount numeric(20, 3) not null check (amount > 0),
  category_code text check (category_code is null or category_code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  memo text,
  foreign key (txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  foreign key (account_id, apartment_id) references public.fnd_ledger_accounts (id, apartment_id) on delete restrict,
  foreign key (fund_id, apartment_id) references public.fnd_funds (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (party_id, apartment_id) references public.fnd_parties (id, apartment_id) on delete restrict,
  unique (txn_id, line_no)
);
create index fnd_entries_account_idx on public.fnd_ledger_entries (apartment_id, account_id, flat_id);
create index fnd_entries_flat_idx on public.fnd_ledger_entries (flat_id) where flat_id is not null;
create table public.fnd_audit_events (
  id bigint generated always as identity primary key,
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  at timestamptz not null default now(),
  actor uuid,
  action text not null,
  object_type text not null,
  object_id text,
  detail jsonb not null default '{}'::jsonb
);
create index fnd_audit_apartment_idx on public.fnd_audit_events (apartment_id, at);

-- ── 6. Enforcement triggers ──
-- append-only: ledger, audit and regional settings can never be updated or deleted (corrections are new rows)
create function public.fnd_forbid_change() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception '% is append-only: % is not allowed (post a reversal or a new row instead)', tg_table_name, tg_op using errcode = '55000';
end $$;
create trigger fnd_txn_immutable before update or delete on public.fnd_ledger_transactions for each row execute function public.fnd_forbid_change();
create trigger fnd_entries_immutable before update or delete on public.fnd_ledger_entries for each row execute function public.fnd_forbid_change();
create trigger fnd_audit_immutable before update or delete on public.fnd_audit_events for each row execute function public.fnd_forbid_change();
create trigger fnd_settings_immutable before update or delete on public.fnd_apartment_settings for each row execute function public.fnd_forbid_change();
create trigger fnd_txn_no_truncate before truncate on public.fnd_ledger_transactions for each statement execute function public.fnd_forbid_change();
create trigger fnd_entries_no_truncate before truncate on public.fnd_ledger_entries for each statement execute function public.fnd_forbid_change();
create trigger fnd_audit_no_truncate before truncate on public.fnd_audit_events for each statement execute function public.fnd_forbid_change();

-- a transaction cannot be added to a locked period, by any path
create function public.fnd_txn_period_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
declare p public.fnd_financial_periods;
begin
  select * into p from public.fnd_financial_periods where id = new.period_id and apartment_id = new.apartment_id;
  if p.status = 'locked' then raise exception 'the financial period % to % is locked', p.period_start, p.period_end using errcode = '55000'; end if;
  if new.txn_date < p.period_start or new.txn_date > p.period_end then raise exception 'the transaction date is outside its period' using errcode = '23514'; end if;
  return new;
end $$;
create trigger fnd_txn_period_guard before insert on public.fnd_ledger_transactions for each row execute function public.fnd_txn_period_guard();

-- BALANCE: at COMMIT every transaction has at least two entries, debits equal credits overall AND within each fund, and each amount has no more decimals than the currency allows
-- DEFINER on purpose: the deferred triggers fire at COMMIT in the signed-in user's context, which has no direct table privileges; the check only raises, it returns no data.
create function public.fnd_check_txn_balance(p_txn uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_n int; v_d numeric; v_c numeric; v_digits int; v_bad int; v_scale int;
begin
  select count(*), coalesce(sum(amount) filter (where side = 'debit'), 0), coalesce(sum(amount) filter (where side = 'credit'), 0) into v_n, v_d, v_c from public.fnd_ledger_entries where txn_id = p_txn;
  if v_n < 2 then raise exception 'transaction % has fewer than two entries', p_txn using errcode = '23514'; end if;
  if v_d <> v_c then raise exception 'transaction % is not balanced (debits % credits %)', p_txn, v_d, v_c using errcode = '23514'; end if;
  select count(*) into v_bad from (select fund_id from public.fnd_ledger_entries where txn_id = p_txn group by fund_id having sum(amount) filter (where side = 'debit') is distinct from sum(amount) filter (where side = 'credit')) f;
  if v_bad > 0 then raise exception 'transaction % is not balanced within each fund', p_txn using errcode = '23514'; end if;
  select c.minor_unit_digits into v_digits from public.fnd_ledger_transactions t join public.fnd_currencies c on c.code = t.currency_code where t.id = p_txn;
  select count(*) into v_scale from public.fnd_ledger_entries where txn_id = p_txn and amount <> round(amount, v_digits);
  if v_scale > 0 then raise exception 'transaction % has amounts with more decimals than its currency allows', p_txn using errcode = '23514'; end if;
end $$;
create function public.fnd_trg_entries_balance() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.fnd_check_txn_balance(new.txn_id); return null; end $$;
create constraint trigger fnd_entries_balance after insert on public.fnd_ledger_entries deferrable initially deferred for each row execute function public.fnd_trg_entries_balance();
create function public.fnd_trg_txn_has_entries() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.fnd_check_txn_balance(new.id); return null; end $$;
create constraint trigger fnd_txn_has_entries after insert on public.fnd_ledger_transactions deferrable initially deferred for each row execute function public.fnd_trg_txn_has_entries();

-- regional configuration: a new row may not rewrite history (effective after the last transaction and the last setting) and the currency is fixed once the apartment has transactions
create function public.fnd_settings_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_prev public.fnd_apartment_settings; v_last_txn date;
begin
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then raise exception 'unknown IANA time zone %', new.timezone using errcode = '22023'; end if;
  select * into v_prev from public.fnd_apartment_settings where apartment_id = new.apartment_id order by effective_from desc limit 1;
  select max(txn_date) into v_last_txn from public.fnd_ledger_transactions where apartment_id = new.apartment_id;
  if v_prev.id is not null then
    if new.effective_from <= v_prev.effective_from then raise exception 'a new configuration must be effective after the current one (%)', v_prev.effective_from using errcode = '55000'; end if;
    if v_last_txn is not null and new.effective_from <= v_last_txn then raise exception 'a new configuration must be effective after the last posted transaction (%): history keeps its interpretation', v_last_txn using errcode = '55000'; end if;
    if v_last_txn is not null and new.currency_code <> v_prev.currency_code then raise exception 'the currency cannot change once the apartment has financial transactions' using errcode = '55000'; end if;
  end if;
  return new;
end $$;
create trigger fnd_settings_guard before insert on public.fnd_apartment_settings for each row execute function public.fnd_settings_guard();

-- ── 7. Authorisation helpers (SECURITY DEFINER so row-level-security policies can call them without recursion; every one reads auth.uid()) ──
create function public.fnd_is_member(p_apartment uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fnd_memberships m where m.user_id = auth.uid() and m.apartment_id = p_apartment and m.status = 'active' and m.valid_during @> current_date)
$$;
create function public.fnd_has_role(p_apartment uuid, p_roles text[]) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                 where m.user_id = auth.uid() and m.apartment_id = p_apartment and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date and r.role = any (p_roles))
$$;
create function public.fnd_is_manager(p_apartment uuid) returns boolean language sql stable security definer set search_path = '' as $$ select public.fnd_has_role(p_apartment, array['admin', 'treasurer', 'secretary', 'auditor']) $$;
create function public.fnd_can_post(p_apartment uuid) returns boolean language sql stable security definer set search_path = '' as $$ select public.fnd_has_role(p_apartment, array['admin', 'treasurer']) $$;
create function public.fnd_is_admin(p_apartment uuid) returns boolean language sql stable security definer set search_path = '' as $$ select public.fnd_has_role(p_apartment, array['admin']) $$;
create function public.fnd_my_flat_ids(p_apartment uuid) returns setof uuid language sql stable security definer set search_path = '' as $$
  select r.flat_id from public.fnd_flat_relationships r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
  where m.user_id = auth.uid() and r.apartment_id = p_apartment and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date
$$;

-- ── 8. Regional configuration functions ──
create function public.fnd_settings_on(p_apartment uuid, p_date date) returns public.fnd_apartment_settings language sql stable security invoker set search_path = '' as $$
  select s.* from public.fnd_apartment_settings s where s.apartment_id = p_apartment and s.effective_from <= p_date order by s.effective_from desc limit 1
$$;

-- ── 9. Chart of accounts, periods ──
create function public.fnd_period_for(p_apartment uuid, p_date date) returns public.fnd_financial_periods language plpgsql security definer set search_path = '' as $$
declare v_start date := date_trunc('month', p_date)::date; v public.fnd_financial_periods;
begin
  insert into public.fnd_financial_periods (apartment_id, period_start, period_end) values (p_apartment, v_start, (v_start + interval '1 month' - interval '1 day')::date) on conflict (apartment_id, period_start) do nothing;
  select * into v from public.fnd_financial_periods where apartment_id = p_apartment and period_start = v_start;
  return v;
end $$;
revoke all on function public.fnd_period_for(uuid, date) from public, anon, authenticated;

create function public.fnd_audit(p_apartment uuid, p_action text, p_type text, p_id text, p_detail jsonb) returns void language sql security definer set search_path = '' as $$
  insert into public.fnd_audit_events (apartment_id, actor, action, object_type, object_id, detail) values (p_apartment, auth.uid(), p_action, p_type, p_id, coalesce(p_detail, '{}'::jsonb))
$$;
revoke all on function public.fnd_audit(uuid, text, text, text, jsonb) from public, anon, authenticated;

create function public.fnd_apply_regional_template(p_apartment uuid, p_template text default 'IN', p_effective_from date default current_date) returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.fnd_regional_templates; v_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into t from public.fnd_regional_templates where code = p_template;
  if t.code is null then raise exception 'unknown regional template %', p_template using errcode = '22023'; end if;
  if exists (select 1 from public.fnd_apartment_settings where apartment_id = p_apartment) then raise exception 'templates apply to NEW apartments only; use fnd_set_regional_config' using errcode = '55000'; end if;
  insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, created_by)
  values (p_apartment, p_effective_from, t.country_code, t.currency_code, t.timezone, t.fy_start_month, t.fy_start_day, t.default_language, t.display_locale, t.area_unit, t.water_unit, t.payment_methods, auth.uid()) returning id into v_id;
  perform public.fnd_audit(p_apartment, 'regional_template_applied', 'apartment_settings', v_id::text, jsonb_build_object('template', p_template, 'effective_from', p_effective_from));
  return v_id;
end $$;

create function public.fnd_set_regional_config(p_apartment uuid, p_effective_from date, p_country text, p_currency text, p_timezone text, p_fy_month int, p_fy_day int, p_language text, p_locale text, p_area text, p_water text, p_methods text[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, created_by)
  values (p_apartment, p_effective_from, p_country, p_currency, p_timezone, p_fy_month, p_fy_day, p_language, p_locale, p_area, p_water, p_methods, auth.uid()) returning id into v_id;
  perform public.fnd_audit(p_apartment, 'regional_config_set', 'apartment_settings', v_id::text, jsonb_build_object('effective_from', p_effective_from, 'currency', p_currency));
  return v_id;
end $$;

create function public.fnd_init_apartment(p_apartment uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_bank uuid; v_cash uuid; v_n int := 0; a record;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  for a in select * from (values
    ('BANK', 'Bank', 'asset'), ('CASH', 'Cash in hand', 'asset'), ('MAINT_RECEIVABLE', 'Maintenance receivable', 'asset'), ('PREPAID_EXPENSE', 'Prepaid expenses', 'asset'), ('FIXED_ASSET', 'Capital assets', 'asset'),
    ('RESIDENT_ADVANCE', 'Resident advances', 'liability'), ('REIMBURSEMENT_PAYABLE', 'Resident reimbursements payable', 'liability'), ('VENDOR_PAYABLE', 'Vendors payable', 'liability'),
    ('MAINT_INCOME', 'Maintenance income', 'income'), ('RECOVERY_BILLED', 'Recovery billed to residents', 'income'), ('EVENT_INCOME', 'Event income', 'income'),
    ('EXPENSE', 'Expenses', 'expense'), ('INTERFUND', 'Transfers between funds', 'equity'), ('OPENING_BALANCE', 'Opening balances', 'equity')) as v(code, name, type) loop
    insert into public.fnd_ledger_accounts (apartment_id, code, name, type) values (p_apartment, a.code, a.name, a.type) on conflict (apartment_id, code) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  insert into public.fnd_funds (apartment_id, code, name, kind) values (p_apartment, 'OPERATING', 'Operating fund', 'operating'), (p_apartment, 'RESERVE', 'Reserve fund', 'reserve') on conflict (apartment_id, code) do nothing;
  select id into v_bank from public.fnd_ledger_accounts where apartment_id = p_apartment and code = 'BANK';
  select id into v_cash from public.fnd_ledger_accounts where apartment_id = p_apartment and code = 'CASH';
  if not exists (select 1 from public.fnd_money_accounts where apartment_id = p_apartment and kind = 'bank') then insert into public.fnd_money_accounts (apartment_id, kind, ledger_account_id, name) values (p_apartment, 'bank', v_bank, 'Main bank account'); end if;
  if not exists (select 1 from public.fnd_money_accounts where apartment_id = p_apartment and kind = 'cash') then insert into public.fnd_money_accounts (apartment_id, kind, ledger_account_id, name) values (p_apartment, 'cash', v_cash, 'Cash in hand'); end if;
  perform public.fnd_audit(p_apartment, 'apartment_initialised', 'apartment', p_apartment::text, jsonb_build_object('accounts_created', v_n));
  return jsonb_build_object('accounts_created', v_n);
end $$;

-- ── 10. The posting core ──
create function public.fnd_post_transaction(p_apartment uuid, p_key text, p_date date, p_kind text, p_description text, p_source_type text, p_source_id uuid, p_entries jsonb, p_reverses uuid default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_set public.fnd_apartment_settings;
  v_digits int; v_hash text;
  v_old public.fnd_ledger_transactions;
  v_period public.fnd_financial_periods;
  v_txn uuid; e jsonb; n int := 0;
  v_acc uuid; v_fund uuid; v_flat uuid; v_party uuid; v_side text; v_amt numeric; v_d numeric := 0; v_c numeric := 0;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_apartment is null or p_date is null or p_key is null or length(trim(p_key)) = 0 or length(p_key) > 200 then raise exception 'invalid arguments' using errcode = '22023'; end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) < 2 then raise exception 'a transaction needs at least two entries' using errcode = '22023'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));   -- serialises every posting of this apartment (balance-dependent logic stays correct)
  v_set := public.fnd_settings_on(p_apartment, p_date);
  if v_set.id is null then raise exception 'no regional configuration is effective on %', p_date using errcode = '55000'; end if;
  select minor_unit_digits into v_digits from public.fnd_currencies where code = v_set.currency_code;
  v_hash := encode(sha256(convert_to(jsonb_build_object('d', p_date, 'k', p_kind, 'st', p_source_type, 'si', p_source_id, 'e', p_entries, 'r', p_reverses)::text, 'UTF8')), 'hex');
  select * into v_old from public.fnd_ledger_transactions where apartment_id = p_apartment and idempotency_key = p_key;
  if v_old.id is not null then
    if v_old.payload_hash = v_hash then return jsonb_build_object('txn_id', v_old.id, 'period_id', v_old.period_id, 'replayed', true); end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  v_period := public.fnd_period_for(p_apartment, p_date);
  if v_period.status = 'locked' then raise exception 'the financial period % to % is locked', v_period.period_start, v_period.period_end using errcode = '55000'; end if;
  insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, source_type, source_id, description, currency_code, idempotency_key, payload_hash, reverses_txn_id, reversal_reason, posted_by)
  values (p_apartment, v_period.id, p_date, p_kind, p_source_type, p_source_id, p_description, v_set.currency_code, p_key, v_hash, p_reverses, p_reason, v_uid) returning id into v_txn;
  for e in select value from jsonb_array_elements(p_entries) loop
    n := n + 1;
    select id into v_acc from public.fnd_ledger_accounts where apartment_id = p_apartment and code = e->>'account';
    if v_acc is null then raise exception 'unknown account %', e->>'account' using errcode = '22023'; end if;
    select id into v_fund from public.fnd_funds where apartment_id = p_apartment and code = coalesce(e->>'fund', 'OPERATING');
    if v_fund is null then raise exception 'unknown fund %', coalesce(e->>'fund', 'OPERATING') using errcode = '22023'; end if;
    v_side := e->>'side'; v_amt := (e->>'amount')::numeric; v_flat := nullif(e->>'flat', '')::uuid; v_party := nullif(e->>'party', '')::uuid;
    if v_side not in ('debit', 'credit') then raise exception 'side must be debit or credit' using errcode = '22023'; end if;
    if v_amt is null or v_amt <= 0 then raise exception 'amounts must be greater than zero' using errcode = '22023'; end if;
    if v_amt <> round(v_amt, v_digits) then raise exception 'amount % has more decimals than % allows', v_amt, v_set.currency_code using errcode = '22023'; end if;
    insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, flat_id, party_id, side, amount, category_code, memo)
    values (v_txn, p_apartment, n, v_acc, v_fund, v_flat, v_party, v_side, v_amt, nullif(e->>'category', ''), e->>'memo');
    if v_side = 'debit' then v_d := v_d + v_amt; else v_c := v_c + v_amt; end if;
  end loop;
  if v_d <> v_c then raise exception 'the transaction is not balanced (debits % credits %)', v_d, v_c using errcode = '23514'; end if;
  if exists (select 1 from public.fnd_ledger_entries where txn_id = v_txn group by fund_id having sum(amount) filter (where side = 'debit') is distinct from sum(amount) filter (where side = 'credit')) then
    raise exception 'the transaction is not balanced within each fund' using errcode = '23514'; end if;
  perform public.fnd_audit(p_apartment, case when p_reverses is null then 'posted' else 'reversed' end, 'ledger_transaction', v_txn::text, jsonb_build_object('kind', p_kind, 'key', p_key, 'date', p_date, 'total', v_d));
  return jsonb_build_object('txn_id', v_txn, 'period_id', v_period.id, 'replayed', false, 'total', v_d);
end $$;

create function public.fnd_post_reversal(p_apartment uuid, p_key text, p_original uuid, p_date date, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.fnd_ledger_transactions; v_entries jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into o from public.fnd_ledger_transactions where id = p_original and apartment_id = p_apartment;
  if o.id is null then raise exception 'transaction not found' using errcode = 'PT404'; end if;
  if o.kind = 'reversal' then raise exception 'a reversal cannot itself be reversed (post a new adjustment)' using errcode = '55000'; end if;
  if exists (select 1 from public.fnd_ledger_transactions where reverses_txn_id = p_original) then
    -- idempotent replay of the same reversal key is handled by the posting core; any other attempt is refused
    if not exists (select 1 from public.fnd_ledger_transactions where apartment_id = p_apartment and idempotency_key = p_key) then raise exception 'this transaction has already been reversed' using errcode = '55000'; end if;
  end if;
  select jsonb_agg(jsonb_build_object('account', a.code, 'fund', f.code, 'flat', e.flat_id, 'party', e.party_id, 'side', case e.side when 'debit' then 'credit' else 'debit' end, 'amount', e.amount, 'category', e.category_code, 'memo', 'reversal') order by e.line_no)
    into v_entries from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id where e.txn_id = p_original;
  return public.fnd_post_transaction(p_apartment, p_key, p_date, 'reversal', 'Reversal of ' || coalesce(o.description, o.id::text), o.source_type, o.source_id, v_entries, p_original, p_reason);
end $$;

-- ── 11. Business posting functions (thin, fixed account pairs; every one goes through the core) ──
-- Expense. treatment: operating (expense now), capital (asset), prepaid (spread later by fnd_post_prepaid_release). settlement: payable (invoice, pay later), bank, cash.
create function public.fnd_post_expense(p_apartment uuid, p_key text, p_date date, p_amount numeric, p_category text, p_treatment text, p_settlement text, p_party uuid, p_description text, p_source_id uuid default null, p_fund text default 'OPERATING') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_debit text; v_credit text; v_kind text;
begin
  if p_treatment not in ('operating', 'capital', 'prepaid') then raise exception 'treatment must be operating, capital or prepaid' using errcode = '22023'; end if;
  if p_settlement not in ('payable', 'bank', 'cash') then raise exception 'settlement must be payable, bank or cash' using errcode = '22023'; end if;
  if p_settlement = 'payable' and p_party is null then raise exception 'a vendor is required for an unpaid invoice' using errcode = '22023'; end if;
  v_debit := case p_treatment when 'operating' then 'EXPENSE' when 'capital' then 'FIXED_ASSET' else 'PREPAID_EXPENSE' end;
  v_credit := case p_settlement when 'payable' then 'VENDOR_PAYABLE' when 'bank' then 'BANK' else 'CASH' end;
  v_kind := case p_treatment when 'capital' then 'capital_expenditure' when 'prepaid' then 'prepaid_payment' else (case p_settlement when 'payable' then 'expense_recognition' else 'expense_payment' end) end;
  return public.fnd_post_transaction(p_apartment, p_key, p_date, v_kind, p_description, 'expense', p_source_id,
    jsonb_build_array(jsonb_build_object('account', v_debit, 'fund', p_fund, 'side', 'debit', 'amount', p_amount, 'category', p_category, 'party', p_party),
                      jsonb_build_object('account', v_credit, 'fund', p_fund, 'side', 'credit', 'amount', p_amount, 'party', case when p_settlement = 'payable' then p_party end)));
end $$;
create function public.fnd_post_vendor_payment(p_apartment uuid, p_key text, p_date date, p_amount numeric, p_party uuid, p_from text default 'BANK', p_fund text default 'OPERATING') returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_from not in ('BANK', 'CASH') then raise exception 'payments come from BANK or CASH' using errcode = '22023'; end if;
  return public.fnd_post_transaction(p_apartment, p_key, p_date, 'expense_payment', 'Vendor payment', 'vendor_payment', null,
    jsonb_build_array(jsonb_build_object('account', 'VENDOR_PAYABLE', 'fund', p_fund, 'side', 'debit', 'amount', p_amount, 'party', p_party), jsonb_build_object('account', p_from, 'fund', p_fund, 'side', 'credit', 'amount', p_amount)));
end $$;
create function public.fnd_post_prepaid_release(p_apartment uuid, p_key text, p_date date, p_amount numeric, p_category text, p_fund text default 'OPERATING') returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return public.fnd_post_transaction(p_apartment, p_key, p_date, 'prepaid_release', 'Prepaid expense released to the period', 'prepaid_release', null,
    jsonb_build_array(jsonb_build_object('account', 'EXPENSE', 'fund', p_fund, 'side', 'debit', 'amount', p_amount, 'category', p_category), jsonb_build_object('account', 'PREPAID_EXPENSE', 'fund', p_fund, 'side', 'credit', 'amount', p_amount)));
end $$;
-- Maintenance recovery billing: Dr receivable per flat, Cr RECOVERY_BILLED (never a second expense, never ordinary maintenance income). p_flats = [{"flat": uuid, "amount": n}, ...]
create function public.fnd_post_recovery_billing(p_apartment uuid, p_key text, p_date date, p_flats jsonb, p_source_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entries jsonb := '[]'::jsonb; v_total numeric := 0; f jsonb;
begin
  if p_flats is null or jsonb_typeof(p_flats) <> 'array' or jsonb_array_length(p_flats) = 0 then raise exception 'at least one flat is required' using errcode = '22023'; end if;
  for f in select value from jsonb_array_elements(p_flats) loop
    v_entries := v_entries || jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'debit', 'amount', f->'amount', 'flat', f->>'flat');
    v_total := v_total + (f->>'amount')::numeric;
  end loop;
  v_entries := v_entries || jsonb_build_object('account', 'RECOVERY_BILLED', 'side', 'credit', 'amount', v_total);
  return public.fnd_post_transaction(p_apartment, p_key, p_date, 'recovery_billing', 'Recovery instalment billed', 'recovery_instalment', p_source_id, v_entries);
end $$;
-- Resident payment: settles the flat's receivable first; any excess becomes a resident advance (liability). Reads the balance under the apartment lock.
create function public.fnd_post_resident_payment(p_apartment uuid, p_key text, p_date date, p_flat uuid, p_amount numeric, p_into text default 'BANK') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_due numeric; v_apply numeric; v_excess numeric; v_entries jsonb;
begin
  if p_into not in ('BANK', 'CASH') then raise exception 'payments go into BANK or CASH' using errcode = '22023'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) into v_due
    from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = p_apartment and e.flat_id = p_flat and a.code = 'MAINT_RECEIVABLE';
  v_apply := least(p_amount, greatest(v_due, 0)); v_excess := p_amount - v_apply;
  v_entries := jsonb_build_array(jsonb_build_object('account', p_into, 'side', 'debit', 'amount', p_amount));
  if v_apply > 0 then v_entries := v_entries || jsonb_build_object('account', 'MAINT_RECEIVABLE', 'side', 'credit', 'amount', v_apply, 'flat', p_flat); end if;
  if v_excess > 0 then v_entries := v_entries || jsonb_build_object('account', 'RESIDENT_ADVANCE', 'side', 'credit', 'amount', v_excess, 'flat', p_flat); end if;
  return public.fnd_post_transaction(p_apartment, p_key, p_date, 'resident_payment', 'Resident payment', 'resident_payment', null, v_entries);
end $$;

-- ── 12. Identity functions: invitations, acceptance, revocation, legacy backfill ──
create function public.fnd_invite(p_apartment uuid, p_email text, p_flat uuid, p_relationship text, p_role text, p_ttl_days int default 14) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_flat is not null and not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  insert into public.fnd_invitations (apartment_id, flat_id, email, relationship, management_role, token_hash, expires_at, invited_by)
  values (p_apartment, p_flat, lower(trim(p_email)), p_relationship, p_role, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), now() + make_interval(days => p_ttl_days), auth.uid()) returning id into v_id;
  perform public.fnd_audit(p_apartment, 'invited', 'invitation', v_id::text, jsonb_build_object('flat', p_flat, 'relationship', p_relationship, 'role', p_role));
  return jsonb_build_object('invitation_id', v_id, 'token', v_token);   -- the token is shown once; only its hash is stored
end $$;
create function public.fnd_accept_invitation(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); i public.fnd_invitations; v_email text; v_mem uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into i from public.fnd_invitations where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') for update;
  if i.id is null or i.status <> 'pending' then raise exception 'this invitation is not valid' using errcode = '22023'; end if;
  if i.expires_at < now() then update public.fnd_invitations set status = 'expired', closed_at = now() where id = i.id; raise exception 'this invitation has expired' using errcode = '22023'; end if;
  select lower(email) into v_email from auth.users where id = v_uid;
  if v_email is distinct from i.email then raise exception 'this invitation was issued to a different email address' using errcode = '42501'; end if;
  insert into public.fnd_user_profiles (user_id) values (v_uid) on conflict do nothing;
  select id into v_mem from public.fnd_memberships where user_id = v_uid and apartment_id = i.apartment_id and status = 'active' and valid_during @> current_date;
  if v_mem is null then insert into public.fnd_memberships (user_id, apartment_id, created_by) values (v_uid, i.apartment_id, i.invited_by) returning id into v_mem; end if;
  if i.relationship is not null and i.flat_id is not null then
    insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship) values (i.apartment_id, i.flat_id, v_mem, i.relationship) on conflict do nothing;
  end if;
  if i.management_role is not null then insert into public.fnd_management_roles (apartment_id, membership_id, role) values (i.apartment_id, v_mem, i.management_role) on conflict do nothing; end if;
  update public.fnd_invitations set status = 'accepted', closed_at = now(), accepted_membership_id = v_mem where id = i.id;
  perform public.fnd_audit(i.apartment_id, 'invitation_accepted', 'invitation', i.id::text, jsonb_build_object('membership', v_mem));
  return jsonb_build_object('membership_id', v_mem, 'apartment_id', i.apartment_id);
end $$;
create function public.fnd_revoke_invitation(p_invitation uuid) returns void language plpgsql security definer set search_path = '' as $$
declare i public.fnd_invitations;
begin
  select * into i from public.fnd_invitations where id = p_invitation for update;
  if i.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_is_admin(i.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if i.status <> 'pending' then raise exception 'only a pending invitation can be revoked' using errcode = '55000'; end if;
  update public.fnd_invitations set status = 'revoked', closed_at = now() where id = i.id;
  perform public.fnd_audit(i.apartment_id, 'invitation_revoked', 'invitation', i.id::text, '{}'::jsonb);
end $$;
-- Revocation ends access TODAY and keeps every historical row (relationships, responsibility, roles are closed, not deleted). The last administrator cannot be revoked.
create function public.fnd_revoke_membership(p_membership uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare m public.fnd_memberships; v_end date := current_date;
begin
  select * into m from public.fnd_memberships where id = p_membership for update;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_is_admin(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.status = 'revoked' then return; end if;
  if exists (select 1 from public.fnd_management_roles r where r.membership_id = m.id and r.role = 'admin' and r.valid_during @> current_date)
     and (select count(*) from public.fnd_management_roles r join public.fnd_memberships mm on mm.id = r.membership_id where r.apartment_id = m.apartment_id and r.role = 'admin' and r.valid_during @> current_date and mm.status = 'active') <= 1 then
    raise exception 'the last administrator cannot be revoked' using errcode = '55000';
  end if;
  update public.fnd_memberships set status = 'revoked', revoked_at = now(), revoked_by = auth.uid(), revoke_reason = p_reason, valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where id = m.id;
  update public.fnd_management_roles set valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where membership_id = m.id and (upper_inf(valid_during) or upper(valid_during) > v_end);
  update public.fnd_flat_relationships set valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where membership_id = m.id and (upper_inf(valid_during) or upper(valid_during) > v_end);
  update public.fnd_flat_responsibility set valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where membership_id = m.id and (upper_inf(valid_during) or upper(valid_during) > v_end);
  perform public.fnd_audit(m.apartment_id, 'membership_revoked', 'membership', m.id::text, jsonb_build_object('reason', p_reason));
end $$;
-- Copies the LEGACY memberships of one apartment into the new identity tables. Read-only against legacy; idempotent; callable only by that apartment's legacy admin. Never deletes or edits a legacy row.
create function public.fnd_backfill_from_legacy(p_apartment uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare l record; v_mem uuid; v_members int := 0; v_roles int := 0; v_rels int := 0; v_resp int := 0; v_since date;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.living_memberships where user_id = auth.uid() and apartment_id = p_apartment and role = 'admin') then raise exception 'not allowed' using errcode = '42501'; end if;
  for l in select * from public.living_memberships where apartment_id = p_apartment order by created_at loop
    v_since := (l.created_at at time zone 'UTC')::date;
    insert into public.fnd_user_profiles (user_id) values (l.user_id) on conflict do nothing;
    select id into v_mem from public.fnd_memberships where user_id = l.user_id and apartment_id = p_apartment and status = 'active';
    if v_mem is null then insert into public.fnd_memberships (user_id, apartment_id, valid_during, created_by) values (l.user_id, p_apartment, daterange(v_since, null, '[)'), auth.uid()) returning id into v_mem; v_members := v_members + 1; end if;
    if l.role in ('admin', 'treasurer') and not exists (select 1 from public.fnd_management_roles where membership_id = v_mem and role = l.role and upper_inf(valid_during)) then
      insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values (p_apartment, v_mem, l.role, daterange(v_since, null, '[)')); v_roles := v_roles + 1; end if;
    if l.flat_id is not null then
      if not exists (select 1 from public.fnd_flat_relationships where membership_id = v_mem and flat_id = l.flat_id and relationship = 'owner' and upper_inf(valid_during)) then
        insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship, is_primary_contact, valid_during) values (p_apartment, l.flat_id, v_mem, 'owner', true, daterange(v_since, null, '[)')); v_rels := v_rels + 1; end if;
      if not exists (select 1 from public.fnd_flat_responsibility where flat_id = l.flat_id and upper_inf(valid_during)) then
        insert into public.fnd_flat_responsibility (apartment_id, flat_id, membership_id, basis, valid_during) values (p_apartment, l.flat_id, v_mem, 'owner', daterange(v_since, null, '[)')); v_resp := v_resp + 1; end if;
    end if;
  end loop;
  perform public.fnd_audit(p_apartment, 'legacy_backfill', 'apartment', p_apartment::text, jsonb_build_object('memberships', v_members, 'roles', v_roles, 'relationships', v_rels, 'responsibility', v_resp));
  return jsonb_build_object('memberships', v_members, 'roles', v_roles, 'relationships', v_rels, 'responsibility', v_resp);
end $$;
-- Closes a financial period: no later posting into it (corrections post into an open period and reference the original).
create function public.fnd_lock_period(p_period uuid) returns void language plpgsql security definer set search_path = '' as $$
declare p public.fnd_financial_periods;
begin
  select * into p from public.fnd_financial_periods where id = p_period for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_is_admin(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.fnd_financial_periods set status = 'locked', locked_at = now(), locked_by = auth.uid() where id = p.id and status = 'open';
  perform public.fnd_audit(p.apartment_id, 'period_locked', 'financial_period', p.id::text, jsonb_build_object('start', p.period_start, 'end', p.period_end));
end $$;

-- ── 13. Read views (the caller's row-level security applies) ──
create view public.fnd_v_trial_balance with (security_invoker = true) as
  select e.apartment_id, a.code as account_code, a.name as account_name, a.type as account_type, f.code as fund_code,
         coalesce(sum(e.amount) filter (where e.side = 'debit'), 0) as debit_total, coalesce(sum(e.amount) filter (where e.side = 'credit'), 0) as credit_total,
         case a.normal_side when 'debit' then coalesce(sum(e.amount) filter (where e.side = 'debit'), 0) - coalesce(sum(e.amount) filter (where e.side = 'credit'), 0)
                            else coalesce(sum(e.amount) filter (where e.side = 'credit'), 0) - coalesce(sum(e.amount) filter (where e.side = 'debit'), 0) end as balance
  from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id
  where public.fnd_is_manager(e.apartment_id)   -- apartment-level statement: managers only (a resident's own-flat rows are in fnd_v_flat_ledger)
  group by e.apartment_id, a.code, a.name, a.type, a.normal_side, f.code;
-- a flat's running position: receivable minus advance (positive = the flat owes; negative = an advance is on file); every row names its transaction (drill-down)
create view public.fnd_v_flat_ledger with (security_invoker = true) as
  select e.apartment_id, e.flat_id, t.id as txn_id, t.txn_date, t.kind, t.description, a.code as account_code, e.side, e.amount,
         case e.side when 'debit' then e.amount else -e.amount end as signed_amount,
         sum(case e.side when 'debit' then e.amount else -e.amount end) over (partition by e.flat_id order by t.txn_date, t.posted_at, e.id) as running_position
  from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id
  where e.flat_id is not null and a.code in ('MAINT_RECEIVABLE', 'RESIDENT_ADVANCE');
create view public.fnd_v_flat_position with (security_invoker = true) as
  select apartment_id, flat_id, sum(signed_amount) as position, sum(signed_amount) filter (where account_code = 'MAINT_RECEIVABLE') as receivable, -sum(signed_amount) filter (where account_code = 'RESIDENT_ADVANCE') as advance
  from public.fnd_v_flat_ledger group by apartment_id, flat_id;
create view public.fnd_v_income_expenditure with (security_invoker = true) as
  select e.apartment_id, p.id as period_id, p.period_start, p.period_end,
         coalesce(sum(e.amount) filter (where a.type = 'income' and e.side = 'credit'), 0) - coalesce(sum(e.amount) filter (where a.type = 'income' and e.side = 'debit'), 0) as income,
         coalesce(sum(e.amount) filter (where a.type = 'expense' and e.side = 'debit'), 0) - coalesce(sum(e.amount) filter (where a.type = 'expense' and e.side = 'credit'), 0) as expense
  from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_financial_periods p on p.id = t.period_id join public.fnd_ledger_accounts a on a.id = e.account_id
  where a.type in ('income', 'expense') and public.fnd_is_manager(e.apartment_id) group by e.apartment_id, p.id, p.period_start, p.period_end;
create view public.fnd_v_cash_movements with (security_invoker = true) as
  select e.apartment_id, p.id as period_id, p.period_start, a.code as account_code,
         coalesce(sum(e.amount) filter (where e.side = 'debit'), 0) as money_in, coalesce(sum(e.amount) filter (where e.side = 'credit'), 0) as money_out,
         coalesce(sum(e.amount) filter (where e.side = 'debit'), 0) - coalesce(sum(e.amount) filter (where e.side = 'credit'), 0) as net
  from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_financial_periods p on p.id = t.period_id join public.fnd_ledger_accounts a on a.id = e.account_id
  where a.code in ('BANK', 'CASH') and public.fnd_is_manager(e.apartment_id) group by e.apartment_id, p.id, p.period_start, a.code;

-- ── 14. Row-level security and privileges: clients may only READ; every write goes through a function above ──
do $$
declare t text;
begin
  foreach t in array array['fnd_currencies', 'fnd_regional_templates', 'fnd_user_profiles', 'fnd_blocks', 'fnd_flat_details', 'fnd_memberships', 'fnd_management_roles', 'fnd_flat_relationships', 'fnd_flat_responsibility', 'fnd_invitations',
                           'fnd_apartment_settings', 'fnd_ledger_accounts', 'fnd_funds', 'fnd_money_accounts', 'fnd_parties', 'fnd_financial_periods', 'fnd_ledger_transactions', 'fnd_ledger_entries', 'fnd_audit_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end $$;
create policy fnd_currencies_read on public.fnd_currencies for select to authenticated using (true);
create policy fnd_templates_read on public.fnd_regional_templates for select to authenticated using (true);
create policy fnd_profiles_own on public.fnd_user_profiles for select to authenticated using (user_id = auth.uid());
create policy fnd_blocks_read on public.fnd_blocks for select to authenticated using (public.fnd_is_member(apartment_id));
create policy fnd_flat_details_read on public.fnd_flat_details for select to authenticated using (public.fnd_is_member(apartment_id));
create policy fnd_memberships_read on public.fnd_memberships for select to authenticated using (user_id = auth.uid() or public.fnd_is_manager(apartment_id));
create policy fnd_roles_read on public.fnd_management_roles for select to authenticated using (public.fnd_is_manager(apartment_id) or membership_id in (select id from public.fnd_memberships where user_id = auth.uid()));
create policy fnd_relationships_read on public.fnd_flat_relationships for select to authenticated using (public.fnd_is_manager(apartment_id) or flat_id in (select public.fnd_my_flat_ids(apartment_id)));
create policy fnd_responsibility_read on public.fnd_flat_responsibility for select to authenticated using (public.fnd_is_manager(apartment_id) or flat_id in (select public.fnd_my_flat_ids(apartment_id)));
create policy fnd_invitations_read on public.fnd_invitations for select to authenticated using (public.fnd_is_admin(apartment_id));
create policy fnd_settings_read on public.fnd_apartment_settings for select to authenticated using (public.fnd_is_member(apartment_id));
create policy fnd_accounts_read on public.fnd_ledger_accounts for select to authenticated using (public.fnd_is_member(apartment_id));
create policy fnd_funds_read on public.fnd_funds for select to authenticated using (public.fnd_is_member(apartment_id));
create policy fnd_money_accounts_read on public.fnd_money_accounts for select to authenticated using (public.fnd_is_manager(apartment_id));
create policy fnd_parties_read on public.fnd_parties for select to authenticated using (public.fnd_is_manager(apartment_id));
create policy fnd_periods_read on public.fnd_financial_periods for select to authenticated using (public.fnd_is_member(apartment_id));
create policy fnd_txn_read on public.fnd_ledger_transactions for select to authenticated using (
  public.fnd_is_manager(apartment_id) or exists (select 1 from public.fnd_ledger_entries e where e.txn_id = fnd_ledger_transactions.id and e.flat_id in (select public.fnd_my_flat_ids(e.apartment_id))));
create policy fnd_entries_read on public.fnd_ledger_entries for select to authenticated using (public.fnd_is_manager(apartment_id) or flat_id in (select public.fnd_my_flat_ids(apartment_id)));
create policy fnd_audit_read on public.fnd_audit_events for select to authenticated using (public.fnd_is_manager(apartment_id));
-- parties and money accounts are written only by administrators through ordinary DML? No: through functions only. Vendors are created by this function:
create function public.fnd_add_party(p_apartment uuid, p_name text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.fnd_parties (apartment_id, kind, name) values (p_apartment, 'vendor', p_name) returning id into v;
  return v;
end $$;
do $$
declare v text;
begin
  for v in select unnest(array['fnd_v_trial_balance', 'fnd_v_flat_ledger', 'fnd_v_flat_position', 'fnd_v_income_expenditure', 'fnd_v_cash_movements']) loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

-- every function that changes state or reads on behalf of a caller: callable by signed-in users only (never anon or PUBLIC); internal helpers stay private
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fnd\_%' loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname in ('fnd_period_for', 'fnd_audit', 'fnd_forbid_change', 'fnd_txn_period_guard', 'fnd_check_txn_balance', 'fnd_trg_entries_balance', 'fnd_trg_txn_has_entries', 'fnd_settings_guard') then execute format('revoke all on function %s from authenticated', f.sig);
    else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

-- ── 15. Assertions: refuse to commit unless the result is exactly what was designed ──
do $$
declare t text; n int;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'fnd\_%' loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'RLS is not enabled on %', t; end if;
    if has_table_privilege('anon', ('public.' || t)::regclass, 'SELECT, INSERT, UPDATE, DELETE') then raise exception 'anon has privileges on %', t; end if;
    if has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'authenticated can write % directly', t; end if;
  end loop;
  select count(*) into n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fnd\_%' and p.prosecdef and coalesce(p.proconfig, '{}'::text[]) <> array['search_path=""'];
  if n > 0 then raise exception '% SECURITY DEFINER foundation functions lack an empty search_path', n; end if;
  select count(*) into n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fnd\_%' and has_function_privilege('anon', p.oid, 'EXECUTE');
  if n > 0 then raise exception '% foundation functions are executable by anon', n; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.fnd_ledger_entries'::regclass and tgname = 'fnd_entries_balance' and tgdeferrable and tginitdeferred) then raise exception 'the deferred balance trigger is missing'; end if;
  if (select count(*) from public.fnd_currencies) < 5 or not exists (select 1 from public.fnd_regional_templates where code = 'IN') then raise exception 'reference data is missing'; end if;
end $$;

commit;
