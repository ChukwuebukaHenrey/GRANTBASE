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
