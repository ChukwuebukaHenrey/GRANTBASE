-- Local staging link regression. The cron stub supplies the dispatch dependency.
\ir ../staging-dispatch.sql
\ir ../staging-go.sql
\ir ../staging-go.sql
begin;
select t.as_owner();
select t.ok(has_function_privilege('anon','public.staging_destination(uuid)','execute')
    and not has_function_privilege('authenticated','public.staging_destination(uuid)','execute')
    and not has_table_privilege('anon','public.publication_version','select')
    and not has_table_privilege('anon','app.staging_approved_link','select')
    and not has_table_privilege('authenticated','app.staging_approved_link','select,insert,update,delete')
    and not has_table_privilege('service_role','app.staging_approved_link','select,insert,update,delete')
    and not has_function_privilege('anon','app.staging_link_projection(public.publication_version)','execute'),
  'SG01 anonymous lookup exposes neither publications nor private link data');

insert into public.organisation(name,official_domain,verified_at)
  values ('Staging link test','staging-go.example.org',now()) returning id as org \gset
insert into public.programme(slug,org_id,name,type,disciplines,summary,official_home_url)
  values ('staging-go-test',:'org','Staging link test','scholarship','{engineering}',
    'A synthetic scholarship fixture for local tests of the organiser link.','https://staging-go.example.org/')
  returning id as programme \gset
with fixtures(label, deadline_at, deadline_on, rolling, open_when_checked, fee_required, apply_url) as (
  values ('current',now()+interval '1 day',null::date,false,false,false,null::text),
         ('draft',now()+interval '1 day',null,false,false,false,null),
         ('future',now()+interval '3 days',null,false,false,false,null),
         ('fee',now()+interval '1 day',null,false,false,true,null),
         ('separate',now()+interval '1 day',null,false,false,false,'https://staging-go.example.org/form'),
         ('rolling',null,null,true,false,false,null),
         ('localdate',null,(now() at time zone 'Africa/Lagos')::date,false,false,false,null),
         ('fresh',null,null,false,true,false,null)
), cycles as (
  insert into public.cycle(programme_id,label,deadline_at,deadline_on,rolling,open_when_checked,fee_required,fee_note,official_url,apply_url)
  select :'programme',label,deadline_at,deadline_on,rolling,open_when_checked,fee_required,
         case when fee_required then '£15' end,'https://staging-go.example.org/'||label,apply_url
  from fixtures returning id,label
)
select jsonb_object_agg(label,id) as ids from cycles \gset
update public.cycle set opens_at=now()+interval '1 day', opens_confirmed=true where id=(:'ids'::jsonb->>'future')::uuid;
insert into public.cycle_evidence(cycle_id,field,url,quote)
select id,case when open_when_checked then 'open_status' else 'deadline' end,official_url,
       case when open_when_checked then 'Registration is open.' else 'Applications close on the published date.' end
from public.cycle where programme_id=:'programme';
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle(id) from public.cycle where programme_id=:'programme' and label <> 'draft';
reset role;

update public.cycle set official_url='https://staging-go.example.org/unapproved' where label='current' and programme_id=:'programme';
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'current')::uuid) =
    '{"url":"https://staging-go.example.org/current","domain":"staging-go.example.org"}', 'SG02 only the approved URL and domain are returned');
select t.ok(public.staging_destination((:'ids'::jsonb->>'future')::uuid) is null,'SG16 confirmed future opening is unavailable');
select t.ok(not exists (select from unnest(array['draft','fee','separate']) f
    where public.staging_destination((:'ids'::jsonb->>f)::uuid) is not null), 'SG03 no draft, mandatory fee or separate application link');
select t.ok(not exists (select from unnest(array['rolling','localdate','fresh']) f
    where public.staging_destination((:'ids'::jsonb->>f)::uuid) is null), 'SG04 rolling, current WAT date and freshly verified registration resolve');
reset role;

insert into public.edge_blocklist(cycle_id,reason) values ((:'ids'::jsonb->>'current')::uuid,'Staging test block');
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'current')::uuid) is null
  and not exists(select from public.v_public_cycle where cycle_id=(:'ids'::jsonb->>'current')::uuid),
  'SG05 live block applies to both listing and application link before republish');
reset role;
delete from public.edge_blocklist where cycle_id=(:'ids'::jsonb->>'current')::uuid;

