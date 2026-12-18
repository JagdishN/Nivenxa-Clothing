-- R46 BEFORE/AFTER READ COST PROBE. READ-ONLY (run in a READ ONLY transaction, then roll back). For four actors (an administrator, a treasurer,
-- a member without a management role, an outsider) it times `select count(*)` on every fnd_/biz_/living_ table and view the actor may select,
-- with row-level security active (role authenticated, JWT subject set). Each relation is timed 3 times; the fastest run counts.
-- Output: per actor the relation count, the summed time (ms), the rows counted, and the five slowest relations.
do $perf$
declare
  actors jsonb := jsonb_build_array(
    jsonb_build_object('label', 'administrator', 'id', (select m.user_id from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id where r.role = 'admin' and m.status = 'active' order by m.user_id limit 1)),
    jsonb_build_object('label', 'treasurer', 'id', (select m.user_id from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id where r.role = 'treasurer' and m.status = 'active' order by m.user_id limit 1)),
    jsonb_build_object('label', 'member, no management role', 'id', (select m.user_id from public.fnd_memberships m where m.status = 'active' and not exists (select 1 from public.fnd_management_roles r where r.membership_id = m.id) order by m.user_id limit 1)),
    jsonb_build_object('label', 'outsider', 'id', '00000000-0000-4000-8000-0000000000aa'));
  rels text[] := array(select format('%I.%I', n.nspname, c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                       where n.nspname = 'public' and c.relkind in ('r', 'v') and (c.relname like 'fnd\_%' or c.relname like 'biz\_%' or c.relname like 'living\_%')
                         and has_table_privilege('authenticated', c.oid, 'SELECT') order by 1);
  a jsonb; r text; i int; t0 timestamptz; best numeric; n bigint; total numeric; cnt bigint; ok int; errs int; per jsonb; res jsonb := '[]';
begin
  for a in select * from jsonb_array_elements(actors) loop
    total := 0; cnt := 0; ok := 0; errs := 0; per := '[]';
    perform set_config('request.jwt.claims', json_build_object('sub', a->>'id', 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', coalesce(a->>'id', ''), true);
    execute 'set local role authenticated';
    foreach r in array rels loop
      best := null;
      begin
        for i in 1..3 loop
          t0 := clock_timestamp();
          execute 'select count(*) from ' || r into n;
          best := least(coalesce(best, 1e9), extract(epoch from clock_timestamp() - t0) * 1000);
        end loop;
        total := total + best; cnt := cnt + n; ok := ok + 1; per := per || jsonb_build_object('r', r, 'ms', round(best, 3), 'n', n);
      exception when others then errs := errs + 1;
      end;
    end loop;
    execute 'reset role';
    res := res || jsonb_build_object('actor', a->>'label', 'relations', ok, 'errors', errs, 'total_ms', round(total, 1), 'rows', cnt,
             'slowest', (select jsonb_agg(x order by (x->>'ms')::numeric desc) from (select x from jsonb_array_elements(per) x order by (x->>'ms')::numeric desc limit 5) y));
  end loop;
  perform set_config('nivenxa.perf', res::text, true);
end
$perf$;
select row_number() over () as seq, 'INFO' as status, x->>'actor' as actor, (x->>'relations')::int as relations, (x->>'errors')::int as errors, (x->>'total_ms')::numeric as total_ms, (x->>'rows')::bigint as rows_counted, x->'slowest' as slowest
from jsonb_array_elements(current_setting('nivenxa.perf')::jsonb) x;
