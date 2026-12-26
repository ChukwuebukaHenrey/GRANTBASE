-- Five synthetic cohorts share a single publication and a rolling daily quota.
-- The local harness has installed the dispatch and cron stubs already.
begin;
select t.as_owner();
\ir ../staging-daily-digest.sql
\ir ../staging-digest-delivery.sql
truncate public.outbox, app.direct_email_charge;
update app.staging_mail_controls set digest_enabled=true where singleton;
update public.subscriber set status='suppressed';
select app.set_status(id,'quarantined') from public.cycle where status='published';
insert into public.subscriber(email,status,confirmed_at,created_at,unsubscribe_token_hash)
 select 'rotate-'||i||'@example.invalid','active',now()-interval '10 days',now()-interval '11 days',
        app.sha256_hex('rotate-'||i) from generate_series(1,1000) i;
insert into public.consent(subject_type,subject_id,purpose,granted,text_version,source)
 select 'subscriber',id,'digest_email',true,'digest-daily-v1','double_opt_in'
 from public.subscriber where email like 'rotate-%@example.invalid';

select t.mk8(1260,now()+interval '14 days');
select t.publish8(1260,'a1');
select t.ok(app.build_staging_daily_digest()=0,'DR01 a pending deployment is ineligible');
select public.mark_version_live(id,snapshot_hash) from public.publication_version where cycle_id=t.c8(1260);
-- Simulate a delayed deployment outside the original approval window.
update public.publication_version
 set verified_live_at=date_trunc('day',now(),'Africa/Lagos')-interval '1 hour',approved_at=now()-interval '9 days'
 where cycle_id=t.c8(1260);
select t.ok(app.build_staging_daily_digest()=200,'DR02 a verified release enters a bounded first cohort');
select t.ok(app.build_staging_daily_digest()=0 and
 (select count(*)=200 and count(distinct recipient)=200 from public.outbox where template='daily_digest'),
 'DR03 schedule replays cannot fill a second cohort');
savepoint failure;
select id from public.claim_budgeted_email('digest',275,200,300,1,0) \gset first_
update public.publication_version set build_status='failed' where cycle_id=t.c8(1260);
select t.ok(not public.outbox_handoff(:first_id) and (select count(*)=1 from public.outbox where id=:first_id),
 'DR04 failed release proof during rendering stops delivery');
select t.ok(not exists(select from public.subscriber where digest_last_handoff_at is not null),
 'DR05 queueing, claiming and rejected handoffs never count as delivery attempts');
rollback to failure;

-- Advance the issue date without changing the machine clock. Shift each
-- synthetic day's timestamps and unique keys by exactly one Lagos day.
do $$
declare
  batch_ids bigint[];
  turn int;
  delivered int;
begin
  for turn in 1..5 loop
    if turn>1 then
      perform t.ok(app.build_staging_daily_digest()=200,'DR06 missed readers catch up on day '||turn);
    end if;
    select array_agg(id) into batch_ids from public.claim_budgeted_email('digest',275,200,300,1000,42);
    perform t.ok(cardinality(batch_ids)=200,'DR07 exactly one bounded batch on day '||turn);
    perform t.ok(not exists(select from public.claim_budgeted_email('digest',275,200,300,1,0)),
                 'DR08 no extra claim on day '||turn);
    select count(*) into delivered from unnest(batch_ids) i where public.outbox_handoff(i);
    perform t.ok(delivered=200,'DR09 consent and live verification still valid on day '||turn);
    select count(*) into delivered from unnest(batch_ids) i where public.outbox_complete(i,true)='sent';
    perform t.ok(delivered=200,'DR10 all accepted deliveries recorded on day '||turn);
    perform t.ok((select count(distinct recipient)=turn*200 and bool_and(payload->'new'=jsonb_build_array(t.c8(1260)))
      from public.outbox where template='daily_digest' and status='sent'),'DR11 no repeat reader on day '||turn);
    update public.outbox set created_at=created_at-interval '1 day',claimed_at=claimed_at-interval '1 day',
      handed_at=handed_at-interval '1 day',sent_at=sent_at-interval '1 day' - interval '1 minute',
      dedupe_key=turn::text||':'||dedupe_key where template='daily_digest';
    update public.subscriber set digest_last_handoff_at=digest_last_handoff_at-interval '1 day'
      where digest_last_handoff_at is not null;
    update public.publication_version set verified_live_at=verified_live_at-interval '1 day' where cycle_id=t.c8(1260);
  end loop;
end $$;
select t.ok(app.build_staging_daily_digest()=0,'DR12 a reader never receives the same verified intake twice');
select t.mk8(1261,now()+interval '14 days');
select t.publish8(1261,'a1');
select public.mark_version_live(id,snapshot_hash) from public.publication_version where cycle_id=t.c8(1261);
update public.publication_version set verified_live_at=date_trunc('day',now(),'Africa/Lagos')-interval '1 hour'
 where cycle_id=t.c8(1261);
select t.ok(app.build_staging_daily_digest()=200,'DR13 a second publication starts the next rotation');
select t.ok(count(*)=200 and bool_and(s.digest_last_handoff_at=now()-interval '5 days'
   and o.payload->'new'=jsonb_build_array(t.c8(1261))),
 'DR14 every slot goes to a least recently served reader and omits previously delivered items')
 from public.outbox o join public.subscriber s on s.email=o.recipient
 where o.template='daily_digest' and o.status='pending';
insert into public.outbox(channel,priority,recipient,template,dedupe_key,created_at)
 values('email','P3','expired@example.invalid','weekly_digest','expired-week',now()-interval '8 days');
select app.build_staging_daily_digest();
select t.ok((select status='skipped' and recipient is null and payload='{}' from public.outbox where dedupe_key='expired-week'),
 'DR15 retire stale weekly addresses');
rollback;
