-- Each journey exercises the signup trigger, catalogue, save retry, tracker and
-- consent policy. This runs against the disposable test shim, never Supabase.
select gen_random_uuid() as member_id \gset
insert into auth.users(id,email,raw_user_meta_data)
  values (:member_id::uuid, :member_id || '@example.test', '{"is_adult": true}');
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', :member_id, true);
select cycle_id as listing from public.v_public_cycle where status = 'published' limit 1 \gset
insert into public.save(member_id, cycle_id) values(auth.uid(), :listing) on conflict do nothing;
update public.save set application_stage='preparing' where member_id=auth.uid() and cycle_id=:listing;
insert into public.save(member_id, cycle_id) values(auth.uid(), :listing) on conflict do nothing;
select t.ok((select count(*)=1 and bool_and(application_stage='preparing') from public.save), 'private save survives retry');
select public.set_reminder_consent(true,'2026-12-v1');
commit;
