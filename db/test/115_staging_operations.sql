-- Throwaway local database only. Network, provider, scheduler and Vault are stubbed.
begin;
select t.as_owner();
create schema extensions;
create extension pgcrypto with schema extensions;
create table vault.fixture_secrets (name text primary key, decrypted_secret text not null);
create or replace view vault.decrypted_secrets as
  select * from vault.fixture_secrets;
create function vault.create_secret(secret text, key_name text) returns uuid
language sql as $$
  insert into vault.fixture_secrets values (key_name, secret);
  select gen_random_uuid()
$$;
create table cron.job(jobid bigint primary key, jobname text unique, active boolean);
alter table cron.job_run_details add column jobid bigint, add column status text;
create table net._http_response(id bigint primary key, status_code int, timed_out boolean, error_msg text, content text);
create temporary table request_fixture(id bigint generated always as identity primary key, url text, headers jsonb);
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
returns bigint language sql as $$
  insert into pg_temp.request_fixture(url,headers) values(url,headers) returning id
$$;
create function net.http_get(url text, timeout_milliseconds int) returns bigint language sql as $$
  insert into pg_temp.request_fixture(url) values(url) returning id
$$;
\ir ../staging-dispatch.sql
\ir ../cron.sql
\ir ../staging-hack-club.sql
\ir ../staging-health.sql
\ir ../staging-link-checks.sql
\ir ../staging-snapshots.sql
select app.snapshot_key() as original_key \gset
\ir ../staging-snapshots.sql
\ir ../staging-offsite.sql
\ir ../staging-offsite.sql
\ir ../staging-operations.sql
\ir ../staging-operations.sql
\ir ../staging-daily-review.sql
select t.ok(app.snapshot_key()=:'original_key' and (select count(*)=1 from vault.fixture_secrets)
  and (select count(*)=3 from cron.jobs where (name,schedule) in (
    ('staging-links','5,25 5 * * *'),('staging-backup','5,25 3 * * *'),
    ('staging-operations','3-58/5 * * * *'))) and not exists(select from request_fixture),
  'SO01 installs idempotently, keeps the original key and does not issue network requests');
select t.ok(not exists(select from unnest(array['anon','authenticated','service_role']) as a(role_name)
  cross join unnest(array['app.snapshot_key()','app.snapshot_data()','app.enqueue_staging_operation(text)',
    'app.refresh_staging_operations()','app.daily_ops_items()','app.offsite_mac(text,app.recovery_point,bigint)']) as f(signature)
  where has_function_privilege(role_name,f.signature,'execute'))
  and not exists(select from unnest(array['anon','authenticated','service_role']) as a(role_name)
    cross join unnest(array['app.operation_request','app.operation_health','app.operation_incident','app.recovery_point']) as t(relation)
    where has_table_privilege(role_name,relation,'select,insert,update,delete'))
  and (select bool_and(not has_function_privilege('anon',signature,'execute')
               and not has_function_privilege('authenticated',signature,'execute')
               and has_function_privilege('service_role',signature,'execute'))
    from unnest(array['public.ops_heartbeat()','public.prepare_staging_snapshot()',
      'public.verify_staging_snapshot(uuid,text)','public.expired_staging_snapshots()',
      'public.forget_staging_snapshots(text[])','public.prepare_staging_offsite(uuid)',
      'public.confirm_staging_offsite(uuid,bigint,text)']) as f(signature)),
  'SO02 browsers cannot read operations and only the service role can use dispatcher RPCs');

