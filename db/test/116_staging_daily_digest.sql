-- Disposable DB only. Use the existing synthetic publication fixtures and
-- local pg_cron stub. No HTTP calls or actual delivery.
begin;
select t.as_owner();
\ir ../staging-dispatch.sql
\ir ../staging-reminder-delivery.sql
\ir ../staging-digest-delivery.sql
\ir ../staging-daily-digest.sql
\ir ../staging-digest-delivery.sql
select t.ok(not app.staging_digest_enabled() and app.build_staging_daily_digest()=0,
  'DD01 installing the planner does not enable delivery');
update app.staging_mail_controls set digest_enabled=true where singleton;
\ir ../staging-daily-digest.sql
\ir ../staging-digest-delivery.sql
select t.ok(app.staging_digest_enabled() and not app.staging_reminders_enabled()
  and (select count(*)=1 from cron.jobs where name='staging-daily-digest' and schedule='0 6 * * *')
  and (select count(*)=1 from cron.jobs where name='weekly-digest' and schedule='0 6 * * 4')
  and not exists(select from public.outbox where template='daily_digest'),
  'DD02 one 07:00 Lagos job, unchanged weekly job, switches and queue');
select t.ok(not exists(select from unnest(array['anon','authenticated','service_role']) r
    join pg_proc f on f.pronamespace='app'::regnamespace and f.proname in ('staging_digest_frequency',
     'staging_digest_live','staging_digest_pool','staging_digest_edition','staging_digest_items','build_staging_daily_digest','staging_digest_recipient','staging_digest_current')
    where has_function_privilege(r,f.oid,'execute'))
  and not has_function_privilege('anon','public.outbox_handoff(bigint)','execute')
  and not has_function_privilege('authenticated','public.build_weekly_digest(timestamptz,int)','execute')
  and has_function_privilege('service_role','public.outbox_handoff(bigint)','execute'),
  'DD03 private planning and unchanged service-only delivery boundary');

-- Isolate the synthetic subscriber, capacity and catalogue fixtures.
delete from public.outbox where channel='email';
update public.subscriber set status='suppressed';
select app.set_status(id,'quarantined') from public.cycle where status='published';
set local timezone='America/New_York';
select date_trunc('day',now(),'Africa/Lagos')+interval '7 hours' as cutoff,
       to_char(now() at time zone 'Africa/Lagos','YYYY-MM-DD') as day_key \gset dd_
select public.subscribe_request('daily116-'||n||'@example.invalid','{digest_email}',
  case when n=2 then 'v1' else 'digest-daily-v1' end,'dd116-'||n,'initial-'||n,'stop-'||n)
  from generate_series(1,4) n;
savepoint stale_confirmation;
update public.subscriber set created_at=now()-interval '8 days',confirm_requested_at=now()-interval '8 days'
  where email='daily116-4@example.invalid';
update public.outbox set created_at=now()-interval '8 days' where recipient='daily116-4@example.invalid';
select t.ok(not exists(select from public.claim_staging_digest(10,10,10) where recipient='daily116-4@example.invalid'),
  'DD03a a week-old confirmation cannot trigger a new message');
rollback to stale_confirmation;
set local role service_role;
create temp table dd_confirm as select * from public.claim_staging_digest(10,10,10);
reset role;
select t.ok((select count(*)=4 and bool_and(payload->>'frequency'=case when recipient='daily116-2@example.invalid'
   then 'weekly' else 'daily' end) from dd_confirm)
   and not exists(select from public.outbox o join dd_confirm c using(id) where o.payload ? 'token'),
  'DD04 frequency comes from the pending request, tokens are never stored in the outbox');
savepoint before_confirm;
insert into public.suppression(email,reason) values ('daily116-1@example.invalid','manual');
select t.ok(not public.outbox_handoff((select id from dd_confirm where recipient='daily116-1@example.invalid')),
  'DD05 late suppression stops confirmation too');
