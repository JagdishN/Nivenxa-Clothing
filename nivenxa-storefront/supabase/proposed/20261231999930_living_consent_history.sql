-- LIVING: WHAT EACH PERSON AGREED TO IS KEPT (package 7r, 20261231999930; document 51 §10.2, owner approval 20 December 2026). PROPOSED; NOT installed on staging or production.
-- Installs AFTER 7q (20261231999920) and BEFORE CR-02 Part A.
--
-- BEFORE: a member's record holds ONE date and ONE version. Agreeing to a later version replaces both, so the proof of the earlier agreement is lost; and the database stored whatever version it was sent.
-- AFTER:
--   living_legal_versions   the versions that exist; exactly one is current. Only the current version can be accepted.
--   living_legal_documents  each text of a version: document, language and SHA-256, the same checksum as the archive in docs/legal-archive/living.
--   living_consents         one line per person, membership and version: which texts, in which language, when. Lines are only added, never changed or removed, by anyone.
--   living_database_level   the number the application checks before it works with a database.
--   The two columns of living_memberships stay, with the same meaning: the application reads them to decide whether to ask. Only the consent function can set them for a signed-in person.
-- HISTORY: every consent recorded today is copied with its person, date and version. What was not recorded at the time (the language, the exact text shown) is left EMPTY and the line is marked
--   'carried_over'. Nothing is filled in afterwards.
-- NOT DONE HERE: no new document, no new version, no consent becomes invalid, nobody is asked again. The current version stays 2026-10-22-terms.
-- Chess keeps its own consent records (chess_profiles); nothing here reads or changes them.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regprocedure('public.fnd_local_today(uuid)') is null then raise exception 'package 7q (apartment-local dates) must be installed first'; end if;
  if to_regclass('public.living_consents') is not null then raise exception 'this package is already installed'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = to_regprocedure('public.living_record_consent(text)')) not in ('00268bbe10fd065e079a45a2d4e1ffb6', '2fab3016b0be4fd676d61b7d9225abb7') then raise exception 'living_record_consent is not a reviewed version'; end if;
end $$;

-- ═══ 1. versions and texts ═══
create table public.living_legal_versions (
  version text primary key,
  is_current boolean not null default false,
  text_known boolean not null default true,                   -- false: a version found in old records whose text is not in the archive
  note text,
  registered_at timestamptz not null default now(),
  check (text_known or not is_current)
);
create unique index living_legal_versions_one_current on public.living_legal_versions (is_current) where is_current;
create table public.living_legal_documents (
  id uuid primary key default gen_random_uuid(),
  version text not null references public.living_legal_versions (version),
  document text not null check (document in ('terms_of_use', 'privacy_policy')),
  language text not null check (language in ('en', 'te', 'hi')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  registered_at timestamptz not null default now(),
  unique (version, document, language)
);
insert into public.living_legal_versions (version, is_current, note) values ('2026-10-22-terms', true, 'docs/legal-archive/living/2026-10-22-terms; published in English only');
insert into public.living_legal_documents (version, document, language, sha256) values
  ('2026-10-22-terms', 'privacy_policy', 'en', 'f65918ad4bc1667efd954769103f6e886b7fc26488fd5dfbb8e9ea60257a8cc2'),
  ('2026-10-22-terms', 'terms_of_use', 'en', '86ea8ac24bdcddaa7b16875505825c3d2d01f644164a1a9f99d57fc386e8cd5d');

-- ═══ 2. the consents ═══
-- user_id, membership_id and apartment_id are kept as recorded, without a cascading link: leaving an apartment must not remove what a person agreed to
create table public.living_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  membership_id uuid not null,
  apartment_id uuid not null,
  version text references public.living_legal_versions (version),              -- empty only if an old record had a date without a version
  language text check (language in ('en', 'te', 'hi')),                       -- empty: not recorded
  terms_document_id uuid references public.living_legal_documents (id),
  privacy_document_id uuid references public.living_legal_documents (id),
  accepted_at timestamptz not null,
  recorded_how text not null check (recorded_how in ('in_app', 'carried_over')),
  recorded_at timestamptz not null default now(),
  check (recorded_how = 'carried_over' or version is not null),
  check ((language is null) = (terms_document_id is null) and (language is null) = (privacy_document_id is null))
);
create unique index living_consents_once on public.living_consents (user_id, membership_id, coalesce(version, ''));
create index living_consents_by_user on public.living_consents (user_id, accepted_at desc);

