-- Isolated test credentials and an existing disposable administrator.
begin;
select t.as_owner();
create schema extensions;
create extension pgcrypto with schema extensions;
create or replace view vault.decrypted_secrets as
 select 'grantbase_staging_watchdog_token'::text as name, repeat('x',64) as decrypted_secret;
\ir ../staging-watchdog-alerts.sql
\ir ../staging-watchdog-alerts.sql
select t.ok(not has_function_privilege('anon','public.reserve_staging_alert(bigint,text,text,text)','execute') and
  not has_function_privilege('authenticated','public.complete_staging_alert(text)','execute')
  and not has_table_privilege('service_role','app.staging_alert_receipt','select'),'WA01 private relay');
update auth.users set email_confirmed_at=now() where id in (select user_id from public.staff where role='admin');
select u.email as owner from auth.users u join public.staff s on u.id=s.user_id
  where role='admin' and email_confirmed_at is not null limit 1 \gset
select floor(extract(epoch from now()))::bigint as stamp,
  '{"source":"grantbase-staging-watchdog","id":"grantbase-staging-watchdog-test-fixture1","event":"test"}' as body \gset
select encode(extensions.hmac(:'stamp'||'.'||:'body',repeat('x',64),'sha256'),'hex') as sig \gset
set local role service_role;
select t.ok(public.reserve_staging_alert(:stamp,:'sig',:'body'||' ',:'owner')='deny'
  and public.reserve_staging_alert(:stamp,:'sig',:'body','other@example.invalid')='deny'
  and public.reserve_staging_alert(:stamp-600,:'sig',:'body',:'owner')='deny','WA02 bad body, wrong inbox and stale signature fail closed');
select t.ok(public.reserve_staging_alert(:stamp,:'sig',:'body',:'owner')='send','WA03 verified request');
select t.ok(public.reserve_staging_alert(:stamp,:'sig',:'body',:'owner')='busy','WA04 in-flight replay');
select t.ok(public.complete_staging_alert('grantbase-staging-watchdog-test-fixture1'),'WA05 receipt recorded');
select t.ok(public.reserve_staging_alert(:stamp,:'sig',:'body',:'owner')='accepted','WA06 accepted replay cannot send twice');
rollback;