rollback to before_confirm;
select t.ok(bool_and(public.outbox_handoff(id)),'DD06 valid confirmation handoff') from dd_confirm;
select public.outbox_complete(id,true) from dd_confirm;
select public.subscribe_confirm(payload->>'token') from dd_confirm where recipient<>'daily116-4@example.invalid';
insert into public.suppression(email,reason) values ('daily116-3@example.invalid','manual');
select t.ok(public.subscribe_request('daily116-2@example.invalid','{digest_email}','digest-daily-v1',
  'dd-change','attempt','attempt')->>'status'='already_active'
  and (select app.staging_digest_frequency(id)='weekly' from public.subscriber where email='daily116-2@example.invalid'),
  'DD07 posting an active weekly address cannot change its frequency');
savepoint legacy;
insert into public.consent(subject_type,subject_id,purpose,granted,text_version,source)
  select 'subscriber',id,'digest_email',true,'v0','subscribe_form' from public.subscriber where email='daily116-2@example.invalid';
select t.ok((select app.staging_digest_frequency(id)='weekly' from public.subscriber where email='daily116-2@example.invalid'),
   'DD07a a confirmed grant from before 0008 is still weekly');
insert into public.consent(subject_type,subject_id,purpose,granted,text_version,source)
  select 'subscriber',id,'digest_email',true,'digest-daily-v1','subscribe_form' from public.subscriber where email='daily116-2@example.invalid';
select t.ok((select app.staging_digest_frequency(id) is null from public.subscriber where email='daily116-2@example.invalid'),
  'DD07b a form grant alone can never authorize daily mail');
rollback to legacy;
select t.ok(app.build_staging_daily_digest()=0,'DD08 no filler when there is no new content');

select t.mk8(n,now()+interval '3 days') from generate_series(1160,1166) n;
update public.cycle set deadline_at=now()+interval '1 hour' where id=t.c8(1161);
update public.cycle set fee_required=true,fee_note='Application fee of NGN 500' where id in (t.c8(1162),t.c8(1163));
insert into public.cycle_evidence(cycle_id,field,url,quote)
 values(t.c8(1162),'fee','https://lifecycle.example.org/fees','Application fee of NGN 500');
update public.cycle set benefit='Pay a registration fee' where id=t.c8(1164);
select t.publish8(n,'a1') from generate_series(1160,1166) n;
update public.publication_version set approved_at=:'dd_cutoff'::timestamptz - interval '12 hours'
 where cycle_id between t.c8(1160) and t.c8(1166);
update public.publication_version set approved_at=:'dd_cutoff'::timestamptz - interval '24 hours' where cycle_id=t.c8(1165);
select t.publish8(1165,'a1');
select t.ok(app.build_staging_daily_digest()=0,'DD08a unverified releases never enter an issue');
update public.publication_version set build_status='live',verified_live_at=least(approved_at,:'dd_cutoff'::timestamptz)
 where cycle_id between t.c8(1160) and t.c8(1166);
insert into public.edge_blocklist(cycle_id,reason) values(t.c8(1166),'reports:test');
select t.ok(not app.staging_digest_live('{"status":"published","deadline_on":"2027-02-01"}','2027-02-01 23:00Z')
  and app.staging_digest_live('{"status":"published","deadline_on":"2027-02-01"}','2027-02-01 22:59:59Z')
  and not app.staging_digest_live('{"status":"published","deadline_at":"2027-02-01 20:00Z","rolling":true}','2027-02-01 20:00Z')
  and not app.staging_digest_live('{"status":"published","open_when_checked":true,"last_checked_at":"2027-02-01 20:00Z"}','2027-02-08 20:00Z'),
  'DD09 Lagos dates, final rolling deadlines and seven-day registration expiry');
