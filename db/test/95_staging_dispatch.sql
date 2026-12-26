-- Local pg_net stub only. Roll back staging-only objects and schedule after testing.
begin;
\ir ../staging-dispatch.sql
\ir ../cron.sql
select t.ok((select command = 'select app.enqueue_staging_dispatch()' from cron.jobs where name='dispatch'),
  'D01 staging selects the one-use dispatch path');
select t.ok(not has_function_privilege('anon','public.consume_dispatch_ticket(text)','execute')
  and not has_function_privilege('authenticated','public.consume_dispatch_ticket(text)','execute')
  and not has_function_privilege('service_role','app.enqueue_staging_dispatch()','execute')
  and not has_table_privilege('service_role','app.dispatch_ticket','select'),
  'D02 ticket permissions are restricted');
select app.enqueue_staging_dispatch();
select t.ok((select count(*) = 1 from app.dispatch_ticket where length(digest)=64 and expires_at > now()),
  'D03 enqueue stores only a fresh digest');
select digest as issued from app.dispatch_ticket \gset
insert into app.dispatch_ticket values ('expired',now()-interval '1 minute',2);
set local role service_role;
select public.consume_dispatch_ticket('expired') as expired_ok,
       public.consume_dispatch_ticket('wrong') as wrong_ok \gset
select public.consume_dispatch_ticket(:'issued') as first_ok \gset
select public.consume_dispatch_ticket(:'issued') as replay_ok \gset
reset role;
select t.ok(:'first_ok'::boolean and not :'replay_ok'::boolean and not :'expired_ok'::boolean and not :'wrong_ok'::boolean,
  'D04 a valid ticket works once, invalid and expired tickets fail');
rollback;

-- Plain Postgres does not enforce the Data API's safe-update rule.
begin;
select t.ok(pg_get_functiondef('public.outbox_claim(text,integer,integer,integer)'::regprocedure)
  !~* 'delete[[:space:]]+from[[:space:]]+(pg_temp\.)?_gb_claimed[[:space:]]*;',
  'D05 no unfiltered DELETE in dispatcher scratch-table cleanup');
update public.outbox set next_attempt_at = now() + interval '1 day'
 where channel='build' and status='pending';
insert into public.outbox(channel, priority, template, dedupe_key)
 values ('build', 'P1', 'site_build', 'test:staging-hook');
set local role service_role;
select count(*) as claimed from public.outbox_claim('build',1000,0,5) where dedupe_key='test:staging-hook' \gset
select count(*) as repeated from public.outbox_claim('build',1000,0,5) \gset
reset role;
select t.ok(:claimed = 1 and :repeated = 0, 'D06 the dispatcher claims the queued build only once across calls');
rollback;

begin;
\ir ../staging-dispatch.sql
\ir ../staging-reminder-check.sql
select t.ok(not has_function_privilege('anon','app.enqueue_staging_reminder_check(uuid,boolean)','execute')
  and not has_function_privilege('authenticated','app.enqueue_staging_reminder_check(uuid,boolean)','execute')
  and not has_function_privilege('service_role','app.enqueue_staging_reminder_check(uuid,boolean)','execute'),
  'D07 staging checks cannot be issued from the browser or by the dispatcher');
do $$
declare admin_id uuid;
begin
  select user_id into strict admin_id from public.staff s join public.member m on m.id=s.user_id
    where role='admin' and m.deleted_at is null order by user_id limit 1;
  update auth.users set email_confirmed_at=now(),email='delivery-check@example.invalid' where id=admin_id;
  begin
    perform app.enqueue_staging_reminder_check(gen_random_uuid(),true);
    raise exception 'unverified admin should not be accepted';
  exception when raise_exception then
    if sqlerrm <> 'Eligible confirmed staging administrator required' then raise; end if;
  end;
  perform app.enqueue_staging_reminder_check(admin_id);
  perform t.ok((select count(*)=1 from app.dispatch_ticket where digest ~ '^reminder:[0-9a-f]{64}$'),
    'D08 dedicated ticket is distinct from all normal dispatches');
  insert into public.suppression(email,reason) values('delivery-check@example.invalid','manual');
  begin
    perform app.enqueue_staging_reminder_check(admin_id,true);
    raise exception 'suppressed recipient should not be accepted';
  exception when raise_exception then
    if sqlerrm <> 'Eligible confirmed staging administrator required' then raise; end if;
  end;
end $$;
rollback;

