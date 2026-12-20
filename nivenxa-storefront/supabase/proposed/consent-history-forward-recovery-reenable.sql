-- LIVING CONSENT HISTORY (package 7r, 20261231999930): TURNS THE EMERGENCY SWITCH BACK (see consent-history-forward-recovery.sql): the rules of the package again. Consents given meanwhile are copied to the history, marked as copied: their language was
-- not recorded and is not filled in. Idempotent; one transaction.
begin;
do $$ begin if to_regclass('public.living_consents') is null then raise exception 'the package is not installed'; end if; end $$;
create or replace function public.living_accept_terms(p_version text, p_language text) returns jsonb language plpgsql security definer set search_path = '' as $$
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
insert into public.living_legal_versions (version, is_current, text_known, note)
  select distinct m.consent_policy_version, false, false, 'found in consent records when the history was created; its text is not in the archive' from public.living_memberships m
   where m.consent_at is not null and m.consent_policy_version is not null and not exists (select 1 from public.living_legal_versions v where v.version = m.consent_policy_version);
insert into public.living_consents (user_id, membership_id, apartment_id, version, language, terms_document_id, privacy_document_id, accepted_at, recorded_how)
  select m.user_id, m.id, m.apartment_id, m.consent_policy_version, null, null, null, m.consent_at, 'carried_over' from public.living_memberships m
   where m.consent_at is not null and not exists (select 1 from public.living_consents c where c.user_id = m.user_id and c.membership_id = m.id and c.version is not distinct from m.consent_policy_version);
commit;