select command from cron.jobs where name='staging-daily-digest' \gexec
select t.ok((select count(*)=1 and bool_and(recipient='daily116-1@example.invalid' and payload->>'day'=:'dd_day_key'
  and payload->'new'=jsonb_build_array(t.c8(1160),t.c8(1162)) and payload->'closing'=jsonb_build_array(t.c8(1161)))
  from public.outbox where template='daily_digest'),
  'DD10 only confirmed daily consent, first approvals, verified fees and no repeat, unmarked fee or blocked item');
select t.ok(app.build_staging_daily_digest()=0 and app.staging_digest_items(:'dd_cutoff'::timestamptz+interval '24 hours',true) is null,
  'DD11 one issue per subscriber and day, no repeat tomorrow');
select t.ok(public.build_weekly_digest(now(),1)=1,
  'DD12 only the weekly subscriber receives the weekly issue');
select t.ok((select count(*)=1 and bool_and(recipient='daily116-2@example.invalid') from public.outbox
  where template='weekly_digest' and status='pending'),'DD13 weekly subscribers stay weekly');
select id from public.outbox where template='daily_digest' \gset dd_
select t.ok(not exists(select from public.claim_staging_digest(5,10,5)), 'DD14 daily delivery respects emergency reserve');

savepoint stale;
update public.outbox set created_at=now()-interval '24 hours' where id=:dd_id;
select t.ok(not exists(select from public.claim_staging_digest(30,10,5) where id=:dd_id),
  'DD15 no stale issue claimed');
select app.build_staging_daily_digest();
select t.ok((select status='skipped' from public.outbox where id=:dd_id),'DD16 expired issue retired');
rollback to stale;

set local role service_role;
create temp table dd_issue as select * from public.claim_staging_digest(30,10,5);
reset role;
select t.ok((select count(*)=2 and count(distinct template)=2 from dd_issue)
  and public.staging_digest_link_matches(:dd_id,app.sha256_hex('stop-1'))
  and not public.staging_digest_link_matches(:dd_id,app.sha256_hex('stop-2'))
  and not exists(select from public.claim_staging_digest(30,10,5)),
  'DD17 both frequencies require a matching unsubscribe link, no double claims');
savepoint before_delivery;
insert into public.consent(subject_type,subject_id,purpose,granted,text_version,source)
 select 'subscriber',id,'digest_email',false,'withdrawn','test' from public.subscriber where email='daily116-1@example.invalid';
select t.ok(not public.staging_digest_link_matches(:dd_id,app.sha256_hex('stop-1')) and not public.outbox_handoff(:dd_id),
  'DD18 latest consent wins even after claim');
rollback to before_delivery;
select public.unsubscribe('stop-1');
select t.ok(not public.outbox_handoff(:dd_id) and (select recipient is null from public.outbox where id=:dd_id),
  'DD19 unsubscribe scrubs the claimed issue');
rollback to before_delivery;
update public.outbox set payload=payload||'{"day":"2000-01-01"}' where id=:dd_id;
select t.ok(not public.outbox_handoff(:dd_id),'DD20 stale day rejected at final handoff');
rollback to before_delivery;
select app.set_status(t.c8(1160),'quarantined');
select t.ok(not public.outbox_handoff(:dd_id),'DD21 a late hold invalidates the rendered issue');
rollback to before_delivery;
select t.publish8(1162,'a1');
select t.ok(not public.outbox_handoff(:dd_id),'DD22 a changed approval requires a new review before delivery');
rollback to before_delivery;
update app.staging_mail_controls set digest_enabled=false where singleton;
select t.ok(not public.outbox_handoff(:dd_id),'DD23 an owner pause after claim stops delivery');
rollback to before_delivery;
select t.ok(bool_and(public.outbox_handoff(id)),'DD24 current daily and weekly issues pass handoff') from dd_issue;
select t.ok(not public.outbox_handoff(:dd_id) and public.outbox_complete(:dd_id,false,'timeout')='dead',
  'DD25 one handoff and no automatic retry on uncertain delivery');
rollback;