begin;
\ir ../staging-dispatch.sql
\ir ../staging-reminder-delivery.sql
select t.ok(not has_function_privilege('anon','public.staging_reminders_enabled()','execute')
  and not has_function_privilege('authenticated','public.staging_reminders_enabled()','execute')
  and has_function_privilege('service_role','public.staging_reminders_enabled()','execute')
  and not has_function_privilege('anon','public.claim_staging_reminders(integer,integer)','execute')
  and not has_function_privilege('authenticated','public.claim_staging_reminders(integer,integer)','execute')
  and has_function_privilege('service_role','public.claim_staging_reminders(integer,integer)','execute')
  and not has_function_privilege('anon','app.staging_reminders_enabled()','execute')
  and not has_function_privilege('authenticated','app.staging_reminders_enabled()','execute')
  and not has_function_privilege('anon','app.claim_staging_reminders(integer,integer)','execute')
  and not has_function_privilege('authenticated','app.claim_staging_reminders(integer,integer)','execute')
  and not has_table_privilege('service_role','app.staging_mail_controls','insert,update,delete'),
  'D09 only the service role among API roles can use reminder RPCs and only the owner can enable deliveries');

select t.mk8(2095, now() + interval '36 hours');
select t.publish8(2095);
update public.outbox set next_attempt_at = now() + interval '1 day' where status = 'pending';
update public.outbox set status = 'skipped'
where channel = 'email' and (status in ('sending','sent') or (status = 'dead' and last_error like 'delivery unknown%'));

create temp table staging_reminder_fixture as
select ('00000000-0000-0095-0000-' || lpad(n::text, 12, '0'))::uuid as member_id,
       ('staging-reminder-' || name || '@example.invalid') as email, name, eligible
from (values (1,'ready-one',true), (2,'ready-two',true), (3,'ready-three',true),
             (4,'unconfirmed',false), (5,'deleted',false), (6,'suppressed',false), (7,'former',false)) as f(n,name,eligible);
insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at)
select member_id, email, '{"is_adult":true}', case when name <> 'unconfirmed' then now() end
from staging_reminder_fixture;
update public.member set deleted_at = now()
where id = (select member_id from staging_reminder_fixture where name = 'deleted');
insert into public.suppression(email,reason)
select email,'hard_bounce' from staging_reminder_fixture where name = 'suppressed';
insert into public.consent(subject_type,subject_id,purpose,granted,text_version,source)
select 'member', member_id, 'reminder_email', true, 'v1', 'account_settings' from staging_reminder_fixture;
insert into public.save(member_id,cycle_id,remind_days)
select member_id,t.c8(2095),'{2}' from staging_reminder_fixture;

insert into public.outbox(channel,priority,recipient,member_id,template,payload,dedupe_key)
select 'email','P1',case when f.name = 'former' then 'former-staging-reminder@example.invalid' else f.email end,
       f.member_id,'deadline_reminder',jsonb_build_object('cycle_id',v.cycle_id,'days',2,
       'deadline_at',v.doc->'deadline_at','version_id',v.version_id),'test:staging-reminder:' || f.name
from staging_reminder_fixture f join public.v_public_cycle v on v.cycle_id = t.c8(2095);
insert into public.outbox(channel,priority,recipient,member_id,template,dedupe_key)
select q.channel,q.priority,f.email,f.member_id,q.template,'test:staging-reminder:other-' || q.key
from staging_reminder_fixture f cross join (values
  ('email','P1','cycle_corrected','safety'), ('email','P0','subscribe_confirm','confirmation'),
  ('email','P3','weekly_digest','marketing'), ('email','P0','deadline_reminder','priority'),
  ('telegram','P1','deadline_reminder','channel'), ('build','P1','site_build','build')
) as q(channel,priority,template,key) where f.name = 'ready-one';

set local role service_role;
select public.staging_reminders_enabled() as enabled,
       (select count(*) from public.claim_staging_reminders(20,20)) as claimed \gset staging_paused_
reset role;
select t.ok(not :'staging_paused_enabled'::boolean and :staging_paused_claimed = 0
  and (select count(*) = 13 and bool_and(status = 'pending' and attempts = 0 and claimed_at is null)
       from public.outbox where dedupe_key like 'test:staging-reminder:%'),
  'D10 reminders start paused and a paused claim leaves the queue untouched');

