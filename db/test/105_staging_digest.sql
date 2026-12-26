-- Synthetic subscribers and the local pg_net stub only. Never enqueue a real dispatch.
begin;
\ir ../staging-dispatch.sql
\ir ../staging-digest-check.sql
select t.ok(not has_function_privilege('anon','app.enqueue_staging_digest_check()','execute')
  and not has_function_privilege('authenticated','app.enqueue_staging_digest_check()','execute')
  and not has_function_privilege('service_role','app.enqueue_staging_digest_check()','execute'),
  'DG19 only the staging owner can issue digest sandbox tickets');
select app.enqueue_staging_digest_check();
select t.ok((select count(*)=1 from app.dispatch_ticket where digest ~ '^digest-sandbox:[0-9a-f-]{36}:[0-9a-f]{64}$'
  and expires_at > now()),'DG20 staging digest sandbox ticket is scoped to a listing');
\ir ../staging-reminder-delivery.sql
update app.staging_mail_controls set reminders_enabled = true where singleton;
\ir ../staging-digest-delivery.sql

select t.ok((select bool_and(not has_function_privilege('anon', fn, 'execute')
             and not has_function_privilege('authenticated', fn, 'execute')
             and has_function_privilege('service_role', fn, 'execute'))
    from unnest(array['app.staging_digest_enabled()', 'public.staging_digest_enabled()',
        'app.claim_staging_digest(int,int,int)', 'public.claim_staging_digest(int,int,int)',
        'app.staging_digest_link_matches(bigint,text)', 'public.staging_digest_link_matches(bigint,text)']) fn)
  and not has_table_privilege('service_role','app.staging_mail_controls','select,insert,update,delete')
  and not has_column_privilege('authenticated','app.staging_mail_controls','digest_enabled','update'),
  'DG01 digest RPCs are service only and the owner controls activation');

-- Isolate the quota from earlier tests.
update public.outbox set next_attempt_at = now() + interval '1 day' where status = 'pending';
update public.outbox set status = 'skipped' where channel = 'email' and status in ('sending','dead','sent');

select public.subscribe_request('dg-confirm@example.invalid','{digest_email}', 'v1','dg105','unused','dg-opt-out');
insert into public.subscriber(email,status,confirmed_at,unsubscribe_token_hash)
select 'dg-' || ref || '@example.invalid', 'active', now(), app.sha256_hex('dg-' || ref)
from unnest(array['one','two','blocked']) ref;
insert into public.suppression(email,reason) values ('dg-blocked@example.invalid','hard_bounce');
insert into public.outbox(channel,priority,template,recipient,dedupe_key)
select 'email','P3','weekly_digest','dg-' || ref || '@example.invalid', 'dg:' || ref
from unnest(array['one','two','blocked','confirm','missing']) ref;
insert into auth.users(email,raw_user_meta_data,email_confirmed_at)
values ('dg-member@example.invalid','{"is_adult":true}',now()) returning id as member_id \gset dg_
insert into public.outbox(channel,priority,template,member_id,recipient,dedupe_key)
values ('email','P1','deadline_reminder',:'dg_member_id','dg-member@example.invalid','dg:reminder'),
       ('email','P3','weekly_digest',:'dg_member_id','dg-one@example.invalid','dg:member');
insert into public.outbox(channel,priority,template,recipient,dedupe_key)
select channel,priority,template,'dg-one@example.invalid','dg:' || ref from (values
  ('email','P0','weekly_digest','wrong-priority'), ('email','P3','partner','other'),
  ('email','P1','cycle_withdrawn','safety'), ('email','P0','subscribe_confirm','active'),
  ('telegram','P3','weekly_digest','telegram'), ('build','P1','site_build','build'),
  ('email','P3','weekly_digest','handed'), ('email','P3','weekly_digest','stale')
) f(channel,priority,template,ref);
update public.outbox set handed_at = now() where dedupe_key = 'dg:handed';
update public.outbox set created_at = now()-interval '8 days' where dedupe_key = 'dg:stale';
insert into public.outbox(channel,priority,template,recipient,dedupe_key,payload)
values ('email','P0','subscribe_confirm','dg-confirm@example.invalid','dg:mismatch',
        jsonb_build_object('subscriber_id',gen_random_uuid()));
create temp table dg_excluded as select * from public.outbox
 where dedupe_key like 'dg:%' and dedupe_key not in ('dg:one','dg:two');

set local role service_role;
select public.staging_digest_enabled() as enabled, public.staging_reminders_enabled() as reminders,
       (select count(*) from public.claim_staging_digest(30,20,5)) as claimed \gset dg_
reset role;
select t.ok(not :'dg_enabled'::boolean and :'dg_reminders'::boolean and :dg_claimed = 0
            and (select confirm_sent_at is null from public.subscriber where email = 'dg-confirm@example.invalid'),
            'DG02 digest starts paused, leaves reminders on and issues no confirmation token');
update app.staging_mail_controls set digest_enabled = true where singleton;
\ir ../staging-digest-delivery.sql
select t.ok(public.staging_digest_enabled() and public.staging_reminders_enabled(),
            'DG03 reapplying the controls preserves both owner choices');

set local role service_role;
select count(*) as no_capacity from public.claim_staging_digest(0,20,1) \gset dg_
select count(*) as no_batch from public.claim_staging_digest(20,0,1) \gset dg_
select count(*) as invalid from public.claim_staging_digest(20,20,null) \gset dg_
select count(*) as priority from public.claim_staging_digest(1,20,0) \gset dg_
create temp table dg_first as select * from public.claim_staging_digest(2,20,10);
reset role;
select t.ok(:dg_no_capacity = 0 and :dg_no_batch = 0 and :dg_invalid = 0 and :dg_priority = 0
  and (select count(*) = 1 and bool_and(priority='P0' and template='subscribe_confirm'
       and status='sending' and attempts=1 and handed_at is null) from dg_first),
  'DG04 an enabled due reminder takes priority, then confirmation may use the urgent reserve');
