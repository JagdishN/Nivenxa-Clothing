-- LIVING CONSENT HISTORY (package 7r, 20261231999930): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- Use it only if people cannot get past the consent page because of 7r. Agreeing then works as before the package (date and version on the membership), with one difference: the consent that is about to be
-- replaced is first copied to the history, so nothing is lost. The history, its protection and its rights stay. The cumulative verification reports the switch as FAIL until it is turned back with
-- consent-history-forward-recovery-reenable.sql. Idempotent; one transaction.
begin;
do $$ begin if to_regclass('public.living_consents') is null then raise exception 'the package is not installed'; end if; end $$;
create or replace function public.living_accept_terms(p_version text, p_language text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); m public.living_memberships;
begin   -- EMERGENCY SWITCH (consent-history-forward-recovery.sql)
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_version is null or p_version !~ '^[0-9A-Za-z._:-]{1,64}$' then raise exception 'invalid policy version' using errcode = '22023'; end if;
  select * into m from public.living_memberships where user_id = v_uid for update;
  if m.id is null then raise exception 'no membership' using errcode = '42501'; end if;
  if m.consent_at is not null and m.consent_policy_version = p_version then return jsonb_build_object('accepted_at', m.consent_at, 'version', p_version, 'recorded', false); end if;
  if m.consent_at is not null and not exists (select 1 from public.living_consents c where c.user_id = v_uid and c.membership_id = m.id and c.version is not distinct from m.consent_policy_version) then
    insert into public.living_legal_versions (version, text_known, note) select m.consent_policy_version, false, 'recorded while the emergency switch was on' where m.consent_policy_version is not null on conflict do nothing;
    insert into public.living_consents (user_id, membership_id, apartment_id, version, accepted_at, recorded_how) values (v_uid, m.id, m.apartment_id, m.consent_policy_version, m.consent_at, 'carried_over'); end if;
  update public.living_memberships set consent_at = now(), consent_policy_version = p_version where id = m.id;
  return jsonb_build_object('accepted_at', now(), 'version', p_version, 'recorded', true);
end $$;
commit;
