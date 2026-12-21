-- Disposable database with the suites' pg_cron and pg_net stubs only.
\ir ../staging-dispatch.sql
\ir ../staging-reminder-delivery.sql
\ir ../staging-digest-delivery.sql
\ir ../staging-daily-digest.sql
\ir ../staging-email-context.sql
\ir ../staging-daily-preview.sql
begin;
select t.ok(not has_function_privilege('anon','public.take_staging_daily_preview(text,uuid,text)','execute')
  and not has_function_privilege('authenticated','public.take_staging_daily_preview(text,uuid,text)','execute')
  and has_function_privilege('service_role','public.take_staging_daily_preview(text,uuid,text)','execute'),
  'DP01 preview reservation is service-only');
\set actor '00000000-0000-0000-0000-0000000000a1'
update auth.users set email='preview121@example.invalid', email_confirmed_at=now() where id=:'actor';
select app.daily_preview_sender(:'actor') as sender, repeat('c',64) as hash \gset
select 'daily-preview:'||encode(sha256(convert_to(:'hash'||':'||:'actor'||':'||:'sender','UTF8')),'hex') as ticket \gset
insert into app.dispatch_ticket(digest,expires_at) values (:'ticket',now()+interval '1 minute');
select t.ok(public.take_staging_daily_preview(:'hash',:'actor','other@example.invalid') is null,
  'DP02 a different sender cannot use the ticket');
select count(*) as queued from public.outbox \gset
select count(*) as subs from public.subscriber \gset
select count(*) as consents from public.consent \gset
select t.ok(public.take_staging_daily_preview(:'hash',:'actor',:'sender') is not null and
  (select count(*) from public.subscriber where email=:'sender')=0, 'DP03 owner can request a preview without a subscription');
select t.ok(public.take_staging_daily_preview(:'hash',:'actor',:'sender') is null, 'DP04 replay refused');
insert into app.dispatch_ticket(digest,expires_at) values (:'ticket',now()+interval '1 minute');
insert into public.suppression(email,reason) values (:'sender','manual');
select t.ok(public.take_staging_daily_preview(:'hash',:'actor',:'sender') is null, 'DP05 suppression added after issuance is respected');
select t.ok(not exists(select from app.dispatch_ticket where digest=:'ticket'), 'DP06 suppressed ticket retired');
select t.ok((select count(*) from public.outbox)=:queued and (select count(*) from public.subscriber)=:subs
  and (select count(*) from public.consent)=:consents,'DP07 queue, subscriber and consent counts unchanged');
rollback;
