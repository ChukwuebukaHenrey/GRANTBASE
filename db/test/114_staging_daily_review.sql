-- Disposable database only, after 60_lifecycle.sql and the pg_cron stub.
-- The simulated operations alert has an extra private field to test projection.
begin;
select t.as_owner();
\ir ../staging-dispatch.sql
\ir ../staging-hack-club.sql
create function app.daily_ops_items() returns jsonb language sql stable as $$
  select '[{"kind":"service","title":"Check dispatch","detail":"Delayed","queue":"daily",
    "priority":"high","internal":"PRIVATE"}]'::jsonb
$$;
\ir ../staging-daily-review.sql
\ir ../staging-daily-review.sql
select t.ok((select count(*)=1 from cron.jobs where name='daily-review' and schedule='35 5 * * *')
  and not exists(select from app.daily_review_summary),'DR01 one daily job, no installation run');
select t.ok(not has_function_privilege('anon','public.daily_review()','execute')
  and not has_function_privilege('service_role','public.daily_review()','execute')
  and not exists(select from unnest(array['anon','authenticated','service_role']) r
    where has_table_privilege(r,'app.daily_review_summary','select,insert,update,delete')
       or exists(select from pg_proc f where f.pronamespace='app'::regnamespace
         and f.proname in ('daily_comparable','daily_review_payload','daily_cycle_items','daily_hack_club_items',
           'daily_event_at','capture_daily_review') and has_function_privilege(r,f.oid,'execute'))),
  'DR02 no direct client access to the summary or private helpers');
select t.as_user('authenticated',t.u8('b1'));
select t.refused('select public.daily_review()', 'GB020', 'DR03 member denied');
select t.as_user('authenticated',t.u8('e1'));
select t.refused('select public.daily_review()', 'GB020', 'DR04 editor denied');
select t.as_owner();

-- Relative times keep the test valid across calendar years and session zones.
set local timezone='America/New_York';
select t.mk8(9141,null),t.mk8(9142,null),t.mk8(9143,now()+interval '1 day'),
       t.mk8(9144,now()-interval '1 day'),t.mk8(9145,null,true);
update public.organisation set verified_at=now() where id=t.u8('0a');
update public.cycle set open_when_checked=true where id=t.c8(9141);
insert into public.cycle_evidence(cycle_id,field,url,quote)
 values(t.c8(9141),'open_status','https://lifecycle.example.org/','Open for registration');
select t.publish8(9141,'a1');
select t.ok(not exists(select from app.daily_cycle_items(now()+interval '119 hours 59 minutes') i
  where i->>'cycle_id'=t.c8(9141)::text),'DR05 no early warning');
select t.ok(exists(select from app.daily_cycle_items(now()+interval '120 hours') i
  where i->>'cycle_id'=t.c8(9141)::text and i @> '{"kind":"registration","queue":"registrations","priority":"normal"}'
    and (i->>'due_at')::timestamptz=now()+interval '168 hours'),'DR06 exactly 48 hours of warning');
update public.cycle set open_when_checked=false,rolling=true where id=t.c8(9141);
select t.ok(exists(select from app.daily_cycle_items(now()+interval '168 hours') i
  where i->>'cycle_id'=t.c8(9141)::text and i @> '{"kind":"registration","priority":"high","queue":"published"}'),
  'DR07 a working edit cannot hide an overdue approved registration');
select t.ok(exists(select from app.daily_cycle_items(now()) i where i->>'cycle_id'=t.c8(9141)::text
  and i @> '{"kind":"correction","queue":"published"}') and
  (select (doc->>'open_when_checked')::boolean from public.v_public_cycle where cycle_id=t.c8(9141)),
  'DR07b working changes appear for review and leave approved content alone');
update public.cycle set open_when_checked=true,rolling=false where id=t.c8(9141);
select t.ok(not exists(select from app.daily_cycle_items(now()) i where i->>'cycle_id'=t.c8(9141)::text
  and i->>'kind'='correction'),'DR07c reverting a draft edit removes the correction');
select app.set_status(t.c8(9141),'quarantined');
select t.ok(exists(select from app.daily_cycle_items(now()) i where i->>'cycle_id'=t.c8(9141)::text
  and i @> '{"kind":"registration","priority":"high"}'),'DR08 held registration stays actionable');
update public.cycle set deadline_on=(now() at time zone 'Africa/Lagos')::date+1 where id=t.c8(9142);
select t.ok(exists(select from app.daily_cycle_items(now()) i where i->>'cycle_id'=t.c8(9142)::text
  and i->>'kind'='review' and not i ? 'due_at'),'DR09 date-only draft has no fabricated hour');
