-- NIVENXA Living, package 6r (LOCAL / UNAPPLIED): bank statement import with duplicate detection, matching of statement lines to ledger transactions (partial and combined), recording a resident payment from a statement line,
-- authorised corrections, the bank reconciliation statement and its sign-off. Requires 6q (and every earlier package). It changes NO earlier function: payments are still recorded, allocated, reversed and applied by the existing functions.
-- A screenshot, a UPI reference typed by a resident, or an app launch is never proof of settlement: a payment is "seen on the bank statement" only when a manager matches it to an imported statement line, and until then the
-- views list it as recorded but not seen. The statement line is a fact imported from the bank and is never edited.

do $$
begin
  if to_regprocedure('public.biz_import_confirm(uuid,text)') is null then raise exception 'package 6q must be applied first'; end if;
  if to_regclass('public.biz_bank_statements') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Statements, lines, matches, sign-offs ═══
create table public.biz_bank_statements (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  money_account_id uuid not null,
  source_name text not null check (length(source_name) between 1 and 200),
  checksum text not null,
  status text not null default 'staged' check (status in ('staged', 'imported', 'discarded')),
  period_from date,
  period_to date,
  opening_balance numeric(20, 3),
  closing_balance numeric(20, 3),
  row_count int not null,
  new_count int not null default 0,
  duplicate_count int not null default 0,
  error_count int not null default 0,
  confirm_key text,
  result jsonb,
  discard_reason text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  confirmed_by uuid,
  confirmed_at timestamptz,
  foreign key (money_account_id, apartment_id) references public.fnd_money_accounts (id, apartment_id) on delete restrict,
  unique (id, apartment_id),
  check ((status = 'imported') = (confirmed_at is not null) or status = 'discarded')
);
create table public.biz_bank_stage_rows (
  statement_id uuid not null references public.biz_bank_statements (id) on delete restrict,
  row_no int not null,
  raw jsonb not null,
  normalized jsonb,
  status text not null check (status in ('new', 'duplicate', 'error')),
  messages jsonb not null default '[]',
  primary key (statement_id, row_no)
);
create table public.biz_bank_lines (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  money_account_id uuid not null,
  statement_id uuid not null,
  line_no int not null,
  txn_date date not null,
  direction text not null check (direction in ('credit', 'debit')),   -- credit = money into the account
  amount numeric(20, 3) not null check (amount > 0),
  reference text check (reference is null or length(reference) <= 80),
  description text check (description is null or length(description) <= 300),
  balance_after numeric(20, 3),
  fingerprint text not null,
  occurrence int not null check (occurrence >= 1),
  state text not null default 'active' check (state in ('active', 'discarded')),
  created_at timestamptz not null default now(),
  foreign key (statement_id, apartment_id) references public.biz_bank_statements (id, apartment_id) on delete restrict,
  foreign key (money_account_id, apartment_id) references public.fnd_money_accounts (id, apartment_id) on delete restrict,
  unique (id, apartment_id),
  unique (statement_id, line_no)
);
create unique index biz_bank_lines_dup_uk on public.biz_bank_lines (money_account_id, fingerprint, occurrence) where state = 'active';
create index biz_bank_lines_date_idx on public.biz_bank_lines (money_account_id, txn_date) where state = 'active';
create table public.biz_bank_matches (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  line_id uuid not null,
  txn_id uuid not null,
  amount numeric(20, 3) not null check (amount > 0),
  origin text not null check (origin in ('matched_existing', 'recorded_from_line')),
  note text check (note is null or length(note) <= 300),
  idem_key text not null check (length(idem_key) between 8 and 200),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid,
  undo_reason text,
  foreign key (line_id, apartment_id) references public.biz_bank_lines (id, apartment_id) on delete restrict,
  foreign key (txn_id, apartment_id) references public.fnd_ledger_transactions (id, apartment_id) on delete restrict,
  unique (apartment_id, idem_key),
  check ((undone_at is null) = (undone_by is null) and (undone_at is null) = (undo_reason is null))
);
create index biz_bank_matches_line_idx on public.biz_bank_matches (line_id) where undone_at is null;
create index biz_bank_matches_txn_idx on public.biz_bank_matches (txn_id) where undone_at is null;
create table public.biz_bank_reconciliations (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  money_account_id uuid not null,
  as_of date not null,
  bank_closing numeric(20, 3) not null,
  book_balance numeric(20, 3) not null,
  bank_items_not_in_books numeric(20, 3) not null,      -- net (credits less debits) on the statement and not matched to a ledger transaction
  book_items_not_on_statement numeric(20, 3) not null,  -- net (receipts less payments) in the ledger and not matched to a statement line
  unexplained numeric(20, 3) not null,
  variance_accepted boolean not null default false,
  note text check (note is null or length(note) <= 500),
  idem_key text not null check (length(idem_key) between 8 and 200),
  signed_by uuid not null,
  signed_at timestamptz not null default now(),
  foreign key (money_account_id, apartment_id) references public.fnd_money_accounts (id, apartment_id) on delete restrict,
  unique (apartment_id, idem_key),
  check (variance_accepted = (unexplained <> 0))
);