select t.refused('select app.enqueue_staging_operation(''unexpected'')','Invalid operation','SO03 arbitrary jobs are rejected');
select app.enqueue_staging_operation('backup') as backup_req \gset
select app.enqueue_staging_operation('links') as links_req \gset
select app.enqueue_staging_dispatch() as dispatch_req \gset
select digest as backup_ticket from app.dispatch_ticket where request_id=:backup_req \gset
select digest as links_ticket from app.dispatch_ticket where request_id=:links_req \gset
select t.ok((select url like '%?operations=backup' and headers->>'Content-Type'='application/json'
  and :'backup_ticket'='operations:backup:'||encode(sha256(convert_to(substr(headers->>'Authorization',8),'UTF8')),'hex')
  from request_fixture where id=:backup_req)
  and (select array_agg(task order by request_id)=array['backup','links','dispatch'] from app.operation_request)
  and :'links_ticket' ~ '^operations:links:[0-9a-f]{64}$', 'SO04 jobs use purpose-bound digests and track only request IDs');
set local role service_role;
select public.consume_dispatch_ticket(replace(:'backup_ticket','operations:backup:','operations:links:')) as wrong \gset
select public.consume_dispatch_ticket(:'backup_ticket') as first \gset
select public.consume_dispatch_ticket(:'backup_ticket') as replay \gset
reset role;
update app.dispatch_ticket set expires_at=now()-interval '1 second' where request_id=:links_req;
set local role service_role;
select public.consume_dispatch_ticket(:'links_ticket') as expired \gset
reset role;
select t.ok(not :'wrong'::boolean and :'first'::boolean and not :'replay'::boolean and not :'expired'::boolean,
  'SO05 a ticket is isolated by purpose, expires and works once');

select count(*) as versions_before from public.publication_version \gset
select count(*) as outbox_before from public.outbox \gset
select app.snapshot_data() ? 'data' and not ((app.snapshot_data()->'data') ?| array['auth.users','public.outbox','app.dispatch_ticket']) as scoped \gset
set local role service_role;
select public.prepare_staging_snapshot() as prepared \gset
select public.prepare_staging_snapshot() as duplicate \gset
select t.refused('select public.prepare_staging_offsite(null)','Verified staging snapshot unavailable',
  'SO05a a pending snapshot cannot be signed');
select t.refused(format('select public.verify_staging_snapshot(%L,%L)',
  :'prepared'::jsonb->>'id',encode(convert_to('wrong archive','UTF8'),'base64')),
  'Recovery object mismatch','SO06 wrong ciphertext cannot mark the snapshot verified');
reset role;
select t.ok(:'scoped'::boolean and :'duplicate'::jsonb @> '{"skipped":true}'
  and (select count(*)=1 and bool_and(verified_at is null) from app.recovery_point)
  and :'prepared'::jsonb->>'path' ~ '^v1/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]+[.]pgp$',
  'SO07 snapshots omit restricted tables, remain unverified after a mismatch and skip duplicate requests');
set local role service_role;
select public.verify_staging_snapshot((:'prepared'::jsonb->>'id')::uuid,:'prepared'::jsonb->>'cipher') as restored \gset
select public.prepare_staging_snapshot() as after_verify \gset
reset role;
select t.ok(:'restored'::jsonb @> '{"verified":true}' and :'after_verify'::jsonb @> '{"skipped":true}'
  and (:'restored'::jsonb->>'records')::int>0
  and (:'restored'::jsonb->>'relations')::int=cardinality(app.snapshot_relations())
  and (select count(*)=1 and bool_and(verified_at is not null) from app.recovery_point)
  and (select count(*)=:versions_before from public.publication_version)
  and (select count(*)=:outbox_before from public.outbox)
  and not exists(select from pg_class where relnamespace=pg_my_temp_schema() and relname like 'drill_%'),
  'SO08 typed restore matches the snapshot without modifying live rows or keeping temp copies');
select encode(extensions.pgp_sym_encrypt(jsonb_set(app.snapshot_data(),'{data,public.cycle,0,id}',
  '"invalid-id"'::jsonb)::text,app.snapshot_key()),'base64') as malformed \gset
insert into app.recovery_point(object_name,cipher_hash,bytes,records,relations)
  values ('fixture-malformed',sha256(decode(:'malformed','base64')),octet_length(decode(:'malformed','base64')),0,0)
  returning id as malformed_id \gset
