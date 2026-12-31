-- A private note can block a new release but must never change a listing,
-- create an approval, dispatch a message or leak into student-facing data.
begin;
select t.as_owner();
select repeat('a',64) as admin, repeat('b',64) as other, extract(epoch from now())::bigint as stamp \gset
select app.bind_scholarship_admin(:'admin',t.u8('a1'));
select t.ok(not exists(
  select from unnest(array['anon','authenticated','service_role']) role_name
  where has_table_privilege(role_name,'app.listing_feedback','select,insert,update,delete')
    or has_table_privilege(role_name,'app.feedback_notice','select,insert,update,delete')
    or has_function_privilege(role_name,'app.feedback_cards(uuid)','execute')
    or has_function_privilege(role_name,'app.install_feedback_notices()','execute')
    or exists(select from pg_proc where pronamespace='public'::regnamespace and proname in
      ('save_listing_feedback','listing_feedback_targets','listing_feedback_queue','resolve_listing_feedback')
      and has_function_privilege(role_name,oid,'execute') is distinct from (role_name='service_role'))
), 'FB01 only the service can reach the paired owner RPCs and no API role can query the tables');
select t.mk8(n,now()+interval '1 month') from generate_series(14001,14013) n;
update public.programme set name='Matching title' where slug in ('lifecycle-prog-14001','lifecycle-prog-14002');
select app.prepare_cycle_review(t.c8(n))->>'id' from generate_series(14001,14011) n;
update app.cycle_review set nonce_hash=app.sha256_hex(cycle_id::text) where cycle_id<>t.c8(14011);
select id as rid,nonce_hash as nonce from app.cycle_review where cycle_id=t.c8(14001) \gset
select t.ok(public.listing_feedback_targets(:'admin')->>'total'='10'
  and public.save_listing_feedback(:'admin',1,:stamp,'No card','other',null,t.c8(14011))->>'status'='unavailable'
  and public.save_listing_feedback(:'admin',2,:stamp,'No card','other',null,t.c8(14012))->>'status'='unavailable',
  'FB02 never delivered reviews and unrelated drafts are omitted');
select t.ok(public.listing_feedback_targets(:'other')->>'status'='forbidden'
  and public.listing_feedback_queue(:'other')->>'status'='forbidden'
  and public.save_listing_feedback(:'other',3,:stamp,'Unknown sender','other',null,t.c8(14001))->>'status'='forbidden'
  and public.save_listing_feedback(:'admin',4,:stamp,'Wrong card','other',null,null,:'rid',repeat('0',64))->>'status'='unavailable'
  and public.save_listing_feedback(:'admin',5,:stamp,'Wrong card','other',null,t.c8(14001),:'rid',:'nonce')->>'status'='invalid',
  'FB03 owner binding, nonce and single-target checks');
select t.ok(public.save_listing_feedback(:'admin',6,:stamp,'Duplicate title','other',p_title=>'Matching title')->>'status'='unavailable'
  and public.save_listing_feedback(:'admin',7,:stamp,'Wrong site','other',p_title=>'Matching title',
        p_official_url=>'https://lifecycle.example.org/p14003')->>'status'='unavailable',
  'FB04 ambiguous title or inconsistent URL cannot attach to a guessed listing');
select t.ok((select bool_and(public.save_listing_feedback(:'admin',8,:stamp,msg,'other',null,t.c8(14001))->>'status'='invalid')
    from unnest(array[' ',E'\n\t',null,repeat('x',801),'owner@example.org','?token=do-not-keep','08012345678',U&'Hidden\202Eword']) msg)
  and public.save_listing_feedback(:'admin',9,:stamp+61,'Future','other',null,t.c8(14001))->>'status'='invalid'
  and public.save_listing_feedback(:'admin',10,:stamp-86401,'Old','other',null,t.c8(14001))->>'status'='invalid'
  and public.save_listing_feedback(:'admin',11,:stamp,'Bad type','placement','unknown-type',t.c8(14001))->>'status'='invalid'
  and public.save_listing_feedback(:'admin',12,:stamp,'Bad topic','unknown',null,t.c8(14001))->>'status'='invalid'
  and not exists(select from app.listing_feedback),'FB05 blanks, oversized input, private values, unsupported types and stale updates refused');

delete from public.outbox where channel='build';
select app.prepare_review_steps(:'rid','{
  "summary":"Study engineering.","watchOut":"Check fees first.","route":"Student portal",
  "steps":[
    {"source":"Official page","text":"Check eligibility.","url":"https://lifecycle.example.org/p14001"},
    {"source":"Official page","text":"Submit the form.","url":"https://lifecycle.example.org/p14001"}
  ]}');
select public.decide_cycle_review(:'admin',:'rid','approve',:'nonce') as result \gset
select t.ok(:'result'::jsonb->>'status'='approved','FB06 positive control accepts a valid approval');
select public.save_listing_feedback(:'admin',13,:stamp,E' Offered\nunder grants. ','placement','grant',null,:'rid',:'nonce') as saved \gset
select (:'saved'::jsonb->>'id') as fid \gset
select t.ok(:'saved'::jsonb @> '{"status":"saved","topic":"placement","suggested_type":"grant","open_count":1}'
  and public.save_listing_feedback(:'admin',13,:stamp,'Different target','broken',null,t.c8(14002))=
    (:'saved'::jsonb||'{"status":"replay"}')
  and (select count(*)=1 from app.listing_feedback),
  'FB07 replay returns the original receipt without duplicating or moving the note');