create function public.biz_i_bank_line_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'a bank statement line is never deleted' using errcode = '55000'; end if;
  if new.id <> old.id or new.apartment_id <> old.apartment_id or new.money_account_id <> old.money_account_id or new.statement_id <> old.statement_id or new.line_no <> old.line_no or new.txn_date <> old.txn_date
     or new.direction <> old.direction or new.amount <> old.amount or new.reference is distinct from old.reference or new.description is distinct from old.description or new.balance_after is distinct from old.balance_after
     or new.fingerprint <> old.fingerprint or new.occurrence <> old.occurrence or new.created_at <> old.created_at then
    raise exception 'a bank statement line is a fact imported from the bank and cannot be edited' using errcode = '55000'; end if;
  if old.state = 'discarded' and new.state <> 'discarded' then raise exception 'a discarded line cannot be restored' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_bank_lines_guard before update or delete on public.biz_bank_lines for each row execute function public.biz_i_bank_line_guard();
create trigger biz_bank_lines_no_truncate before truncate on public.biz_bank_lines for each statement execute function public.biz_i_forbid_change();
create function public.biz_i_bank_match_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'a match is never deleted; undo it with a reason' using errcode = '55000'; end if;
  if old.undone_at is not null then raise exception 'an undone match cannot change' using errcode = '55000'; end if;
  if new.id <> old.id or new.apartment_id <> old.apartment_id or new.line_id <> old.line_id or new.txn_id <> old.txn_id or new.amount <> old.amount or new.origin <> old.origin or new.idem_key <> old.idem_key or new.created_at <> old.created_at or new.created_by <> old.created_by then
    raise exception 'only the undo of a match can be recorded' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_bank_matches_guard before update or delete on public.biz_bank_matches for each row execute function public.biz_i_bank_match_guard();
create trigger biz_bank_matches_no_truncate before truncate on public.biz_bank_matches for each statement execute function public.biz_i_forbid_change();
create trigger biz_bank_reconciliations_no_change before update or delete on public.biz_bank_reconciliations for each row execute function public.biz_i_forbid_change();
create trigger biz_bank_reconciliations_no_truncate before truncate on public.biz_bank_reconciliations for each statement execute function public.biz_i_forbid_change();

-- ═══ 2. Internal helpers ═══
-- net movement of a ledger transaction on a ledger account: debits less credits (positive = money in)
create function public.biz_i_txn_net(p_txn uuid, p_account uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case side when 'debit' then amount else -amount end), 0) from public.fnd_ledger_entries where txn_id = p_txn and account_id = p_account
$$;
create function public.biz_i_bank_line_matched(p_line uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0) from public.biz_bank_matches where line_id = p_line and undone_at is null
$$;
create function public.biz_i_bank_txn_matched(p_txn uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0) from public.biz_bank_matches where txn_id = p_txn and undone_at is null
$$;
create function public.biz_i_bank_ledger_account(p_account uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select ledger_account_id from public.fnd_money_accounts where id = p_account
$$;
create function public.biz_i_bank_fingerprint(p_account uuid, p_date date, p_dir text, p_amount numeric, p_ref text, p_desc text) returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_account::text || '|' || p_date::text || '|' || p_dir || '|' || to_char(p_amount, 'FM999999999999990.000') || '|' || lower(regexp_replace(coalesce(p_ref, ''), '\s+', ' ', 'g')) || '|' || lower(regexp_replace(coalesce(p_desc, ''), '\s+', ' ', 'g')), 'UTF8')), 'hex')
$$;

