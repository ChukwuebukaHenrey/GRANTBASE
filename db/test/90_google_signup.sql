-- Pending Google identities must not become members until the holder confirms adulthood.
begin;
select t.as_owner();
insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data, email_confirmed_at, created_at) values
 ('00000000-0000-4011-8000-000000000001','google-adult@grantbase.test','{"provider":"google"}','{"is_adult":true}',now(),now() - interval '2 days'),
 ('00000000-0000-4011-8000-000000000002','google-cancel@grantbase.test','{"provider":"google"}','{}',now(),now()),
 ('00000000-0000-4011-8000-000000000003','google-expired@grantbase.test','{"provider":"google"}','{}',now(),now() - interval '2 days'),
 ('00000000-0000-4011-8000-000000000004','google-unconfirmed@grantbase.test','{"provider":"google"}','{}',null,now());
select t.ok(not exists (select 1 from public.member where id='00000000-0000-4011-8000-000000000001'),
  'G01 Google profile metadata cannot create an adult member');
select t.refused($$insert into auth.users (email,raw_app_meta_data,raw_user_meta_data)
 values ('forged-google@grantbase.test','{"provider":"email"}','{"provider":"google"}')$$,
 'GB001', 'G02 Email signup cannot spoof Google with editable metadata');
select t.refused($$insert into public.staff(user_id,role) values ('00000000-0000-4011-8000-000000000001','admin')$$,
 'violates foreign key', 'G03 Pending Google identity cannot become staff');
select t.refused($$insert into app.source_collector(user_id) values ('00000000-0000-4011-8000-000000000001')$$,
 'violates foreign key', 'G04 Pending Google identity cannot become a collector');
select t.as_user('anon',null);
select t.refused($$select public.finish_google_signup(true)$$,'permission denied','G05 Completion requires an Auth session');
select t.as_user('authenticated','00000000-0000-4011-8000-000000000004');
select t.refused($$select public.finish_google_signup(true)$$,'GB030','G06 Google identity must be confirmed');
select t.as_user('authenticated','00000000-0000-4011-8000-000000000001');
select t.refused($$select public.set_reminder_consent(true,'test')$$,'GB030','G07 Pending identity cannot record reminder consent');
select t.ok(public.finish_google_signup(true)='complete','G08 Confirming adulthood creates a member');
select t.ok(public.finish_google_signup(false)='complete','G09 Cancel cannot delete a completed account');
select t.ok((select is_adult from public.member where id=auth.uid()),'G10 The member sees their own adult confirmation');
select t.as_user('authenticated','00000000-0000-4011-8000-000000000002');
select t.ok(public.finish_google_signup(false)='cancelled','G11 Pending signup can be cancelled');
select t.as_owner();
select t.ok(not exists(select 1 from auth.users where id='00000000-0000-4011-8000-000000000002'),'G12 Cancel removes the pending identity');
select t.ok((public.retention_purge(now())->>'pending_google_removed')::int = 1,'G13 Retention removes abandoned Google signups');
select t.ok(exists(select 1 from auth.users where id='00000000-0000-4011-8000-000000000001')
 and not exists(select 1 from auth.users where id='00000000-0000-4011-8000-000000000003'),'G14 Retention keeps completed accounts');
rollback;