select t.ok(public.listing_feedback_targets(:'admin',0,t.c8(14001))#>'{items,0}' @> '{"open_count":1,"topic":"placement","suggested_type":"grant"}'
  and public.listing_feedback_queue(:'admin',0,t.c8(14001))#>'{items,0}' @>
    '{"note":"Offered under grants.","current_type":"scholarship","cycle_status":"draft","slug":"lifecycle-prog-14001"}'
  and public.listing_feedback_queue(:'admin',0,t.c8(14002))->>'total'='0',
  'FB08 private issue has the original category, proposal and normalized text on only the intended cycle');
select t.ok(public.decide_cycle_review(:'admin',:'rid','verify_steps',:'nonce') @>
  '{"status":"blocked","reason":"GB082 Resolve open feedback in /feedback before publishing."}',
  'FB09 unresolved issue pauses verification with actionable guidance');
select t.ok((select status='approved' from app.cycle_review where id=:'rid')
  and not exists(select from public.publication_version where cycle_id=t.c8(14001))
  and not exists(select from public.outbox where channel='build')
  and not app.cycle_is_public(t.c8(14001)), 'FB10 blocked verification leaves no approval mutation, public version or rebuild');
select t.ok(public.resolve_listing_feedback(:'other',:'fid')->>'status'='forbidden'
  and public.resolve_listing_feedback(:'admin',gen_random_uuid())->>'status'='unavailable',
  'FB11 wrong chat and unknown note cannot resolve');
select t.ok(public.resolve_listing_feedback(:'admin',:'fid') @> '{"status":"resolved","open_count":0}'
  and public.resolve_listing_feedback(:'admin',:'fid')->>'status'='resolved'
  and public.listing_feedback_queue(:'admin')->>'total'='0'
  and not app.cycle_is_public(t.c8(14001)), 'FB12 resolution is idempotent and does not publish');
select t.ok(public.decide_cycle_review(:'admin',:'rid','verify_steps',:'nonce')->>'status'='published',
  'FB13 fresh final tap required to publish');
select doc as snapshot from public.v_public_cycle where cycle_id=t.c8(14001) \gset
select t.ok(public.save_listing_feedback(:'admin',14,:stamp,'Broken registration button','broken',p_title=>'Matching title',
    p_official_url=>'https://lifecycle.example.org/p14001')->>'cycle_id'=t.c8(14001)::text
  and public.save_listing_feedback(:'admin',15,:stamp,'Other application','details',p_title=>'Lifecycle Programme 14003')->>'cycle_id'=t.c8(14003)::text,
  'FB14 exact official URL disambiguates older cards, unique title alone is sufficient');
select t.ok((select doc=:'snapshot'::jsonb and doc->>'type'='scholarship' and doc::text not like '%Offered under grants%'
    from public.v_public_cycle where cycle_id=t.c8(14001))
  and (select status='published' from app.cycle_review where id=:'rid'),
  'FB15 a verified listing remains visible and unchanged, private feedback never enters its snapshot');
select public.decide_cycle_review(:'admin',id,'reject',nonce_hash) from app.cycle_review where cycle_id=t.c8(14002);
select t.ok(public.save_listing_feedback(:'admin',16,:stamp,'Registration ended','closed',null,t.c8(14002))->>'status'='saved'
  and (select status='rejected' from app.cycle_review where cycle_id=t.c8(14002)),
  'FB16 feedback on a rejection cannot reverse the decision');
select t.ok(public.save_listing_feedback(:'admin',17,:stamp,repeat('x',800),'other',null,t.c8(14002))->>'open_count'='2'
  and jsonb_array_length(public.listing_feedback_queue(:'admin')->'items')=3
  and jsonb_array_length(public.listing_feedback_queue(:'admin',3)->'items')=1,
  'FB17 full-length note accepted, queue is paginated');

-- Test the upgrade path, direct delivery and later removal of temporary jobs.
create table app.scholarship_job(target uuid,kind text,attempts int,failed boolean,finished_at timestamptz);
insert into app.scholarship_job values(t.c8(14012),'live_notice',1,false,now()),(t.c8(14013),'live_notice',1,true,now());
select app.install_feedback_notices();
select app.install_feedback_notices();
select t.ok(public.listing_feedback_targets(:'admin')->>'total'='11'
  and jsonb_array_length(public.listing_feedback_targets(:'admin',10)->'items')=1
  and public.listing_feedback_targets(:'admin',0,t.c8(14013))->>'total'='0',
  'FB18 upgrade backfills only confirmed receipts and is repeatable');
insert into app.scholarship_job values(t.c8(14013),'live_notice',1,false,null);
update app.scholarship_job set finished_at=now() where finished_at is null;
insert into app.scholarship_job select id,'review',1,false,null from app.cycle_review where cycle_id=t.c8(14003);
update app.scholarship_job set finished_at=now() where finished_at is null;
update app.cycle_review set status='stale',nonce_hash=null,decided_at=now() where cycle_id=t.c8(14003);
delete from app.scholarship_job;
select t.ok(public.listing_feedback_targets(:'admin')->>'total'='12'
  and public.save_listing_feedback(:'admin',18,:stamp,'Site is down','broken',null,t.c8(14013))->>'status'='saved',
  'FB19 delivered notices and stale cards remain addressable after log pruning');
update app.listing_feedback set resolved_at=now()-interval '31 days' where id=:'fid';
select public.save_listing_feedback(:'admin',19,:stamp,'Check the terms','details',null,t.c8(14003));
select t.ok(not exists(select from app.listing_feedback where id=:'fid')
  and public.listing_feedback_queue(:'admin')->>'total'='6', 'FB20 resolved notes age out without losing pending work');
update public.staff set role='editor' where user_id=t.u8('a1');
select t.ok(public.listing_feedback_queue(:'admin')->>'status'='forbidden'
  and public.save_listing_feedback(:'admin',20,:stamp,'After revocation','other',null,t.c8(14001))->>'status'='forbidden',
  'FB21 removing admin privileges stops both reads and writes');
rollback;