-- ═══ 3. Importing a statement: stage, review, confirm ═══
create function public.biz_bank_stage(p_apartment uuid, p_account uuid, p_rows jsonb, p_source text, p_opening numeric default null, p_closing numeric default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; x jsonb; n int := 0; v_st text; v_msgs jsonb; v_norm jsonb; v_date date; v_dir text; v_amt numeric; v_ref text; v_desc text; v_bal numeric; v_fp text; v_occ int; v_counts jsonb := '{}';
        v_new int := 0; v_dup int := 0; v_err int := 0; v_min date; v_max date; v_sum text; v_prev uuid; v_cr numeric; v_db numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.fnd_money_accounts where id = p_account and apartment_id = p_apartment and kind = 'bank') then raise exception 'that is not a bank account of this apartment' using errcode = '22023'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'the statement has no rows' using errcode = '22023'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'at most 5000 rows can be imported at once' using errcode = '22023'; end if;
  if p_source is null or length(trim(p_source)) = 0 then raise exception 'a file name is required' using errcode = '22023'; end if;
  v_sum := encode(sha256(convert_to(p_account::text || ':' || p_rows::text, 'UTF8')), 'hex');
  select id into v_prev from public.biz_bank_statements where apartment_id = p_apartment and money_account_id = p_account and checksum = v_sum and status = 'imported' limit 1;
  insert into public.biz_bank_statements (apartment_id, money_account_id, source_name, checksum, opening_balance, closing_balance, row_count, created_by)
  values (p_apartment, p_account, left(trim(p_source), 200), v_sum, p_opening, p_closing, jsonb_array_length(p_rows), auth.uid()) returning id into v_id;
  for x in select value from jsonb_array_elements(p_rows) loop
    n := n + 1; v_msgs := '[]'; v_st := 'new'; v_norm := null; v_date := null; v_dir := null; v_amt := null; v_bal := null;
    if jsonb_typeof(x) <> 'object' then v_msgs := v_msgs || to_jsonb('the row is not a set of columns'::text); v_st := 'error';
    else
      begin v_date := (x->>'date')::date; exception when others then v_date := null; end;
      if v_date is null then v_msgs := v_msgs || to_jsonb('the date is missing or not a valid date (use year-month-day)'::text); v_st := 'error';
      elsif v_date > current_date + 1 or v_date < date '2000-01-01' then v_msgs := v_msgs || to_jsonb('the date is outside the believable range'::text); v_st := 'error'; end if;
      v_dir := lower(nullif(trim(coalesce(x->>'direction', '')), ''));
      v_cr := null; v_db := null;
      begin v_cr := nullif(trim(coalesce(x->>'credit', '')), '')::numeric; v_db := nullif(trim(coalesce(x->>'debit', '')), '')::numeric; exception when others then v_msgs := v_msgs || to_jsonb('a credit or debit amount is not a number'::text); v_st := 'error'; end;
      if v_dir is null then
        if coalesce(v_cr, 0) > 0 and coalesce(v_db, 0) = 0 then v_dir := 'credit'; v_amt := v_cr;
        elsif coalesce(v_db, 0) > 0 and coalesce(v_cr, 0) = 0 then v_dir := 'debit'; v_amt := v_db;
        else v_msgs := v_msgs || to_jsonb('the row needs a direction (credit or debit) or exactly one of the credit and debit amounts'::text); v_st := 'error'; end if;
      elsif v_dir not in ('credit', 'debit') then v_msgs := v_msgs || to_jsonb('the direction must be credit or debit'::text); v_st := 'error';
      else
        begin v_amt := coalesce((x->>'amount')::numeric, case v_dir when 'credit' then v_cr else v_db end); exception when others then v_amt := null; end;
      end if;
      if v_amt is null or v_amt <= 0 or v_amt > 1000000000 then if not (v_st = 'error' and v_dir is null) then v_msgs := v_msgs || to_jsonb('the amount must be more than 0'::text); end if; v_st := 'error'; end if;
      v_ref := left(nullif(trim(coalesce(x->>'reference', '')), ''), 80); v_desc := left(nullif(trim(coalesce(x->>'description', '')), ''), 300);
      if nullif(trim(coalesce(x->>'balance', '')), '') is not null then begin v_bal := (x->>'balance')::numeric; exception when others then v_msgs := v_msgs || to_jsonb('the balance is not a number'::text); v_st := 'error'; end; end if;
      if v_st <> 'error' then
        v_fp := public.biz_i_bank_fingerprint(p_account, v_date, v_dir, round(v_amt, 3), v_ref, v_desc);
        v_occ := coalesce((v_counts->>v_fp)::int, 0) + 1; v_counts := jsonb_set(v_counts, array[v_fp], to_jsonb(v_occ));
        v_norm := jsonb_build_object('date', v_date, 'direction', v_dir, 'amount', round(v_amt, 3), 'reference', v_ref, 'description', v_desc, 'balance', v_bal, 'fingerprint', v_fp, 'occurrence', v_occ);
        if exists (select 1 from public.biz_bank_lines where money_account_id = p_account and fingerprint = v_fp and occurrence = v_occ and state = 'active') then
          v_st := 'duplicate'; v_msgs := v_msgs || to_jsonb('this line was already imported from an earlier statement and will be skipped'::text); end if;
        if v_min is null or v_date < v_min then v_min := v_date; end if;
        if v_max is null or v_date > v_max then v_max := v_date; end if;
      end if;
    end if;
    insert into public.biz_bank_stage_rows (statement_id, row_no, raw, normalized, status, messages) values (v_id, n, case when jsonb_typeof(x) = 'object' then x else jsonb_build_object('value', x) end, v_norm, v_st, v_msgs);
    if v_st = 'new' then v_new := v_new + 1; elsif v_st = 'duplicate' then v_dup := v_dup + 1; else v_err := v_err + 1; end if;
  end loop;
  update public.biz_bank_statements set new_count = v_new, duplicate_count = v_dup, error_count = v_err, period_from = v_min, period_to = v_max where id = v_id;
  perform public.fnd_audit(p_apartment, 'bank_statement_staged', 'bank_statement', v_id::text, jsonb_build_object('rows', n, 'new', v_new, 'duplicates', v_dup, 'errors', v_err));
  return jsonb_build_object('statement_id', v_id, 'rows', n, 'new', v_new, 'duplicates', v_dup, 'errors', v_err, 'already_imported', v_prev is not null);
end $$;