update public.organisation set verified_at=null where id=:'org';
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'current')::uuid) is null, 'SG06 withdrawn organisation verification is respected');
reset role;
update public.organisation set verified_at=now() where id=:'org';

update public.organisation set official_domain='different-staging-go.example.org' where id=:'org';
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'current')::uuid) is null, 'SG10 the verified current domain must match the approval');
reset role;
update public.organisation set official_domain='staging-go.example.org' where id=:'org';

update public.cycle set risk_score=20 where id=(:'ids'::jsonb->>'current')::uuid;
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'current')::uuid) is null, 'SG07 elevated live risk applies before republish');
reset role;
update public.cycle set risk_score=0, deadline_at=now()+interval '2 days', official_url='https://staging-go.example.org/next'
where id=(:'ids'::jsonb->>'current')::uuid;
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select public.publish_cycle((:'ids'::jsonb->>'current')::uuid)->>'version_id' as latest \gset
reset role;
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'current')::uuid)->>'url' = 'https://staging-go.example.org/next',
  'SG11 publishing refreshes the resolver in the same transaction');
reset role;
update app.staging_approved_link set snapshot_hash='stale-fixture-hash' where version_id=:'latest';
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'current')::uuid) is null, 'SG12 stale link data cannot resolve or fall back');
reset role;
update app.staging_approved_link link set snapshot_hash=v.snapshot_hash from public.publication_version v
where link.version_id=:'latest' and v.id=link.version_id;
-- Age published test snapshots without sleeping or allowing a past deadline at publish time.
alter table public.publication_version disable trigger publication_version_guard;
with aged as (
  select id,jsonb_set(snapshot,'{deadline_at}',to_jsonb(now()-interval '1 hour')) as snapshot
    from public.publication_version where id=:'latest'
  union all
  select id,jsonb_set(snapshot,'{last_checked_at}',to_jsonb(now()-interval '168 hours'))
    from public.publication_version where cycle_id=(:'ids'::jsonb->>'fresh')::uuid
)
update public.publication_version v set snapshot=aged.snapshot, snapshot_hash=app.sha256_hex(aged.snapshot::text),
  approved_at=case when v.id=:'latest' then now()-interval '2 hours' else now()-interval '168 hours' end
from aged where v.id=aged.id;
alter table public.publication_version enable trigger publication_version_guard;
select t.ok((select count(*)=2 and bool_and(link.snapshot_hash=v.snapshot_hash
    and link.deadline_at is not distinct from (v.snapshot->>'deadline_at')::timestamptz
    and link.registration_checked_at is not distinct from case when (v.snapshot->>'open_when_checked')::boolean
      then (v.snapshot->>'last_checked_at')::timestamptz end)
  from app.staging_approved_link link join public.publication_version v on v.id=link.version_id
  where v.id=:'latest' or v.cycle_id=(:'ids'::jsonb->>'fresh')::uuid),
  'SG15 snapshot changes refresh projected deadlines and the matching hash');
update public.cycle set deadline_at=now()+interval '7 days' where id=(:'ids'::jsonb->>'current')::uuid;
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'current')::uuid) is null, 'SG08 expired latest approval cannot fall back or use an unpublished extension');
select t.ok(public.staging_destination((:'ids'::jsonb->>'fresh')::uuid) is null, 'SG09 an undated registration expires at 168 hours');
reset role;

-- Change only the stored score of this test approval, leaving its projection intact.
alter table public.publication_version disable trigger publication_version_guard;
update public.publication_version set risk_score=20 where cycle_id=(:'ids'::jsonb->>'rolling')::uuid;
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'rolling')::uuid) is null, 'SG13 the current approved score is checked outside the projection');
reset role;
update public.publication_version set risk_score=0 where cycle_id=(:'ids'::jsonb->>'rolling')::uuid;
alter table public.publication_version enable trigger publication_version_guard;

-- Model a newly blocked host after backfill. Rollback restores the shared-host function.
create or replace function app.is_shared_host(h text) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$ select h = 'staging-go.example.org' $$;
set local role anon;
select t.ok(public.staging_destination((:'ids'::jsonb->>'rolling')::uuid) is null, 'SG14 live host policy rejects an existing projection');
reset role;
rollback;