set local role service_role;
select t.refused(format('select public.verify_staging_snapshot(%L,%L)',:'malformed_id',:'malformed'),
  'invalid input syntax for type uuid','SO08a valid ciphertext with a malformed typed row is refused');
reset role;
delete from app.recovery_point where id=:'malformed_id';

-- A 20-minute first-attempt failure can retry and a verified copy suppresses another run.
update app.recovery_point set created_at=now()-interval '20 minutes',verified_at=null;
set local role service_role;
select public.prepare_staging_snapshot() as retried \gset
select public.verify_staging_snapshot((:'retried'::jsonb->>'id')::uuid,:'retried'::jsonb->>'cipher') as retry_drill \gset
reset role;
select t.ok(:'retry_drill'::jsonb @> '{"verified":true}' and (select count(*)=2 from app.recovery_point),
  'SO09 an abandoned snapshot can be retried and restored');
insert into app.recovery_point(created_at,verified_at,object_name,cipher_hash,bytes,records,relations)
values (now()-interval '31 days',now()-interval '31 days','fixture-newer',decode('00','hex'),1,0,0),
       (now()-interval '32 days',now()-interval '32 days','fixture-older',decode('00','hex'),1,0,0);
select t.ok(public.expired_staging_snapshots()='["fixture-older"]'::jsonb,'SO10 pruning preserves the two latest verified copies');
select public.forget_staging_snapshots(array['fixture-older','fixture-newer']);
select t.ok(not exists(select from app.recovery_point where object_name='fixture-older')
  and exists(select from app.recovery_point where object_name='fixture-newer'),'SO11 only eligible removed files lose recovery metadata');

select app.refresh_staging_operations();
select app.refresh_staging_operations();
select t.ok(not public.ops_heartbeat()
  and (select count(*)=1 from app.operation_incident where code='dispatch' and resolved_at is null)
  and (select count(*)=1 from app.operation_incident where code='schedule' and resolved_at is null)
  and app.daily_ops_items() @> '[{"queue":"daily","kind":"service"}]',
  'SO12 unconfirmed dispatch and absent schedules degrade health and open incidents only once');
select t.ok(exists(select from app.operation_incident where code='backup' and resolved_at is null),
  'SO12a a local drill alone does not resolve missing offsite recovery');
select t.refused('select public.prepare_staging_offsite(null)','Offsite signing unavailable',
  'SO12b no fallback to the encryption key when the signing key is missing');
insert into vault.fixture_secrets values ('grantbase_staging_recovery_token',repeat('ab',32));
set local role service_role;
select public.prepare_staging_offsite((:'retried'::jsonb->>'id')::uuid) as offer \gset
select public.prepare_staging_offsite(null) as second_pass \gset
select public.confirm_staging_offsite((:'offer'::jsonb->>'id')::uuid,(:'offer'::jsonb->>'issued')::bigint,
  :'offer'::jsonb->>'signature') as wrong_direction \gset
reset role;
select t.ok(:'offer'::jsonb=:'second_pass'::jsonb and not :'wrong_direction'::boolean
  and :'offer'::jsonb->>'path'=:'retried'::jsonb->>'path'
  and :'offer'::jsonb->>'sha256'=encode(sha256(decode(:'retried'::jsonb->>'cipher','base64')),'hex')
  and not exists(select from app.recovery_point where offsite_verified_at is not null),
  'SO12c retries sign the same verified archive and an upload signature cannot certify a readback');
select encode(extensions.hmac(convert_to(concat_ws('|','grantbase-staging-v1','readback',
  :'offer'::jsonb->>'path',:'offer'::jsonb->>'sha256',:'offer'::jsonb->>'bytes',
  :'offer'::jsonb->>'created',:'offer'::jsonb->>'issued'),'UTF8'),decode(repeat('ab',32),'hex'),'sha256'),'hex')
  as receipt \gset