create function public.biz_bank_import_confirm(p_statement uuid, p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.biz_bank_statements; r record; v_n int := 0; v_dup int := 0; v_out jsonb; v_no int := 0;
begin
  select * into s from public.biz_bank_statements where id = p_statement for update;
  if s.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(s.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(trim(p_key)) < 8 then raise exception 'an idempotency key of at least 8 characters is required' using errcode = '22023'; end if;
  if s.status = 'imported' then
    if s.confirm_key = p_key then return s.result || jsonb_build_object('replayed', true); end if;
    raise exception 'this statement was already imported' using errcode = '55000';
  end if;
  if s.status <> 'staged' then raise exception 'this statement was discarded' using errcode = '55000'; end if;
  if s.error_count > 0 then raise exception 'the statement still has % rows with errors; correct the file and stage it again', s.error_count using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('bank:' || s.money_account_id::text, 0));
  for r in select row_no, normalized as n, status from public.biz_bank_stage_rows where statement_id = s.id order by row_no loop
    if r.status = 'duplicate' or exists (select 1 from public.biz_bank_lines where money_account_id = s.money_account_id and fingerprint = r.n->>'fingerprint' and occurrence = (r.n->>'occurrence')::int and state = 'active') then v_dup := v_dup + 1; continue; end if;
    v_no := v_no + 1;
    insert into public.biz_bank_lines (apartment_id, money_account_id, statement_id, line_no, txn_date, direction, amount, reference, description, balance_after, fingerprint, occurrence)
    values (s.apartment_id, s.money_account_id, s.id, r.row_no, (r.n->>'date')::date, r.n->>'direction', (r.n->>'amount')::numeric, r.n->>'reference', r.n->>'description', nullif(r.n->>'balance', '')::numeric, r.n->>'fingerprint', (r.n->>'occurrence')::int);
    v_n := v_n + 1;
  end loop;
  v_out := jsonb_build_object('lines_imported', v_n, 'duplicates_skipped', v_dup, 'replayed', false);
  update public.biz_bank_statements set status = 'imported', confirm_key = p_key, result = v_out, new_count = v_n, duplicate_count = v_dup, confirmed_by = auth.uid(), confirmed_at = now() where id = s.id;
  perform public.fnd_audit(s.apartment_id, 'bank_statement_imported', 'bank_statement', s.id::text, v_out);
  return v_out;
end $$;

-- A staged statement can be discarded by a manager. An IMPORTED statement is corrected by an administrator only, with a reason, and only while none of its lines is matched.
create function public.biz_bank_import_discard(p_statement uuid, p_reason text default null) returns void language plpgsql security definer set search_path = '' as $$
declare s public.biz_bank_statements;
begin
  select * into s from public.biz_bank_statements where id = p_statement for update;
  if s.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if s.status = 'discarded' then raise exception 'already discarded' using errcode = '55000'; end if;
  if s.status = 'staged' then
    if not public.fnd_can_post(s.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
    update public.biz_bank_statements set status = 'discarded', discard_reason = left(coalesce(p_reason, 'discarded before import'), 300) where id = s.id;
  else
    if not public.fnd_is_admin(s.apartment_id) then raise exception 'only an administrator can remove an imported statement' using errcode = '42501'; end if;
    if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
    if exists (select 1 from public.biz_bank_matches m join public.biz_bank_lines l on l.id = m.line_id where l.statement_id = s.id and m.undone_at is null) then raise exception 'a line of this statement is still matched; undo the matches first' using errcode = '55000'; end if;
    update public.biz_bank_lines set state = 'discarded' where statement_id = s.id;
    update public.biz_bank_statements set status = 'discarded', discard_reason = left(trim(p_reason), 300) where id = s.id;
  end if;
  perform public.fnd_audit(s.apartment_id, 'bank_statement_discarded', 'bank_statement', s.id::text, jsonb_build_object('was', s.status, 'reason', p_reason));
end $$;

-- ═══ 4. Candidates (never applied automatically) ═══
create function public.biz_bank_suggest(p_line uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l public.biz_bank_lines; v_acct uuid; v_rem numeric; v_cand jsonb; v_single jsonb; v_pairs jsonb;
begin
  select * into l from public.biz_bank_lines where id = p_line;
  if l.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(l.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  v_acct := public.biz_i_bank_ledger_account(l.money_account_id);
  v_rem := l.amount - public.biz_i_bank_line_matched(l.id);
  select coalesce(jsonb_agg(to_jsonb(q) order by q.score desc, abs(q.txn_date - l.txn_date), q.txn_id), '[]') into v_cand from (
    select t.id as txn_id, t.txn_date, t.kind, t.description, abs(n.net) - public.biz_i_bank_txn_matched(t.id) as remaining, f.flat_no, rp.reference,
           (case when rp.reference is not null and length(rp.reference) >= 4 and (lower(coalesce(l.reference, '')) = lower(rp.reference) or lower(coalesce(l.description, '')) like '%' || lower(rp.reference) || '%') then 50 else 0 end)
           + (case when abs(n.net) - public.biz_i_bank_txn_matched(t.id) = v_rem then 30 else 0 end)
           + (case when abs(t.txn_date - l.txn_date) <= 3 then 10 else 0 end) as score
      from public.fnd_ledger_transactions t
      cross join lateral (select public.biz_i_txn_net(t.id, v_acct) as net) n
      left join public.biz_resident_payments rp on rp.txn_id = t.id left join public.living_flats f on f.id = rp.flat_id
     where t.apartment_id = l.apartment_id and n.net <> 0 and (case l.direction when 'credit' then n.net > 0 else n.net < 0 end)
       and abs(n.net) - public.biz_i_bank_txn_matched(t.id) > 0 and t.txn_date between l.txn_date - 30 and l.txn_date + 30
     order by abs(t.txn_date - l.txn_date) limit 60) q;
  select coalesce(jsonb_agg(jsonb_build_object('txn_id', c.txn_id, 'date', c.txn_date, 'kind', c.kind, 'description', c.description, 'remaining', c.remaining, 'flat_no', c.flat_no, 'reference', c.reference, 'score', c.score) order by c.score desc, abs(c.txn_date - l.txn_date)), '[]') into v_single
    from (select * from jsonb_to_recordset(v_cand) as x(txn_id uuid, txn_date date, kind text, description text, remaining numeric, flat_no text, reference text, score int) where score > 0 order by score desc limit 8) c;
  select coalesce(jsonb_agg(jsonb_build_array(a.txn_id, b.txn_id) order by a.txn_date, a.txn_id, b.txn_id), '[]') into v_pairs
    from jsonb_to_recordset(v_cand) as a(txn_id uuid, txn_date date, remaining numeric)
    join jsonb_to_recordset(v_cand) as b(txn_id uuid, txn_date date, remaining numeric) on a.txn_id < b.txn_id and a.remaining + b.remaining = v_rem and abs(a.txn_date - b.txn_date) <= 7;
  return jsonb_build_object('line_remaining', v_rem, 'single', v_single, 'combined_pairs', v_pairs);
end $$;

-- ═══ 5. Matching, recording from a line, undoing ═══
create function public.biz_i_bank_match_write(p_line uuid, p_txn uuid, p_amount numeric, p_origin text, p_key text, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare l public.biz_bank_lines; t public.fnd_ledger_transactions; v_acct uuid; v_net numeric; v_id uuid; old public.biz_bank_matches;
begin
  select * into l from public.biz_bank_lines where id = p_line for update;
  if l.id is null or l.state <> 'active' then raise exception 'that statement line is not available' using errcode = 'PT404'; end if;
  select * into t from public.fnd_ledger_transactions where id = p_txn and apartment_id = l.apartment_id;
  if t.id is null then raise exception 'that ledger transaction is not in this apartment' using errcode = 'PT404'; end if;
  select * into old from public.biz_bank_matches where apartment_id = l.apartment_id and idem_key = p_key;
  if old.id is not null then
    if old.line_id = p_line and old.txn_id = p_txn and old.amount = p_amount then return old.id; end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'the matched amount must be more than 0' using errcode = '22023'; end if;
  v_acct := public.biz_i_bank_ledger_account(l.money_account_id);
  v_net := public.biz_i_txn_net(t.id, v_acct);
  if v_net = 0 then raise exception 'that transaction does not touch this bank account' using errcode = '22023'; end if;
  if (l.direction = 'credit') <> (v_net > 0) then raise exception 'a % line cannot be matched to a transaction that moved money %', l.direction, case when v_net > 0 then 'in' else 'out' end using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('bankmatch:' || t.id::text, 0));
  if p_amount > l.amount - public.biz_i_bank_line_matched(l.id) then raise exception 'the amount (%) is more than the unmatched part of the statement line (%)', p_amount, l.amount - public.biz_i_bank_line_matched(l.id) using errcode = '23514'; end if;
  if p_amount > abs(v_net) - public.biz_i_bank_txn_matched(t.id) then raise exception 'the amount (%) is more than the part of the transaction not yet matched (%)', p_amount, abs(v_net) - public.biz_i_bank_txn_matched(t.id) using errcode = '23514'; end if;
  insert into public.biz_bank_matches (apartment_id, line_id, txn_id, amount, origin, note, idem_key, created_by) values (l.apartment_id, l.id, t.id, p_amount, p_origin, left(p_note, 300), p_key, auth.uid()) returning id into v_id;
  perform public.fnd_audit(l.apartment_id, 'bank_line_matched', 'bank_line', l.id::text, jsonb_build_object('txn', t.id, 'amount', p_amount, 'origin', p_origin));
  return v_id;
end $$;

create function public.biz_bank_match(p_line uuid, p_items jsonb, p_key text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.biz_bank_lines; x jsonb; i int := 0; v_ids jsonb := '[]'; v_id uuid; v_sum numeric := 0;
begin
  select * into l from public.biz_bank_lines where id = p_line;
  if l.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(l.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(trim(p_key)) < 6 or length(p_key) > 190 then raise exception 'an idempotency key of 6 to 190 characters is required' using errcode = '22023'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then raise exception 'one to 50 transactions can be matched at once' using errcode = '22023'; end if;
  for x in select value from jsonb_array_elements(p_items) loop
    i := i + 1;
    v_id := public.biz_i_bank_match_write(l.id, (x->>'txn')::uuid, (x->>'amount')::numeric, 'matched_existing', p_key || ':' || i, p_note);
    v_ids := v_ids || to_jsonb(v_id); v_sum := v_sum + (x->>'amount')::numeric;
  end loop;
  return jsonb_build_object('match_ids', v_ids, 'matched', v_sum, 'line_remaining', l.amount - public.biz_i_bank_line_matched(l.id));
end $$;

-- One confirmed statement line settles one or several flats (a combined deposit). Each split is recorded through the EXISTING resident payment function (oldest bill first, or the allocations given, advance for any excess)
-- with the confirmation "manager confirmed bank statement", dated by the line, and matched to the line. Nothing is recorded twice: a probable duplicate of an already recorded payment is refused unless acknowledged.
create function public.biz_bank_record_from_line(p_line uuid, p_splits jsonb, p_key text, p_method text default 'bank_transfer', p_acknowledge_duplicate boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.biz_bank_lines; x jsonb; i int := 0; v_sum numeric := 0; r jsonb; v_flat uuid; v_amt numeric; v_pid uuid; v_txn uuid; v_out jsonb := '[]'; v_ref text; v_alloc jsonb;
begin
  p_method := coalesce(p_method, 'bank_transfer'); p_acknowledge_duplicate := coalesce(p_acknowledge_duplicate, false);
  select * into l from public.biz_bank_lines where id = p_line for update;
  if l.id is null or l.state <> 'active' then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(l.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if l.direction <> 'credit' then raise exception 'a resident payment can be recorded only from a credit line' using errcode = '22023'; end if;
  if p_method not in ('bank_transfer', 'upi', 'cheque', 'other') then raise exception 'unsupported payment method' using errcode = '22023'; end if;
  if p_key is null or length(trim(p_key)) < 6 or length(p_key) > 150 then raise exception 'an idempotency key of 6 to 150 characters is required' using errcode = '22023'; end if;
  if p_splits is null or jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 or jsonb_array_length(p_splits) > 50 then raise exception 'one to 50 flats can be recorded at once' using errcode = '22023'; end if;
  -- replay: the same key was already used for this line
  if exists (select 1 from public.biz_bank_matches where apartment_id = l.apartment_id and idem_key = 'rec:' || p_key || ':1') then
    return jsonb_build_object('replayed', true, 'line_remaining', l.amount - public.biz_i_bank_line_matched(l.id));
  end if;
  for x in select value from jsonb_array_elements(p_splits) loop v_sum := v_sum + (x->>'amount')::numeric; end loop;
  if v_sum > l.amount - public.biz_i_bank_line_matched(l.id) then raise exception 'the amounts (%) are more than the unmatched part of the statement line (%)', v_sum, l.amount - public.biz_i_bank_line_matched(l.id) using errcode = '23514'; end if;
  v_ref := left(coalesce(l.reference, ''), 40);
  for x in select value from jsonb_array_elements(p_splits) loop
    i := i + 1; v_flat := (x->>'flat')::uuid; v_amt := (x->>'amount')::numeric; v_alloc := x->'allocations';
    if v_alloc is not null and jsonb_typeof(v_alloc) = 'null' then v_alloc := null; end if;
    if not exists (select 1 from public.living_flats where id = v_flat and apartment_id = l.apartment_id) then raise exception 'flat % is not in this apartment', v_flat using errcode = '22023'; end if;
    if not p_acknowledge_duplicate and exists (
        select 1 from public.biz_resident_payments rp where rp.apartment_id = l.apartment_id and rp.flat_id = v_flat and rp.status = 'posted' and rp.amount = v_amt and abs(rp.paid_date - l.txn_date) <= 3
           and public.biz_i_txn_net(rp.txn_id, public.biz_i_bank_ledger_account(l.money_account_id)) - public.biz_i_bank_txn_matched(rp.txn_id) >= v_amt) then
      raise exception 'a payment of the same amount for this flat is already recorded and not yet matched to a statement line; match that payment instead, or acknowledge that this is a different payment' using errcode = '23505';
    end if;
    r := public.biz_record_resident_payment_v2(l.apartment_id, 'bank:' || p_key || ':' || i, l.txn_date, v_flat, v_amt, 'BANK', p_method, 'manager_confirmed_bank_statement', nullif(v_ref, ''), v_alloc);
    v_pid := (r->>'payment_id')::uuid;
    select txn_id into v_txn from public.biz_resident_payments where id = v_pid;
    perform public.biz_i_bank_match_write(l.id, v_txn, v_amt, 'recorded_from_line', 'rec:' || p_key || ':' || i, null);
    v_out := v_out || jsonb_build_object('payment_id', v_pid, 'flat', v_flat, 'amount', v_amt);
  end loop;
  perform public.fnd_audit(l.apartment_id, 'bank_line_recorded', 'bank_line', l.id::text, jsonb_build_object('payments', jsonb_array_length(v_out), 'amount', v_sum));
  return jsonb_build_object('replayed', false, 'payments', v_out, 'line_remaining', l.amount - public.biz_i_bank_line_matched(l.id));
end $$;

-- Undo a match (a correction). The ledger is NOT touched: a payment recorded from a line stays recorded until it is reversed through the existing reversal. After a reconciliation was signed off for the date, only an administrator may undo.
create function public.biz_bank_unmatch(p_match uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare m public.biz_bank_matches; l public.biz_bank_lines; v_signed date;
begin
  select * into m from public.biz_bank_matches where id = p_match for update;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.undone_at is not null then raise exception 'this match was already undone' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into l from public.biz_bank_lines where id = m.line_id;
  select max(as_of) into v_signed from public.biz_bank_reconciliations where apartment_id = m.apartment_id and money_account_id = l.money_account_id;
  if v_signed is not null and l.txn_date <= v_signed and not public.fnd_is_admin(m.apartment_id) then raise exception 'this line belongs to a reconciliation already signed off; only an administrator can undo its match' using errcode = '55000'; end if;
  update public.biz_bank_matches set undone_at = now(), undone_by = auth.uid(), undo_reason = left(trim(p_reason), 300) where id = m.id;
  perform public.fnd_audit(m.apartment_id, 'bank_match_undone', 'bank_line', m.line_id::text, jsonb_build_object('match', m.id, 'amount', m.amount, 'after_signoff', v_signed is not null and l.txn_date <= v_signed));
end $$;

-- ═══ 6. The reconciliation statement and its sign-off ═══
create function public.biz_i_bank_reconcile(p_apartment uuid, p_account uuid, p_as_of date, p_closing numeric) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_acct uuid; v_book numeric; v_bank numeric; v_a numeric; v_b numeric; v_items_bank jsonb; v_items_book jsonb; v_unexp numeric; v_name text;
begin
  select ledger_account_id, name into v_acct, v_name from public.fnd_money_accounts where id = p_account and apartment_id = p_apartment and kind = 'bank';
  if v_acct is null then raise exception 'that is not a bank account of this apartment' using errcode = '22023'; end if;
  select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) into v_book from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id where e.apartment_id = p_apartment and e.account_id = v_acct and t.txn_date <= p_as_of;
  v_bank := coalesce(p_closing, (select l.balance_after from public.biz_bank_lines l where l.money_account_id = p_account and l.state = 'active' and l.txn_date <= p_as_of and l.balance_after is not null order by l.txn_date desc, l.line_no desc limit 1));
  -- statement lines on or before the date and the part of each not matched (matches counted only against ledger transactions on or before the date)
  with ln as (
    select l.id, l.txn_date, l.direction, l.reference, l.description, l.amount,
           l.amount - coalesce((select sum(m.amount) from public.biz_bank_matches m join public.fnd_ledger_transactions t on t.id = m.txn_id where m.line_id = l.id and m.undone_at is null and t.txn_date <= p_as_of), 0) as unmatched
      from public.biz_bank_lines l where l.money_account_id = p_account and l.state = 'active' and l.txn_date <= p_as_of)
  select coalesce(sum(case direction when 'credit' then unmatched else -unmatched end), 0),
         (select coalesce(jsonb_agg(jsonb_build_object('line_id', x.id, 'date', x.txn_date, 'direction', x.direction, 'reference', x.reference, 'description', x.description, 'amount', x.amount, 'unmatched', x.unmatched) order by x.txn_date, x.id), '[]') from (select * from ln where unmatched > 0 order by txn_date, id limit 200) x)
    into v_a, v_items_bank from ln where unmatched > 0;
  with tx as (
    select t.id, t.txn_date, t.kind, t.description, n.net,
           abs(n.net) - coalesce((select sum(m.amount) from public.biz_bank_matches m join public.biz_bank_lines l on l.id = m.line_id where m.txn_id = t.id and m.undone_at is null and l.txn_date <= p_as_of and l.state = 'active'), 0) as unmatched
      from public.fnd_ledger_transactions t cross join lateral (select public.biz_i_txn_net(t.id, v_acct) as net) n
     where t.apartment_id = p_apartment and t.txn_date <= p_as_of and n.net <> 0)
  select coalesce(sum(case when net > 0 then unmatched else -unmatched end), 0),
         (select coalesce(jsonb_agg(jsonb_build_object('txn_id', x.id, 'date', x.txn_date, 'kind', x.kind, 'description', x.description, 'direction', case when x.net > 0 then 'in' else 'out' end, 'amount', abs(x.net), 'unmatched', x.unmatched) order by x.txn_date, x.id), '[]') from (select * from tx where unmatched > 0 order by txn_date, id limit 200) x)
    into v_b, v_items_book from tx where unmatched > 0;
  v_unexp := case when v_bank is null then null else (v_bank - v_book) - (v_a - v_b) end;
  return jsonb_build_object('account', v_name, 'as_of', p_as_of, 'bank_closing', v_bank, 'book_balance', v_book, 'bank_items_not_in_books', v_a, 'book_items_not_on_statement', v_b, 'unexplained', v_unexp,
    'reconciled', coalesce(v_unexp = 0, false), 'bank_items', v_items_bank, 'book_items', v_items_book);
end $$;

create function public.biz_bank_reconciliation(p_apartment uuid, p_account uuid, p_as_of date, p_closing numeric default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_as_of is null then raise exception 'a date is required' using errcode = '22023'; end if;
  return public.biz_i_bank_reconcile(p_apartment, p_account, p_as_of, p_closing);
end $$;

-- Sign off a reconciliation. It needs no unexplained difference; an administrator may accept a difference with a written reason (it is recorded as such, never hidden).
create function public.biz_bank_signoff(p_apartment uuid, p_account uuid, p_as_of date, p_key text, p_closing numeric default null, p_note text default null, p_accept_variance boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_old public.biz_bank_reconciliations; v_id uuid; v_un numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(trim(p_key)) < 8 then raise exception 'an idempotency key of at least 8 characters is required' using errcode = '22023'; end if;
  select * into v_old from public.biz_bank_reconciliations where apartment_id = p_apartment and idem_key = p_key;
  if v_old.id is not null then
    if v_old.money_account_id = p_account and v_old.as_of = p_as_of then return jsonb_build_object('reconciliation_id', v_old.id, 'unexplained', v_old.unexplained, 'replayed', true); end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('bank:' || p_account::text, 0));
  r := public.biz_i_bank_reconcile(p_apartment, p_account, p_as_of, p_closing);
  if r->'bank_closing' = 'null'::jsonb then raise exception 'enter the closing balance shown on the bank statement' using errcode = '22023'; end if;
  v_un := (r->>'unexplained')::numeric;
  if v_un <> 0 then
    if not p_accept_variance then raise exception 'the bank and the books differ by % that the unmatched items do not explain; match the items or accept the difference with a reason', v_un using errcode = '55000'; end if;
    if not public.fnd_is_admin(p_apartment) then raise exception 'only an administrator can accept an unexplained difference' using errcode = '42501'; end if;
    if p_note is null or length(trim(p_note)) < 10 then raise exception 'a reason of at least 10 characters is required to accept a difference' using errcode = '22023'; end if;
  elsif p_accept_variance then raise exception 'there is no difference to accept' using errcode = '22023'; end if;
  insert into public.biz_bank_reconciliations (apartment_id, money_account_id, as_of, bank_closing, book_balance, bank_items_not_in_books, book_items_not_on_statement, unexplained, variance_accepted, note, idem_key, signed_by)
  values (p_apartment, p_account, p_as_of, (r->>'bank_closing')::numeric, (r->>'book_balance')::numeric, (r->>'bank_items_not_in_books')::numeric, (r->>'book_items_not_on_statement')::numeric, v_un, v_un <> 0, left(p_note, 500), p_key, auth.uid()) returning id into v_id;
  perform public.fnd_audit(p_apartment, 'bank_reconciliation_signed', 'money_account', p_account::text, jsonb_build_object('as_of', p_as_of, 'unexplained', v_un));
  return jsonb_build_object('reconciliation_id', v_id, 'unexplained', v_un, 'replayed', false);
end $$;

-- ═══ 7. Views (managers) ═══
create view public.biz_v_bank_statements with (security_barrier = true) as
  select s.id as statement_id, s.apartment_id, s.money_account_id, a.name as account_name, s.source_name, s.status, s.period_from, s.period_to, s.opening_balance, s.closing_balance, s.row_count, s.new_count, s.duplicate_count, s.error_count, s.created_at, s.confirmed_at
    from public.biz_bank_statements s join public.fnd_money_accounts a on a.id = s.money_account_id where public.fnd_is_manager(s.apartment_id);
create view public.biz_v_bank_stage_rows with (security_barrier = true) as
  select r.statement_id, s.apartment_id, r.row_no, r.raw, r.normalized, r.status, r.messages from public.biz_bank_stage_rows r join public.biz_bank_statements s on s.id = r.statement_id where public.fnd_is_manager(s.apartment_id);
create view public.biz_v_bank_lines with (security_barrier = true) as
  select l.id as line_id, l.apartment_id, l.money_account_id, l.statement_id, l.line_no, l.txn_date, l.direction, l.amount, l.reference, l.description, l.balance_after,
         coalesce(m.matched, 0) as matched, l.amount - coalesce(m.matched, 0) as unmatched,
         case when coalesce(m.matched, 0) = 0 then 'unmatched' when coalesce(m.matched, 0) < l.amount then 'partly_matched' else 'matched' end as match_status
    from public.biz_bank_lines l left join lateral (select sum(x.amount) as matched from public.biz_bank_matches x where x.line_id = l.id and x.undone_at is null) m on true
   where l.state = 'active' and public.fnd_is_manager(l.apartment_id);
create view public.biz_v_bank_matches with (security_barrier = true) as
  select m.id as match_id, m.apartment_id, m.line_id, l.txn_date as line_date, l.direction, l.reference as line_reference, m.txn_id, t.txn_date, t.kind as txn_kind, t.description as txn_description, f.flat_no, m.amount, m.origin, m.note, m.created_by, m.created_at,
         m.undone_at, m.undo_reason
    from public.biz_bank_matches m join public.biz_bank_lines l on l.id = m.line_id join public.fnd_ledger_transactions t on t.id = m.txn_id
    left join public.biz_resident_payments rp on rp.txn_id = t.id left join public.living_flats f on f.id = rp.flat_id where public.fnd_is_manager(m.apartment_id);
-- every ledger transaction that moved money through a bank account, and how much of it is seen on a statement. A payment that is recorded but has no matched line is NOT proven by a statement.
create view public.biz_v_bank_book_items with (security_barrier = true) as
  select t.apartment_id, a.id as money_account_id, t.id as txn_id, t.txn_date, t.kind, t.description, f.flat_no, rp.method, rp.reference as payment_reference, abs(n.net) as amount, case when n.net > 0 then 'in' else 'out' end as direction,
         mm.matched, abs(n.net) - mm.matched as not_seen_on_statement,
         case when mm.matched = 0 then 'not_seen' when mm.matched < abs(n.net) then 'partly_seen' else 'seen' end as statement_status
    from public.fnd_money_accounts a
    join public.fnd_ledger_transactions t on t.apartment_id = a.apartment_id
    cross join lateral (select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) as net from public.fnd_ledger_entries e where e.txn_id = t.id and e.account_id = a.ledger_account_id) n
    cross join lateral (select coalesce(sum(m.amount), 0) as matched from public.biz_bank_matches m where m.txn_id = t.id and m.undone_at is null) mm
    left join public.biz_resident_payments rp on rp.txn_id = t.id left join public.living_flats f on f.id = rp.flat_id
   where a.kind = 'bank' and n.net <> 0 and public.fnd_is_manager(a.apartment_id);
create view public.biz_v_bank_reconciliations with (security_barrier = true) as
  select r.id as reconciliation_id, r.apartment_id, r.money_account_id, a.name as account_name, r.as_of, r.bank_closing, r.book_balance, r.bank_items_not_in_books, r.book_items_not_on_statement, r.unexplained, r.variance_accepted, r.note, r.signed_by, r.signed_at
    from public.biz_bank_reconciliations r join public.fnd_money_accounts a on a.id = r.money_account_id where public.fnd_is_manager(r.apartment_id);

create view public.biz_v_money_accounts with (security_barrier = true) as
  select a.id as money_account_id, a.apartment_id, a.kind, a.name, a.masked_reference from public.fnd_money_accounts a where public.fnd_is_manager(a.apartment_id);

-- ═══ 8. Privileges and row security ═══
do $$
declare t text; v text; f record;
begin
  foreach t in array array['biz_bank_statements', 'biz_bank_stage_rows', 'biz_bank_lines', 'biz_bank_matches', 'biz_bank_reconciliations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
  foreach v in array array['biz_v_bank_statements', 'biz_v_bank_stage_rows', 'biz_v_bank_lines', 'biz_v_bank_matches', 'biz_v_bank_book_items', 'biz_v_bank_reconciliations', 'biz_v_money_accounts'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('biz_i_bank_line_guard', 'biz_i_bank_match_guard', 'biz_i_txn_net', 'biz_i_bank_line_matched', 'biz_i_bank_txn_matched', 'biz_i_bank_ledger_account', 'biz_i_bank_fingerprint', 'biz_i_bank_match_write', 'biz_i_bank_reconcile',
     'biz_bank_stage', 'biz_bank_import_confirm', 'biz_bank_import_discard', 'biz_bank_suggest', 'biz_bank_match', 'biz_bank_record_from_line', 'biz_bank_unmatch', 'biz_bank_reconciliation', 'biz_bank_signoff') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname !~ '^biz_i_' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