insert into public.living_legal_versions (version, is_current, text_known, note)
  select distinct m.consent_policy_version, false, false, 'found in consent records when the history was created; its text is not in the archive' from public.living_memberships m
   where m.consent_at is not null and m.consent_policy_version is not null and not exists (select 1 from public.living_legal_versions v where v.version = m.consent_policy_version);
insert into public.living_consents (user_id, membership_id, apartment_id, version, language, terms_document_id, privacy_document_id, accepted_at, recorded_how)
  select m.user_id, m.id, m.apartment_id, m.consent_policy_version, null, null, null, m.consent_at, 'carried_over' from public.living_memberships m
   where m.consent_at is not null and not exists (select 1 from public.living_consents c where c.user_id = m.user_id and c.membership_id = m.id and c.version is not distinct from m.consent_policy_version);

-- lines are only added. The registry too: a version or a text is never edited; only "is current" moves, in the reviewed package that publishes the next version
create function public.living_i_consent_immutable() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'living_legal_versions' and tg_op = 'UPDATE' and (to_jsonb(new) - 'is_current') = (to_jsonb(old) - 'is_current') then return new; end if;
  raise exception 'a recorded consent or a published legal text cannot be changed or removed' using errcode = '55000';
end $$;
create trigger living_consents_immutable before update or delete on public.living_consents for each row execute function public.living_i_consent_immutable();
create trigger living_legal_versions_immutable before update or delete on public.living_legal_versions for each row execute function public.living_i_consent_immutable();
create trigger living_legal_documents_immutable before update or delete on public.living_legal_documents for each row execute function public.living_i_consent_immutable();
create trigger living_consents_no_truncate before truncate on public.living_consents for each statement execute function public.living_i_consent_immutable();
create trigger living_legal_versions_no_truncate before truncate on public.living_legal_versions for each statement execute function public.living_i_consent_immutable();
create trigger living_legal_documents_no_truncate before truncate on public.living_legal_documents for each statement execute function public.living_i_consent_immutable();

-- ═══ 3. who may see and do what ═══
alter table public.living_legal_versions enable row level security;
alter table public.living_legal_documents enable row level security;
alter table public.living_consents enable row level security;
revoke all on public.living_legal_versions, public.living_legal_documents, public.living_consents from public, anon, authenticated, service_role;
grant select on public.living_legal_versions, public.living_legal_documents, public.living_consents to authenticated;
create policy living_legal_versions_read on public.living_legal_versions for select to authenticated using (true);
create policy living_legal_documents_read on public.living_legal_documents for select to authenticated using (true);
create policy living_consents_read_own on public.living_consents for select to authenticated using (user_id = (select auth.uid()));

-- an administrator may edit memberships of the apartment, but not what another person (or they themselves) agreed to: only the consent function sets these two columns
create function public.living_i_consent_columns() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated', 'service_role') and (case when tg_op = 'INSERT' then new.consent_at is not null or new.consent_policy_version is not null
       else new.consent_at is distinct from old.consent_at or new.consent_policy_version is distinct from old.consent_policy_version end) then
    raise exception 'consent is recorded only by the person, on the consent page' using errcode = '42501'; end if;
  return new;
end $$;
create trigger living_memberships_consent before insert or update on public.living_memberships for each row execute function public.living_i_consent_columns();

