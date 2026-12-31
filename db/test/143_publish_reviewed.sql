-- Both entry points must publish the prepared revision only once. Failed
-- decisions must leave the approval, evidence, organisation and build queue alone.
begin;
select t.as_owner();
select t.ok(not exists(select from unnest(array['anon','authenticated','service_role']) role_name
  where has_function_privilege(role_name,'public.publish_reviewed_listing(uuid,text)','execute')
      is distinct from (role_name='authenticated')
    or has_function_privilege(role_name,'public.decide_cycle_review(text,uuid,text,text)','execute')
      is distinct from (role_name='service_role')
    or has_function_privilege(role_name,'app.decide_bound_cycle_review(uuid,uuid,text,text,uuid,text)','execute')),
  'PR01 client roles can only call their designated entry point');

select app.bind_scholarship_admin(repeat('a',64),t.u8('a1'));
select t.mk8(n,now()+interval '30 days') from generate_series(14301,14313) n;
update public.cycle set status='in_review' where id=t.c8(14302);
update public.organisation set verified_at=null,verified_by=null where id=t.u8('0a');
update public.cycle set deadline_at=null,open_when_checked=true where id=t.c8(14312);
insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at)
values(t.c8(14312),'open_status','https://lifecycle.example.org/p14312',
  'Registration is open for this intake.',now()-interval '8 days');

create function t.prepare143(n int) returns boolean language plpgsql as $$
declare card jsonb:=app.prepare_cycle_review(t.c8(n)); rid uuid:=(card->>'id')::uuid;
begin
  if rid is null then return false; end if;
  if n<>14305 then update app.cycle_review set nonce_hash=app.sha256_hex('test-'||n) where id=rid; end if;
  if n=14304 then return true; end if;
  return app.prepare_review_steps(rid,jsonb_build_object(
    'summary','Prepare for the programme.','route','Official portal','watchOut','Check the conditions.',
    'steps',jsonb_build_array(
      jsonb_build_object('text','Read the notice.','source','Official page','url',card->>'official_url'),
      jsonb_build_object('text','Submit the form.','source','Official page','url',card->>'official_url')),
    'documents',jsonb_build_array(
      jsonb_build_object('text','Gather your records.','source','Official page','url',card->>'official_url'))));
end $$;
create function t.tap143(n int, action text, pass_nonce boolean default true) returns jsonb language plpgsql as $$
declare rid uuid; nonce text; result jsonb;
begin
  select id,nonce_hash into rid,nonce from app.cycle_review where cycle_id=t.c8(n);
  perform t.as_user('service_role',null);
  result:=public.decide_cycle_review(repeat('a',64),rid,action,case when pass_nonce then nonce else repeat('a',64) end);
  perform t.as_owner();
  return result;
end $$;
create function t.web143(n int, revision text default null, who text default 'a1') returns jsonb language plpgsql as $$
declare result jsonb;
begin
  perform t.as_user('authenticated',t.u8(who));
  result:=public.publish_reviewed_listing(t.c8(n),coalesce(revision,public.load_editor_draft(t.c8(n))->>'revision'));
  perform t.as_owner();
  return result;
end $$;

select t.ok(bool_and(t.prepare143(n)), 'PR02 prepared reviews include an in-review draft')
  from generate_series(14301,14313) n;
select t.ok(t.tap143(14301,'verify_steps')->>'status'='blocked'
  and t.tap143(14301,'publish_now',false)->>'status'='forbidden'
  and not exists(select from public.publication_version where cycle_id=t.c8(14301)),
  'PR03 legacy confirmation cannot publish pending and the new action needs the exact nonce');
select t.tap143(14301,'publish_now') as telegram \gset
select t.ok(:'telegram'::jsonb->>'status'='published'
  and t.tap143(14301,'publish_now')=:'telegram'::jsonb
  and (select count(*)=1 from public.publication_version where cycle_id=t.c8(14301)),
  'PR04 pending Telegram publication and replay produce exactly one version');
select t.tap143(14303,'approve');
select t.ok(t.tap143(14303,'publish_now')->>'status'='published',
  'PR05 an already-approved Telegram card can use the new action');

select t.as_user('authenticated',t.u8('a1'));
select public.load_editor_draft(t.c8(14302))->>'revision' as saved \gset
select t.as_owner();
update public.staff set role='admin' where user_id=t.u8('e2');
select t.ok(t.web143(14302,:'saved','e1')->>'status'='forbidden'
  and t.web143(14302,:'saved','e2')->>'status'='forbidden',
  'PR06 editor and unpaired admin cannot release the prepared review');
select t.web143(14302,:'saved') as editor \gset
select t.ok(:'editor'::jsonb->>'status'='published'
  and :'editor'::jsonb-array['status','title','official_url','slug','cycle_id','version_id']='{}'
  and t.web143(14302,:'saved')->>'status'='stale'
  and t.tap143(14302,'publish_now')=:'editor'::jsonb
  and (select count(*)=1 and bool_and(v.snapshot->'application_guide'=s.application_guide
       and v.snapshot_hash=app.sha256_hex(v.snapshot::text) and v.approved_by=t.u8('a1'))
     from public.publication_version v join app.cycle_review r on r.version_id=v.id
     join app.review_steps s on s.review_id=r.id where v.cycle_id=t.c8(14302)),
  'PR07 editor and Telegram share the exact public version and a minimal receipt');