select t.publish8(9142,'a1');
select ((now() at time zone 'Africa/Lagos')::date+2)::timestamp at time zone 'Africa/Lagos' as boundary \gset
select t.ok(not exists(select from app.daily_cycle_items(:'boundary'::timestamptz-interval '1 second') i
    where i->>'cycle_id'=t.c8(9142)::text)
  and exists(select from app.daily_cycle_items(:'boundary') i where i->>'cycle_id'=t.c8(9142)::text
    and i->>'kind'='deadline' and not i ? 'due_at'),'DR10 date expires after the whole Lagos day');
select app.set_status(t.c8(9143),'in_review');
select t.publish8(9145,'a1');
select t.ok(exists(select from app.daily_cycle_items(now()+interval '721 hours') i where
  i->>'cycle_id'=t.c8(9145)::text and i->>'kind'='stale'),'DR11 rolling source re-check after 30 days');

-- Match raw and approved identities, including archived entries, keeping
-- different events distinct and rejecting incomplete or unsafe input.
select t.mk8(9146,now()+interval '5 days');
update public.programme set name='Ocean Prize',slug='rocket-camp',official_home_url='https://one.ocean.org/'
 where id=(select programme_id from public.cycle where id=t.c8(9146));
select app.set_status(t.c8(9146),'withdrawn');
select app.set_status(t.c8(9146),'archived');
create function pg_temp.event(id text, title text, url text) returns jsonb language sql as $$
  select jsonb_build_object('external_id',id,'title',title,'url',url,'virtual',true,
    'starts_at',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'ends_at',to_char((now()+interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
$$;
select public.store_hack_club(jsonb_build_array(
  pg_temp.event('same-domain','New label','https://www.ocean.org/path'),
  pg_temp.event('same-name','OCEAN-prize','https://unrelated.org/'),
  pg_temp.event('same-slug','Rocket Camp','https://another.org/'),
  pg_temp.event('devpost','Private platform','https://contest.devpost.com/'),
  pg_temp.event('devpost-root','Private platform','https://devpost.com/'),
  pg_temp.event('unsafe','Untrusted','https://user@elsewhere.org/'),
  pg_temp.event('bad-date','Calendar error','https://bad.org/') || '{"starts_at":"2026-02-31T12:00:00Z"}',
  pg_temp.event('ended','Over','https://ended.org/') || '{"starts_at":"2000-01-01T12:00:00Z","ends_at":"2000-01-01T13:00:00Z"}',
  pg_temp.event('reverse','Invalid','https://reverse.org/') || '{"starts_at":"9999-01-01T12:00:00Z"}',
  pg_temp.event('onsite','Distant','https://distant.org/') || '{"virtual":false,"country_code":"US"}',
  pg_temp.event('good','Fresh event','https://event.org/'),
  pg_temp.event('repeat','Same event','https://event.org/'),
  null,17));
select t.ok((select count(*)=1 and bool_and(i @> '{"kind":"hackathon","queue":"hackathons","title":"Fresh event",
    "attribution":{"name":"Hack Club Hackathons","url":"https://hackathons.hackclub.com/"}}'
    and not i ? 'due_at' and i::text !~* 'worldwide') from app.daily_hack_club_items(now()) i),
  'DR12 only an unhandled, active event with attribution and no assumed deadline');
select t.ok(not exists(select from app.daily_hack_club_items(now()+interval '24 hours')),
  'DR13 discard ended events from a still-fresh snapshot');
update app.hack_club_snapshot set checked_at=now()-interval '26 hours';
select t.ok(not exists(select from app.daily_hack_club_items(now())), 'DR14 never surface stale snapshot leads');
update app.hack_club_snapshot set checked_at=now();

-- Intake, ops and live refresh. Counts vary with preceding SQL test fixtures.
select t.as_user('authenticated',t.u8('a1'));
select public.approve_source_feed('Review feed','https://feeds.review.org/rss','terms_of_service','Test only') as source \gset
select t.as_owner();
select coalesce((app.daily_review_payload()#>>'{counts,source_leads}')::int,0) as baseline \gset
insert into public.source_lead(source_id,url,title) values (:'source','https://feed.review.org/item','PRIVATE')
  returning id as lead \gset
insert into public.source_lead(source_id,url,title) values (:'source','https://team.devpost.com/','PRIVATE');
insert into public.submission(kind,org_name,official_url,contact_email,title,notes)
  values ('public','PRIVATE','https://review.org/','PRIVATE@example.org','PRIVATE','PRIVATE');
insert into public.report(cycle_id,field,note,reporter_hash) values(t.c8(9142),'link','PRIVATE','PRIVATE');
select count(*) as reports from public.report where status='open' \gset
select count(*) as submissions from public.submission where status='new' \gset
select count(*) as versions from public.publication_version \gset
select count(*) as jobs from public.outbox \gset
select command from cron.jobs where name='daily-review' \gexec
select app.capture_daily_review();
select t.ok((select count(*)=1 and bool_and(counts->>'hackathon'='1' and counts::text !~ 'PRIVATE')
  from app.daily_review_summary),'DR15 repeated job stores one private summary');
select t.as_user('authenticated',t.u8('a1'));
select public.daily_review() as payload \gset
select t.ok(:'payload'::jsonb#>>'{counts,reports}'=:'reports' and :'payload'::jsonb#>>'{counts,submissions}'=:'submissions'
  and (:'payload'::jsonb#>>'{counts,source_leads}')::int=:baseline+1 and :'payload' !~ 'PRIVATE'
  and (:'payload'::jsonb->>'last_run_at')::timestamptz=now() and :'payload'::jsonb#>>'{items,0,priority}'='high'
  and :'payload'::jsonb->'items' @> '[{"kind":"service","queue":"daily","title":"Check dispatch"}]',
  'DR16 admin sees current counts and operations, without private fields or Devpost leads');
select t.ok(:'payload'::jsonb->'items' @> jsonb_build_array(
  jsonb_build_object('kind','review','cycle_id',t.c8(9143),'queue','in_review','priority','high'),
  jsonb_build_object('kind','deadline','cycle_id',t.c8(9144),'queue','draft','priority','high')),
  'DR17 pending reviews and past draft deadlines identify the right working copies');
select public.review_source_lead(:lead,'dismissed');
select t.as_owner();
update public.cycle set official_url='https://www.event.org/final' where id=t.c8(9143);
select t.as_user('authenticated',t.u8('a1'));
select t.ok(coalesce((public.daily_review()#>>'{counts,source_leads}')::int,0)=:baseline
  and not (public.daily_review()->'counts' ? 'hackathon'),'DR18 decisions and new matches apply before the next job');
select t.as_owner();
select t.ok((select count(*)=:versions from public.publication_version) and (select count(*)=:jobs from public.outbox)
  and (select status='quarantined' from public.cycle where id=t.c8(9141))
  and (select status='in_review' from public.cycle where id=t.c8(9143))
  and not exists(select from app.dispatch_ticket),'DR19 no publication, release, notification or network side effects');

-- A known date conflict remains visible only for its particular occurrence.
update app.hack_club_snapshot set checked_at='2026-12-20T12:00:00Z', leads='[
  {"external_id":"3kjIky","title":"NextGen STEM Hackathon","url":"https://www.nextgenstem.xyz/",
   "virtual":true,"starts_at":"2026-12-26T23:59:00.000Z","ends_at":"2027-01-02T23:59:00.000Z"}]';
select t.ok(exists(select from app.daily_hack_club_items('2026-12-20T12:00:00Z') i
  where i->>'detail' like 'Date conflict.%' and not i ? 'due_at'),'DR20 flag the known conflict for manual review');
update app.hack_club_snapshot set leads=jsonb_set(leads,'{0,ends_at}','"2028-01-02T23:59:00.000Z"');
select t.ok(exists(select from app.daily_hack_club_items('2026-12-20T12:00:00Z') i
  where i->>'detail' not like 'Date conflict.%'),'DR21 a changed occurrence gets a fresh review');

update public.cycle_evidence set field='eligibility.level',quote='Only 200L students may apply.'
  where cycle_id=t.c8(9144) returning id as proof \gset
select t.as_user('authenticated',t.u8('e1'));
select public.propose_editor_eligibility(t.c8(9144),public.load_editor_draft(t.c8(9144))->>'revision',:proof,'level','{200L}');
select t.as_owner();
select t.ok(exists(select from app.daily_cycle_items(now()) i where i->>'cycle_id'=t.c8(9144)::text
  and i @> '{"kind":"eligibility","queue":"rules"}'),'DR22 pending rule remains visible alongside a deadline issue');
select t.as_user('authenticated',t.u8('e2'));
select public.verify_editor_eligibility(t.c8(9144),public.load_editor_draft(t.c8(9144))->>'revision',:proof,'level','{200L}');
select t.as_owner();
select t.ok(not exists(select from app.daily_cycle_items(now()) i where i->>'cycle_id'=t.c8(9144)::text
  and i->>'kind'='eligibility'),'DR23 second review clears only the pending eligibility task');
rollback;
