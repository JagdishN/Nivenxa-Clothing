-- @@ users
select u.id, u.email, u.last_sign_in_at::text, (select count(*) from auth.sessions s where s.user_id=u.id) sessions from auth.users u where u.email like '%@nivenxa-staging.test' order by u.email
-- @@ apartments
select a.id, a.name, (select count(*) from public.living_flats f where f.apartment_id=a.id) flats from public.living_apartments a order by a.name
-- @@ legacy_memberships
select m.user_id, u.email, m.apartment_id, m.role, m.flat_id from public.living_memberships m left join auth.users u on u.id=m.user_id order by u.email
-- @@ fnd_memberships
select * from public.fnd_memberships order by 1 limit 60
-- @@ lifecycle
select * from public.biz_v_apartment_lifecycle
-- @@ buckets
select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id
-- @@ objects
select bucket_id, count(*) from storage.objects group by 1 order by 1