select t.ok(t.web143(14304)->>'status'='blocked'
  and t.tap143(14304,'publish_now')->>'status'='blocked'
  and t.web143(14305)->>'status'='blocked',
  'PR08 both entry points need a prepared guide and the editor needs an issued card');
update app.cycle_review set expires_at=clock_timestamp()-interval '1 second' where cycle_id in (t.c8(14306),t.c8(14307));
select t.ok(t.tap143(14306,'publish_now')->>'status'='stale'
  and t.web143(14307)->>'status'='stale',
  'PR09 both entry points respect card expiry');

select t.as_user('authenticated',t.u8('a1'));
select public.load_editor_draft(t.c8(14308))->>'revision' as old_draft \gset
select t.as_owner();
update public.cycle_evidence set quote='A revised deadline quote.' where cycle_id=t.c8(14308);
select t.ok(t.web143(14308,:'old_draft')->>'status'='stale'
  and t.web143(14308)->>'status'='stale',
  'PR10 neither an old editor revision nor a fresh editor revision can release outdated review text');
select t.tap143(14309,'reject');
select t.ok(t.tap143(14309,'publish_now')->>'status'='stale' and t.web143(14309)->>'status'='blocked',
  'PR11 a rejected review stays closed to publication');

select public.save_listing_feedback(repeat('a',64),14310,extract(epoch from now())::bigint,
  'Check the deadline','details',null,t.c8(14310))->>'id' as feedback \gset
select t.ok(t.web143(14310)->>'status'='blocked' and t.tap143(14310,'publish_now')->>'status'='blocked',
  'PR12 open feedback blocks both paths');
select t.ok((select status='pending' and approved_at is null from app.cycle_review where cycle_id=t.c8(14310))
  and not exists(select from public.publication_version where cycle_id=t.c8(14310)),
  'PR13 feedback does not partially approve the draft');
select public.resolve_listing_feedback(repeat('a',64),:'feedback');
select t.ok(t.web143(14310)->>'status'='published','PR14 the same valid card can publish after feedback resolution');

update public.staff set role='editor' where user_id=t.u8('a1');
select t.ok(t.web143(14311)->>'status'='forbidden' and t.tap143(14311,'publish_now')->>'status'='forbidden',
  'PR15 paired authority is revoked when the owner stops being an admin');
update public.staff set role='admin' where user_id=t.u8('a1');

-- Observe a refusal after the version and build handoff are written in the
-- subtransaction, so a passing test demonstrates rollback of all effects.
create function t.block143() returns trigger language plpgsql as $$
begin
  raise exception 'GB090 Synthetic refusal after publication.';
end $$;
create trigger block143 before update of status on app.cycle_review
  for each row when (new.cycle_id='00000000-0000-0008-0002-000000014312' and new.status='published')
  execute function t.block143();
delete from public.outbox where channel='build';
select t.ok(t.web143(14312)->>'status'='blocked','PR16 a publication-stage refusal is returned as blocked');
select t.ok((select status='pending' and approved_at is null from app.cycle_review where cycle_id=t.c8(14312))
  and (select retrieved_at=now()-interval '8 days' from public.cycle_evidence where cycle_id=t.c8(14312) and field='open_status')
  and not exists(select from public.publication_version where cycle_id=t.c8(14312))
  and not exists(select from public.outbox where channel='build')
  and not exists(select from app.review_steps where attaching),
  'PR17 version, build, timestamp, approval and attachment all roll back together');
-- Hold the publish statement past the review cutoff. The sequence is a
-- nontransactional witness that the version had been inserted before rollback.
create sequence t.waited143;
create function t.wait143() returns trigger language plpgsql as $$
begin
  perform nextval('t.waited143');
  perform pg_sleep_until((select expires_at from app.cycle_review where cycle_id=new.cycle_id)
    + interval '100 milliseconds');
  return new;
end $$;
create trigger wait143 after insert on public.publication_version
  for each row when (new.cycle_id='00000000-0000-0008-0002-000000014313') execute function t.wait143();
update app.cycle_review set expires_at=clock_timestamp()+interval '1 second' where cycle_id=t.c8(14313);
select t.ok(t.web143(14313)->>'status'='stale','PR18 a review expiring during publication is stale');
select t.ok((select is_called from t.waited143)
  and (select status='stale' and nonce_hash is null and approved_at is null from app.cycle_review where cycle_id=t.c8(14313))
  and not exists(select from public.publication_version where cycle_id=t.c8(14313))
  and not exists(select from public.outbox where channel='build'),
  'PR19 a late expiry rolls back an inserted version and build and invalidates the card');
rollback;
