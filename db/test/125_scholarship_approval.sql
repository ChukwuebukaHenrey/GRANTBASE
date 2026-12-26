-- Offline only. No Telegram/network calls, all rows roll back.
begin;
reset role;
select set_config('request.jwt.claims','',true);
select t.ok(not has_function_privilege('authenticated','public.ingest_scholarship(uuid,jsonb)','execute')
  and not has_function_privilege('anon','public.scholarship_sources()','execute')
  and not has_function_privilege('authenticated','public.decide_scholarship(uuid,text,text,text,text)','execute')
  and not has_function_privilege('service_role','app.publish_approved_cycle(uuid,uuid)','execute')
  and not has_function_privilege('service_role','app.bind_scholarship_admin(text,uuid)','execute')
  and not has_table_privilege('service_role','app.scholarship_candidate','update'),'SA01 private approval surface');
do $$ begin
  begin
    perform app.bind_scholarship_admin(repeat('a',64),'00000000-0000-0000-0000-0000000000e1');
    raise exception 'Editor binding was allowed';
  exception when insufficient_privilege then
    if sqlerrm<>'An existing admin is required' then raise; end if;
  end;
end $$;
select app.bind_scholarship_admin(repeat('a',64),'00000000-0000-0000-0000-0000000000a1');
select t.ok(app.scholarship_admin_active(repeat('a',64)) and not app.scholarship_admin_active(repeat('c',64)),'SA02 only bound admin active');
insert into public.organisation(name,official_domain,verified_at)
  values ('Example University','learn.example.org',now()) returning id as org \gset
insert into public.source(name,organisation_id,url,kind,is_primary,permission_status,permission_basis,permission_note)
  values ('Scholarship page',:'org','https://learn.example.org/scholarship','official_page',true,'allowed','written_permission','Owner permission fixture') returning id as src \gset
select t.ok(not exists(select from public.scholarship_sources() where id=:'src'),'SA03 never poll manual pages');
select app.enable_scholarship_page(:'src');
select t.ok(exists(select from public.scholarship_sources() where id=:'src' and domain='learn.example.org'),'SA04 owner can opt in one authorised page');
select jsonb_build_object('url','https://learn.example.org/scholarship','title','Nigeria Scholarship '||repeat('X',140),'organiser','Example University',
  'eligibility','Open to Nigerian students in all fields of study.','funding','Full tuition and a monthly stipend.',
  'deadline_on',current_date+45,'fee_required',false,'confidence','high','flags','[]'::jsonb,
  'quotes',jsonb_build_object('eligibility','Open to Nigerian students in all fields of study.','funding','Full tuition and a monthly stipend.',
    'deadline','Application deadline: '||(current_date+45),'fee','No application fee.')) as doc \gset
select t.ok(app.scholarship_ready(:'doc','Example University') and
  app.scholarship_ready(jsonb_set(:'doc','{quotes,deadline}',to_jsonb(to_char(current_date+45,'FMDD FMMonth YYYY'))),'Example University'),'SA05 ISO and English quoted deadline');
select t.ok(not app.scholarship_ready(:'doc'::jsonb||patch,'Example University'),'SA06 reject uncertain facts '||n)
from (values(1,'{"fee_required":null}'::jsonb),(2,'{"fee_required":true}'),(3,'{"flags":["uncertain"]}'),
  (4,'{"deadline_on":"2999-02-30"}'),(5,'{"deadline_on":"2998-01-01"}'),(6,'{"quotes":{}}'),
  (7,'{"eligibility":"All applicants except Nigeria"}'),(8,'{"organiser":"The wrong organisation"}'),
  (9,'{"funding":"Funding not stated"}')) t(n,patch);
set local role service_role;
select t.ok(public.ingest_scholarship(:'src',:'doc'::jsonb||'{"url":"https://other.example.org/apply"}')='denied','SA07 no off-domain publication');
select t.ok(public.ingest_scholarship(:'src',:'doc')='pending','SA08 an eligible candidate queues');
select t.ok(public.ingest_scholarship(:'src',:'doc')='duplicate','SA09 retries do not duplicate cards');
reset role;
update app.scholarship_candidate set nonce_hash=repeat('b',64) where source_id=:'src' returning id as candidate \gset
select t.ok(public.decide_scholarship(:'candidate',repeat('b',64),repeat('d',64),'approve',null)->>'status'='denied'
 and public.decide_scholarship(:'candidate',repeat('d',64),repeat('a',64),'approve',null)->>'status'='denied'
 and public.decide_scholarship(:'candidate',repeat('b',64),repeat('a',64),'reject','bad')->>'status'='denied','SA10 chat, nonce, reason independently bound');
update public.staff set role='editor' where user_id='00000000-0000-0000-0000-0000000000a1';
select t.ok(public.decide_scholarship(:'candidate',repeat('b',64),repeat('a',64),'approve',null)->>'status'='denied','SA11 revoked staff cannot approve');
update public.staff set role='admin' where user_id='00000000-0000-0000-0000-0000000000a1';
delete from public.outbox where channel='build';
set local role service_role;
select public.decide_scholarship(:'candidate',repeat('b',64),repeat('a',64),'approve',null) as accepted \gset
select t.ok(:'accepted'::jsonb->>'status'='published' and auth.uid() is null,'SA12 real publication through owner binding without a user session');
select t.ok(public.decide_scholarship(:'candidate',repeat('b',64),repeat('a',64),'reject','other')->>'status'='already_decided','SA13 decisions cannot replay');
reset role;
select t.ok(count(*)=1 and bool_and(v.approved_by='00000000-0000-0000-0000-0000000000a1'
  and :'accepted'::jsonb->>'path'='/p/'||(v.snapshot->>'programme_slug')||'/'||v.cycle_id
  and length(v.snapshot->>'programme_slug')<=80
  and jsonb_array_length(v.snapshot->'evidence')=4 and v.build_status='pending'),'SA14 four citations, admin attribution, cycle URL')
