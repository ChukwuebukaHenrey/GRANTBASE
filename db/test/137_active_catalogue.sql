-- No cron until AC10. These cases use only synthetic approvals in a rollback.
begin;
select t.as_owner();
set local timezone='Pacific/Honolulu';
select t.ok(not exists(select from unnest(array['anon','authenticated','service_role']) r
  where has_table_privilege(r,'app.latest_approval','select')
     or has_table_privilege(r,'app.telegram_card_latency','select')),
  'AC01 current approval history and aggregate latency are owner only');

select t.mk8(1371,now()+interval '1 month'),t.mk8(1372,null),t.mk8(1373,null),
       t.mk8(1374,null,true),t.mk8(1375,now()+interval '1 day'),t.mk8(1376,now()+interval '2 days');
update public.cycle set deadline_on=(now() at time zone 'Africa/Lagos')::date where id=t.c8(1372);
update public.cycle set open_when_checked=true where id=t.c8(1373);
update public.organisation set verified_at=now() where id='00000000-0000-0008-0000-00000000000a';
insert into public.cycle_evidence(cycle_id,field,url,quote)
  values(t.c8(1373),'open_status','https://lifecycle.example.org/','Registration open for testing');
update public.cycle set opens_confirmed=true,opens_at=now()+interval '1 day' where id=t.c8(1376);
select t.publish8(n,'a1') from generate_series(1371,1376) n;
select t.publish8(1371,'a1')->>'version_id' as latest \gset
insert into public.save(member_id,cycle_id) values(t.u8('b2'),t.c8(1371));
select t.as_user('authenticated',t.u8('b2'));
select public.create_calendar_token('active-calendar-for-test');
select t.as_owner();
select t.ok((select count(*)=5 from public.v_public_cycle where cycle_id between t.c8(1371) and t.c8(1376))
  and (select ends_at=((now() at time zone 'Africa/Lagos')::date+1)::timestamp at time zone 'Africa/Lagos'
    from app.latest_approval where cycle_id=t.c8(1372))
  and exists(select from public.calendar_feed('active-calendar-for-test') where url like '%'||t.c8(1371)),
  'AC02 WAT date includes its full day even outside Nigeria, calendar and rolling listings available');
select t.ok(not app.cycle_is_public(t.c8(1376))
  and exists(select from public.outbox where dedupe_key='opening:'||(select version_id from app.latest_approval where cycle_id=t.c8(1376))
    and status='pending' and next_attempt_at=now()+interval '1 day'),
  'AC03 confirmed future opening hidden with a scheduled rebuild');
select app.set_status(t.c8(1375),'closed');

-- Simulate a missed scheduler run by aging only these fixture approvals.
-- Keep the interval constraint active even while generating elapsed time.
alter table public.publication_version disable trigger publication_version_guard;
select t.refused(format('update public.publication_version set snapshot=snapshot-''official_url'' where id=%s',:latest),
  'publication_open_window','AC04 no approved snapshot without official HTTPS');
select t.refused(format('update public.publication_version set snapshot=snapshot||jsonb_build_object(''deadline_at'',approved_at) where id=%s',:latest),
  'publication_open_window','AC05 the closing instant cannot equal the approval time');
select t.refused($$update public.publication_version set snapshot=snapshot||jsonb_build_object('last_checked_at',approved_at-interval '168 hours')
  where cycle_id=t.c8(1373)$$,'publication_open_window','AC05a no approval with stale registration proof');
with age as (
  select id,snapshot||jsonb_build_object('deadline_at',now()) as doc,now()-interval '1 day' as checked
    from public.publication_version where id=:latest
  union all
  select id,snapshot||jsonb_build_object('deadline_on',(now() at time zone 'Africa/Lagos')::date-1),now()-interval '2 days'
    from public.publication_version where cycle_id=t.c8(1372)
  union all
  select id,snapshot||jsonb_build_object('last_checked_at',now()-interval '168 hours'),now()-interval '168 hours'
    from public.publication_version where cycle_id=t.c8(1373)
)
update public.publication_version v set snapshot=doc,snapshot_hash=app.sha256_hex(doc::text),approved_at=checked
  from age where v.id=age.id;
alter table public.publication_version enable trigger publication_version_guard;
update public.cycle set deadline_at=now()+interval '2 months' where id=t.c8(1371);
set local role anon;
select t.ok((select count(*)=1 and bool_and(cycle_id=t.c8(1374)) from public.v_public_cycle
   where cycle_id between t.c8(1371) and t.c8(1376))
  and not exists(select from generate_series(1371,1373) n where app.cycle_is_public(t.c8(n))),
  'AC06 no expired, overdue, closed, future or superseded listing for anonymous readers without cron');
reset role;
select t.as_user('authenticated',t.u8('b1'));
select t.refused($$insert into public.save(member_id,cycle_id) values(t.u8('b1'),t.c8(1371))$$,
  'row-level security','AC07 expired approvals cannot be newly saved');
select t.as_owner();
select t.ok(not exists(select from public.calendar_feed('active-calendar-for-test') where url like '%'||t.c8(1371))
   and public.email_context(t.c8(1371)) is null
   and not public.record_usage('view','listing',t.c8(1371))
   and not exists(select from generate_series(1371,1373) n
     where public.go_resolve(t.c8(n),null,'test-clock','browser',false,'web')->>'found' is distinct from 'false'),
   'AC08 calendar, email, usage and worker application links exclude stale approvals');
select t.ok(not exists(select from public.pending_versions() p join public.publication_version v on p.version_id=v.id
    where v.cycle_id between t.c8(1371) and t.c8(1376) and v.cycle_id<>t.c8(1374))
    and public.mark_version_live(:latest,(select snapshot_hash from public.publication_version where id=:latest))='superseded'
    and (select count(*)=3 from public.cycle where id between t.c8(1371) and t.c8(1373) and status='published'),
    'AC09 a late build probe cannot certify a hidden version while cron is down');

delete from public.outbox where channel='build';
select public.expire_cycles();
select t.ok((select count(*)=2 from public.cycle where id in (t.c8(1371),t.c8(1372)) and status='closed')
  and (select status='quarantined' from public.cycle where id=t.c8(1373))
  and (select count(*)=1 from public.outbox where channel='build' and payload->>'reason'='expiry')
  and (select count(*)=2 from public.publication_version where cycle_id=t.c8(1371)),
  'AC10 cron still closes or quarantines each elapsed version, preserves history and requests one rebuild');
delete from public.outbox where channel='build';
insert into public.edge_blocklist (cycle_id,reason) values (t.c8(1374),'Policy review');
select public.expire_cycles();
select t.ok(not app.cycle_is_public(t.c8(1374)) and not exists(select from public.outbox where channel='build'),
  'AC11 publisher hold hides a current approval without repeated expiry builds');
rollback;