set local role service_role;
select public.confirm_staging_offsite((:'offer'::jsonb->>'id')::uuid,(:'offer'::jsonb->>'issued')::bigint,
  :'receipt') as acknowledged \gset
select public.prepare_staging_offsite(null) as complete \gset
reset role;
select t.ok(:'acknowledged'::boolean and :'complete'::jsonb='{"skipped":true}'::jsonb
  and (select count(*)=1 from app.recovery_point where offsite_verified_at is not null),
  'SO12d only a signed matching receipt marks a copy verified and suppresses another upload');
insert into cron.job(jobid,jobname,active) select row_number() over(order by name),name,true from cron.jobs;
insert into cron.job_run_details(end_time,jobid,status)
  select now(),jobid,'succeeded' from cron.job where jobname in ('dispatch','expire-cycles');
update public.outbox set status='sent' where status in ('dead','pending','sending');
insert into app.hack_club_snapshot(leads) values ('[]');
insert into app.link_check(cycle_id,version_id,claimed_at,checked_at,outcome)
  select cycle_id,version_id,now(),now(),'matched' from app.link_targets;
select app.capture_daily_review();
select app.probe_staging();
insert into net._http_response
select request_id,200,false,null,jsonb_build_object('count',(select count(*) from public.v_public_cycle),
  'built_at',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text from app.staging_probe;
insert into net._http_response values (:dispatch_req,200,false,null,'{"buildsEnabled":true,"failed":0}');
select app.refresh_staging_operations();
set local role service_role;
select public.ops_heartbeat() as heartbeat \gset
reset role;
select t.ok(:'heartbeat'::boolean and not exists(select from app.operation_incident where resolved_at is null)
  and exists(select from app.operation_incident where code='dispatch' and resolved_at is not null),
  'SO13 verified upstream work resolves incidents and restores the heartbeat');

-- Model the release installer marker without its explicit commit inside this fixture.
create function app.check_staging_release() returns bigint language sql as $$ select null::bigint $$;
insert into cron.job values (-1,'staging-release',false);
select app.refresh_staging_operations();
select t.ok(not public.ops_heartbeat() and exists(select from app.operation_incident
  where code='schedule' and resolved_at is null),'SO13a an installed but disabled release schedule degrades health');
update cron.job set active=true where jobname='staging-release';

\ir ../staging-reminder-delivery.sql
\ir ../staging-digest-delivery.sql
update cron.job set active=false where jobname='weekly-digest';
select app.refresh_staging_operations();
select t.ok(public.ops_heartbeat(),'SO13b a deliberate digest pause does not degrade schedule health');
update app.staging_mail_controls set digest_enabled=true where singleton;
select app.refresh_staging_operations();
select t.ok(not public.ops_heartbeat() and exists(select from app.operation_incident
  where code='schedule' and resolved_at is null),'SO13c enabled digest delivery requires an active weekly schedule');
update cron.job set active=true where jobname='weekly-digest';
select app.refresh_staging_operations();
select t.ok(public.ops_heartbeat(),'SO13d weekly-only delivery requires no daily schedule');

\ir ../staging-daily-digest.sql
select app.refresh_staging_operations();
select t.ok(not public.ops_heartbeat() and exists(select from app.operation_incident
  where code='schedule' and resolved_at is null),'SO13e enabled daily delivery requires an active daily schedule');
insert into cron.job values (-2,'staging-daily-digest',true);
select app.refresh_staging_operations();
select t.ok(public.ops_heartbeat() and not exists(select from app.operation_incident
  where code='schedule' and resolved_at is null),'SO13f restoring the schedules resolves the incident');

update app.operation_health set checked_at=now()-interval '13 minutes';
select t.ok(not public.ops_heartbeat() and app.daily_ops_items() @> '[{"kind":"monitoring"}]',
  'SO14 a stale health row fails the heartbeat and appears in daily operations');
rollback;