from public.publication_version v where v.cycle_id=(:'accepted'::jsonb->>'cycle_id')::uuid;
select t.ok(exists(select from public.v_public_cycle where cycle_id=(:'accepted'::jsonb->>'cycle_id')::uuid)
  and (select count(*)=1 from public.outbox where channel='build' and status='pending'
       and payload->>'reason'='publish '||(:'accepted'::jsonb->>'cycle_id')),'SA15 visible with a queued rebuild');

-- The admin-approved RSS feed may add an intake only on the verified host.
select t.as_user('authenticated','00000000-0000-0000-0000-0000000000a1');
select public.approve_source_feed('Official feed','https://learn.example.org/rss','partner_agreement','Permission fixture') as feed \gset
reset role;
select t.ok(not exists(select from public.scholarship_sources() where id=:'feed'),'SA16 feed alone cannot supply primary evidence');
update public.source set is_primary=true,organisation_id=:'org' where id=:'feed';
select t.ok(exists(select from public.scholarship_sources() where id=:'feed'),'SA17 eligible official feed');
select set_config('request.jwt.claims','',true);
select (:'doc'::jsonb||'{"url":"https://learn.example.org/extra","fee_required":null}') as unclear \gset
select t.ok(public.ingest_scholarship(:'feed',:'unclear')='review','SA18 ambiguous fee requires review');
select t.ok(public.ingest_scholarship(:'feed',:'unclear')='duplicate','SA19 a review candidate does not churn');
update app.scholarship_candidate set nonce_hash=repeat('b',64) where source_id=:'feed' returning id as card \gset
select t.ok(public.decide_scholarship(:'card',repeat('b',64),repeat('a',64),'approve',null)->>'status'='review','SA20 no approval of uncertain data');
select t.ok(public.decide_scholarship(:'card',repeat('b',64),repeat('a',64),'reject','incorrect')->>'status'='rejected','SA21 reject');
select t.ok((select reason='incorrect' and nonce_hash is null from app.scholarship_candidate where id=:'card')
  and public.ingest_scholarship(:'feed',:'unclear'::jsonb||'{"url":"https://learn.example.org/extra/?utm_source=feed","fee_required":false}')='duplicate',
  'SA22 retained rejection survives tracking parameters and re-extraction');
select (:'doc'::jsonb||'{"url":"https://learn.example.org/second"}') as second \gset
select t.ok(public.ingest_scholarship(:'feed',:'second')='pending','SA23 fresh second card');
update app.scholarship_candidate set nonce_hash=repeat('b',64) where source_id=:'feed' and status='pending' returning id as second_id \gset
select t.ok(public.ingest_scholarship(:'feed',:'second'::jsonb||'{"title":"New scholarship title"}')='pending','SA24 changed facts require a new card');
select t.ok((select status='stale' and nonce_hash is null from app.scholarship_candidate where id=:'second_id')
  and public.decide_scholarship(:'second_id',repeat('b',64),repeat('a',64),'approve',null)->>'status'='already_decided','SA25 superseded card cannot approve');
update app.scholarship_candidate set nonce_hash=repeat('b',64),created_at=now()-interval '25 hours'
  where source_id=:'feed' and status='pending' returning id as late \gset
select t.ok(public.decide_scholarship(:'late',repeat('b',64),repeat('a',64),'approve',null)->>'status'='stale','SA26 expired approvals fail');
select t.ok(public.ingest_scholarship(:'feed',:'second')='pending','SA27 a fresh recheck can supersede an expired card');
update app.scholarship_candidate set nonce_hash=repeat('b',64) where source_id=:'feed' and status='pending' returning id as paused \gset
-- Risk can be inherited from another intake's apply_url even though its
-- official_url is different. The manual path must leave no draft residue.
insert into public.cycle(programme_id,label,official_url,apply_url,risk_score)
  select programme_id,'Earlier risky intake','https://learn.example.org/older','https://learn.example.org/risky',60
  from public.cycle where id=(:'accepted'::jsonb->>'cycle_id')::uuid;
select count(*) as before_risk from public.programme \gset
select t.ok(public.ingest_scholarship(:'feed',:'doc'::jsonb||'{"url":"https://learn.example.org/risky"}')='pending',
  'SA27a fresh application requires a risk check');
update app.scholarship_candidate set nonce_hash=repeat('b',64) where source_id=:'feed'
  and candidate->>'url'='https://learn.example.org/risky' returning id as risky \gset
select t.ok(public.decide_scholarship(:'risky',repeat('b',64),repeat('a',64),'approve',null)->>'status'='review',
  'SA27b inherited risk forces manual review');
select t.ok((select count(*)=:before_risk from public.programme)
  and not exists(select from public.cycle where official_url='https://learn.example.org/risky')
  and (select status='review' from app.scholarship_candidate where id=:'risky'),
  'SA27c risk gate rolls back the entire draft');
update public.source_feed set enabled=false where source_id=:'feed';
select t.ok(public.decide_scholarship(:'paused',repeat('b',64),repeat('a',64),'approve',null)->>'status'='stale'
  and public.ingest_scholarship(:'feed',:'second')='denied','SA28 paused feeds stop ingest and invalidate pending approvals');
update public.source set permission_status='restricted' where id=:'src';
update public.source set permission_status='allowed' where id=:'src';
select t.ok(not exists(select from public.scholarship_sources() where id=:'src'),'SA29 permission toggles cannot restore a page approval');
rollback;
