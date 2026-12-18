-- @@ triggers
select t.tgname, t.tgenabled, p.proname, p.proconfig, p.prosecdef, (p.prosrc ~ '[^.]living_memberships') unqualified_ref, left(regexp_replace(p.prosrc, '\s+', ' ', 'g'), 600) src from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgrelid = 'public.living_memberships'::regclass and not t.tgisinternal