-- ═══ 4. agreeing ═══
create function public.living_accept_terms(p_version text, p_language text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); m public.living_memberships; v_cur text; v_t uuid; v_p uuid; c public.living_consents;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_version is null or p_version !~ '^[0-9A-Za-z._:-]{1,64}$' then raise exception 'invalid policy version' using errcode = '22023'; end if;
  select version into v_cur from public.living_legal_versions where is_current;
  if v_cur is null or p_version <> v_cur then raise exception 'that is not the current version of the terms' using errcode = '22023'; end if;
  if p_language is not null then
    select id into v_t from public.living_legal_documents where version = p_version and language = p_language and document = 'terms_of_use';
    select id into v_p from public.living_legal_documents where version = p_version and language = p_language and document = 'privacy_policy';
    if v_t is null or v_p is null then raise exception 'the terms are not published in that language' using errcode = '22023'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('living-consent:' || v_uid::text, 0));   -- a double click or a retry waits here and then finds the first answer
  select * into m from public.living_memberships where user_id = v_uid for update;
  if m.id is null then raise exception 'no membership' using errcode = '42501'; end if;
  select * into c from public.living_consents x where x.user_id = v_uid and x.membership_id = m.id and x.version = p_version;
  if c.id is not null then   -- already agreed: nothing is written again, and the first time stays
    if m.consent_at is distinct from c.accepted_at or m.consent_policy_version is distinct from p_version then update public.living_memberships set consent_at = c.accepted_at, consent_policy_version = p_version where id = m.id; end if;
    return jsonb_build_object('accepted_at', c.accepted_at, 'version', p_version, 'recorded', false);
  end if;
  insert into public.living_consents (user_id, membership_id, apartment_id, version, language, terms_document_id, privacy_document_id, accepted_at, recorded_how)
  values (v_uid, m.id, m.apartment_id, p_version, p_language, v_t, v_p, now(), 'in_app') returning * into c;
  update public.living_memberships set consent_at = c.accepted_at, consent_policy_version = p_version where id = m.id;   -- what the application reads to decide whether to ask
  return jsonb_build_object('accepted_at', c.accepted_at, 'version', p_version, 'recorded', true);
end $$;
-- the earlier call (an application version that does not say which language it showed): the same rules; the language stays empty
create or replace function public.living_record_consent(p_policy_version text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.living_accept_terms(p_policy_version, null);
end $$;
-- the person's agreement to the CURRENT version, if there is one: one row or none
create function public.living_my_current_consent() returns table (version text, language text, accepted_at timestamptz) language sql stable security definer set search_path = '' as $$
  select c.version, c.language, c.accepted_at from public.living_consents c join public.living_legal_versions v on v.version = c.version and v.is_current
    join public.living_memberships m on m.id = c.membership_id and m.user_id = c.user_id where c.user_id = auth.uid() order by c.accepted_at limit 1
$$;
-- ═══ 5. the level of this database ═══
-- The application asks for it before it does anything for a signed-in person, so that it never runs on a database without the corrections it relies on (the functions of an older database have the
-- same names). A later package that the application depends on replaces this function with the next number.
create function public.living_database_level() returns integer language sql stable set search_path = '' as $$ select 1 $$;
comment on function public.living_database_level() is '1: every package up to 7r is installed';

revoke all on function public.living_database_level(), public.living_i_consent_immutable(), public.living_i_consent_columns(), public.living_accept_terms(text, text), public.living_record_consent(text), public.living_my_current_consent() from public, anon, authenticated, service_role;
grant execute on function public.living_accept_terms(text, text), public.living_record_consent(text), public.living_my_current_consent(), public.living_database_level() to authenticated;

do $$
begin
  if (select count(*) from public.living_memberships where consent_at is not null) <> (select count(*) from public.living_consents where recorded_how = 'carried_over') then raise exception 'not every recorded consent was copied'; end if;
end $$;
commit;