select t.ok((select length(q.payload ->> 'token') = 22 and s.confirm_token_hash = app.sha256_hex(q.payload ->> 'token')
   and s.confirm_sent_at is not null and not (o.payload ? 'token')
   from dg_first q join public.outbox o using(id) join public.subscriber s on s.email = q.recipient),
   'DG05 only the returned confirmation contains the new raw token');

savepoint confirmed_claim;
select public.unsubscribe('dg-opt-out');
select t.ok(not public.outbox_handoff((select id from dg_first)), 'DG06 unsubscribe before handoff stops confirmation');
rollback to confirmed_claim;

select t.ok(public.outbox_handoff((select id from dg_first)), 'DG07 an eligible confirmation passes final handoff');
select t.ok(public.outbox_complete((select id from dg_first),false,'brevo 503') = 'retry',
            'DG08 explicit provider rejection schedules a retry');
update public.outbox set next_attempt_at = now() where id = (select id from dg_first);
create temp table dg_retry as select * from public.claim_staging_digest(10,1,0);
select t.ok((select count(*) = 1 and bool_and(a.id=b.id and b.attempts=2
      and a.payload ->> 'token' <> b.payload ->> 'token') from dg_first a cross join dg_retry b)
   and public.subscribe_confirm((select payload ->> 'token' from dg_first)) = 'invalid_or_used',
   'DG09 a retry rotates the confirmation token and the previous link is unusable');
select public.outbox_handoff((select id from dg_retry));
select public.outbox_complete((select id from dg_retry),true);
select t.ok(public.subscribe_confirm((select payload ->> 'token' from dg_retry)) = 'active',
            'DG10 the fresh confirmation link activates the subscriber');
-- Keep the pending-subscriber exclusion fixture pending for this test.
rollback to confirmed_claim;

set local role service_role;
create temp table dg_issue as select * from public.claim_staging_digest(4,10,2);
select count(*) as reserved from public.claim_staging_digest(4,10,2) \gset dg_
create temp table dg_next as select * from public.claim_staging_digest(30,10,2);
select count(*) as repeated from public.claim_staging_digest(30,10,2) \gset dg_
reset role;
select t.ok((select count(*) = 1 from dg_issue) and :dg_reserved = 0
  and (select count(*) = 1 from dg_next) and :dg_repeated = 0
  and (select count(distinct id)=2 and bool_and(channel='email' and priority='P3' and template='weekly_digest'
       and dedupe_key in ('dg:one','dg:two') and attempts=1 and not (payload ? 'token'))
       from (select * from dg_issue union all select * from dg_next) q),
  'DG11 concurrent reservations and the emergency reserve limit delivery to distinct eligible weekly digests');
select t.ok(not exists (select * from dg_excluded except select * from public.outbox),
            'DG12 mismatched, suppressed, inactive, stale, handed and unrelated rows are unchanged');

select id, app.sha256_hex(split_part(recipient,'@',1)) as hash from dg_issue \gset dg_link_
select id, app.sha256_hex(split_part(recipient,'@',1)) as hash from dg_next \gset dg_other_
set local role service_role;
select public.staging_digest_link_matches(:dg_link_id, :'dg_link_hash') as exact,
       public.staging_digest_link_matches(:dg_other_id, :'dg_link_hash') as wrong_id,
       public.staging_digest_link_matches(:dg_link_id, :'dg_other_hash') as wrong_hash,
       public.staging_digest_link_matches(:dg_link_id, null) as missing,
       public.staging_digest_link_matches(:dg_link_id, 'invalid') as malformed,
       public.staging_digest_link_matches((select id from dg_first), :'dg_link_hash') as confirm \gset dg_match_
reset role;
select t.ok(:'dg_match_exact'::boolean and not :'dg_match_wrong_id'::boolean
  and not :'dg_match_wrong_hash'::boolean and not :'dg_match_missing'::boolean
  and not :'dg_match_malformed'::boolean and not :'dg_match_confirm'::boolean,
  'DG16 only a matching unsubscribe hash for the exact digest can be verified');

savepoint link_check;
select public.outbox_handoff(:dg_link_id);
update public.outbox set status = 'pending' where id = :dg_other_id;
select t.ok(not public.staging_digest_link_matches(:dg_link_id, :'dg_link_hash')
  and not public.staging_digest_link_matches(:dg_other_id, :'dg_other_hash'),
  'DG17 handed or pending mail cannot be used to check a link');
rollback to link_check;

select public.unsubscribe(split_part((select recipient from dg_issue),'@',1));
select t.ok(not public.outbox_handoff((select id from dg_issue))
  and (select status='skipped' from public.outbox where id = (select id from dg_issue)),
  'DG13 unsubscribing after claim cancels a digest');
select public.record_bounce((select recipient from dg_next),'hard_bounce');
select t.ok(not public.staging_digest_link_matches(:dg_other_id, :'dg_other_hash'),
  'DG18 a suppressed subscriber no longer passes the link check');
select t.ok(not public.outbox_handoff((select id from dg_next)), 'DG14 a late hard bounce also stops a claimed digest');
update app.staging_mail_controls set digest_enabled = false where singleton;
select t.ok(public.staging_reminders_enabled() and not public.staging_digest_enabled(),
  'DG15 pausing the digest leaves reminders enabled');
rollback;