update app.staging_mail_controls set reminders_enabled = true where singleton;
set local role service_role;
select public.staging_reminders_enabled() as enabled \gset staging_live_
select count(*) as no_remaining from public.claim_staging_reminders(0,20) \gset staging_live_
select count(*) as no_batch from public.claim_staging_reminders(20,0) \gset staging_live_
create temp table staging_reminder_first_claim as select * from public.claim_staging_reminders(1,20);
select count(*) as reserved from public.claim_staging_reminders(1,20) \gset staging_live_
create temp table staging_reminder_second_claim as select * from public.claim_staging_reminders(20,1);
create temp table staging_reminder_final_claim as select * from public.claim_staging_reminders(20,20);
select count(*) as repeated from public.claim_staging_reminders(20,20) \gset staging_live_
reset role;

select t.ok(:'staging_live_enabled'::boolean and :staging_live_no_remaining = 0 and :staging_live_no_batch = 0
  and :staging_live_reserved = 0
  and (select count(*) = 1 from staging_reminder_first_claim)
  and (select count(*) = 1 from staging_reminder_second_claim)
  and (select count(*) = 1 from staging_reminder_final_claim) and :staging_live_repeated = 0,
  'D11 enabling reminders honors quota and batch limits and each row is claimed once');
with claimed as (
  select * from staging_reminder_first_claim union all
  select * from staging_reminder_second_claim union all
  select * from staging_reminder_final_claim
)
select t.ok((select count(distinct q.id) = 3 and bool_and(coalesce(f.eligible,false)
    and q.recipient = f.email and q.channel = 'email' and q.priority = 'P1' and q.template = 'deadline_reminder'
    and q.status = 'sending' and q.attempts = 1 and q.handed_at is null)
  from claimed q left join staging_reminder_fixture f on q.dedupe_key = 'test:staging-reminder:' || f.name)
  and (select count(*) = 6 and bool_and(status = 'pending' and attempts = 0 and claimed_at is null)
       from public.outbox where dedupe_key like 'test:staging-reminder:other-%'),
  'D12 claims contain only eligible reminders and leave unrelated queue rows pending');

-- Append a later decision after claim to exercise the handoff guard itself.
insert into public.consent(subject_type,subject_id,purpose,granted,text_version,source)
select 'member',member_id,'reminder_email',false,'v2','account_settings' from staging_reminder_second_claim;
set local role service_role;
select public.outbox_handoff((select id from staging_reminder_first_claim)) as allowed,
       public.outbox_handoff((select id from staging_reminder_second_claim)) as blocked \gset staging_handoff_
reset role;
select t.ok(:'staging_handoff_allowed'::boolean and not :'staging_handoff_blocked'::boolean,
  'D13 a valid staged reminder can hand off and a later consent withdrawal blocks another');
select t.ok((select o.status = 'skipped' and o.handed_at is null
  from public.outbox o join staging_reminder_second_claim q using (id)),
  'D14 the reminder with withdrawn consent stays out of delivery');
rollback;

begin;
\ir ../staging-dispatch.sql
\ir ../staging-hack-club.sql
\ir ../staging-hack-club.sql
select t.ok((select count(*) = 1 from cron.jobs where name='hack-club-review'), 'HC1 one daily schedule');
select t.ok(not has_function_privilege('anon','public.latest_hack_club()','execute')
   and not has_function_privilege('authenticated','public.store_hack_club(jsonb)','execute')
   and not has_function_privilege('service_role','app.enqueue_hack_club()','execute'),
   'HC2 storage and scheduler permissions');
select app.enqueue_hack_club();
select digest as issued from app.dispatch_ticket where digest like 'hack-club:%' \gset
set local role service_role;
select public.consume_dispatch_ticket(split_part(:'issued',':',2)) as wrong_mode \gset
select public.consume_dispatch_ticket(:'issued') as accepted \gset
select public.consume_dispatch_ticket(:'issued') as replay \gset
select public.store_hack_club('[{"title":"new"}]');
reset role;
select t.ok(not :'wrong_mode'::boolean and :'accepted'::boolean and not :'replay'::boolean,
 'HC3 one-use source ticket does not authorize a normal dispatch');
select t.as_user('authenticated',gen_random_uuid());
select t.ok(public.latest_hack_club() is null, 'HC4 member cannot read the snapshot');
reset role;
select t.as_user('authenticated',(select user_id from public.staff limit 1));
select t.ok(public.latest_hack_club()#>>'{leads,0,title}'='new','HC5 staff can read fresh leads');
reset role;
update app.hack_club_snapshot set checked_at=now()-interval '27 hours';
select t.as_user('authenticated',(select user_id from public.staff limit 1));
select t.ok(public.latest_hack_club() is null,'HC6 stale snapshots stay hidden');
reset role;
rollback;
