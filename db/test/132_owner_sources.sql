-- Private chat grants on the local Supabase shim. No HTTP or real bot.
begin;
reset role;
select set_config('request.jwt.claims','',true);
select repeat('7',64) as owner, repeat('8',64) as other, repeat('a',64) as key,
  repeat('b',64) as policy,extract(epoch from now())::bigint as sent,
  'https://scholars.example.org/awards/science' as page,
  'https://scholars.example.org/terms' as terms \gset
select app.bind_scholarship_admin(:'owner','00000000-0000-0000-0000-0000000000a1');
select t.ok(not has_function_privilege('anon','public.queue_owner_links(text,bigint,bigint,text[])','execute')
  and not has_function_privilege('authenticated','public.bind_owner_page(text,uuid,uuid,uuid,text)','execute')
  and not has_function_privilege('service_role','app.take_telegram_intake(text,text,uuid)','execute')
  and not has_table_privilege('service_role','app.intake_work','select')
  and not has_table_privilege('anon','app.intake_scope','select'),'OS01 owner state is private');
select t.ok(public.queue_owner_links(:'other',500,:sent,array[:'page']) is null,'OS02 unbound chat denied');
select t.ok(not exists(select from unnest(array['http://bad.org/x','https://localhost/p','https://127.0.0.1/p',
  'https://devpost.com/test','https://campusfrance.org/test','https://bad.org/a/../ok',
  'https://bad.org/a%2fb','https://bad.org/u?token=x','https://bad.org/path#x','https://bad.org:8080/a']) url
  where app.intake_url(url)),'OS03 no credentials, private, blocked or noncanonical links');
select t.ok(app.intake_url(:'page'||'/funding-opportunities-for-students-in-science-and-engineering-2027')
  and not app.intake_url(:'page'||'/'||repeat('x',48))
  and not app.intake_url(:'page'||'/session/id') and not app.intake_url(:'page'||'/private/details')
  and not app.intake_url('https://www.worldphoto.org/news/notice'),'OS42 readable long headlines and restricted paths');
select t.ok(public.queue_owner_links(:'owner',501,:sent,array[:'page'])->>'status'='accepted','OS04 new page accepted privately');
select t.ok(public.queue_owner_links(:'owner',501,:sent,array[:'page'])->>'status'='retry_ack','OS05 replay without new work');
select public.acknowledge_telegram_intake(:'owner',501);
select public.take_telegram_intake(:'owner',:'key') as task \gset
select (:'task'::jsonb->>'id')::uuid as id,(:'task'::jsonb->>'lease')::uuid as lease,
  left(:'task'::jsonb->>'id',8) as ref \gset
select t.ok(:'task'::jsonb#>>'{payload,review,target}'=:'page' and not exists(
  select from public.source where url=:'page'),'OS06 no source opt-in or page request at paste');
select t.ok(public.hold_owner_link(:'owner',:'id',:'lease','{"kind":"prompt"}','Needs terms'),'OS07 source prompt');
select t.ok(not public.request_intake_terms(:'other',:'ref',502,'official',:'terms','Science Fund')
  and not public.request_intake_terms(:'owner',:'ref',502,'official','https://others.example.org/terms','Science Fund')
  and not public.request_intake_terms(:'owner',:'ref',502,'official',:'terms','Science Fund','my email')
  and not public.request_intake_terms(:'owner',:'ref',502,'other',:'terms','Science Fund'),'OS08 host and role bound');
select t.ok(public.request_intake_terms(:'owner',:'ref',502,'official',:'terms','Science Fund','ORG-42'),'OS09 request proof');
select public.take_telegram_intake(:'owner',:'key',:'id') as task \gset
select t.ok(public.hold_owner_link(:'owner',:'id',(:'task'::jsonb->>'lease')::uuid,
  jsonb_build_object('kind','rights','hash',:'policy'),'Confirm terms'),'OS10 policy review precedes grant');
select public.take_telegram_intake(:'owner',:'key',:'id') as notice \gset
select t.ok(public.finish_telegram_intake(:'owner',:'id',(:'notice'::jsonb->>'lease')::uuid,true,null),'OS11 proof card delivery');
select t.ok(public.decide_owner_link(:'owner',:'id',:'other','f')='denied'
  and public.decide_owner_link(:'other',:'id',:'key','s')='denied'
  and public.decide_owner_link(:'owner',:'id',:'key','a')='denied','OS12 decision type and nonce enforced');
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','f')='queued','OS13 grant folder');
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','f')='denied','OS14 no duplicate grant');
select public.take_telegram_intake(:'owner',:'key',:'id') as task \gset
select (:'task'::jsonb#>>'{payload,review,scope,id}')::uuid as approval,(:'task'::jsonb->>'lease')::uuid as lease \gset
select t.ok((select boundary='https://scholars.example.org/awards/' and agreement='ORG-42' and
  expires_at=approved_at+interval '30 days' from app.intake_scope where id=:'approval'),'OS15 named permission and expiry');
select t.ok((app.scope_for('https://scholars.example.org/awards/later',admin_id)).id=:'approval'
  and (app.scope_for('https://scholars.example.org/awards2/later',admin_id)).id is null
  and (app.scope_for('https://sub.scholars.example.org/awards/later',admin_id)).id is null,'OS16 segment and host bounds')
  from app.scholarship_admin;
select t.ok(public.bind_owner_page(:'owner',:'id',:'lease',:'approval',:'other') is null,'OS17 policy digest required');
select public.bind_owner_page(:'owner',:'id',:'lease',:'approval',:'policy') as bound \gset
select t.ok(:'bound'::jsonb->>'url'=:'page' and exists(select from public.source where url=:'page'
  and permission_basis='written_permission') and not exists(select from public.scholarship_sources() where url=:'page'),
  'OS18 new permission is restricted to chat intake');
savepoint before_expiry;
update app.intake_scope set approved_at=now()-interval '32 days',expires_at=now()-interval '2 days' where id=:'approval';
select t.ok(not exists(select from public.telegram_intake_sources() where url=:'page')
  and public.bind_owner_page(:'owner',:'id',:'lease',:'approval',:'policy') is null,'OS19 expiry removes access');
rollback to before_expiry;
select t.ok(not public.revoke_owner_scope(:'other',:'approval') and public.revoke_owner_scope(:'owner',:'approval'),
  'OS20 only the owner can revoke');
select t.ok(not exists(select from public.telegram_intake_sources() where url=:'page') and
  public.bind_owner_page(:'owner',:'id',:'lease',:'approval',:'policy') is null,'OS21 revocation stops existing reads');
rollback to before_expiry;
delete from public.staff where user_id='00000000-0000-0000-0000-0000000000a1';
select t.ok(not exists(select from public.telegram_intake_sources() where url=:'page')
  and exists(select from app.intake_scope where id=:'approval' and actor is null),
  'OS22 staff removal invalidates the scope without dropping its page association');
rollback to before_expiry;

-- A scoped guide and a separately registered exact page use the same checks
-- for facts, nonce and expiry. Only the scoped guide requires policy hashes.
select jsonb_build_object('parser','prose-v1','fingerprint',:'policy','url',:'page','original_url',:'page',
  'title','Science Fund Scholarship','kind','scholarship','organiser','Science Fund','confidence','high','flags','[]'::jsonb,
  'eligibility','Nigerian students in Physics','funding','a stipend','fee_required',false,
  'apply_url',:'page'||'/form','deadline_on',current_date+35,
  'profile',jsonb_build_object('fields','Physics','nationality','Nigeria','applicationCost','No application fee',
    'deadlineWAT',(current_date+35)::text||' · time not stated'),
  'quotes',jsonb_build_object('title','Science Fund Scholarship','organiser','Science Fund',
    'eligibility','Nigerian students may apply.','fields','Fields: Physics.','funding','A stipend.',
    'fee','Applying is free.','deadline','Application deadline: '||(current_date+35)::text,
    'documents','Prepare your CV.','route','Apply via the portal.','apply_url',:'page'||'/form'),
  'lines','{"title":1,"organiser":2,"eligibility":3,"fields":4,"funding":5,"fee":6,"deadline":7,"documents":8,"route":9,"apply_url":9}'::jsonb,
  'guide',jsonb_build_object('route','Direct application','summary','Science Fund offers a stipend. Nigerian students in Physics can apply.',
    'watchOut','No application fee. Confirm any unlisted visa or moving costs before you commit.',
    'steps',jsonb_build_array(
      jsonb_build_object('url',:'page','source','Official page · line 8','text','Prepare the required CV.'),
      jsonb_build_object('url',:'page','source','Official page · line 9','text','Use the organiser’s portal to submit your application.'),
      jsonb_build_object('url',:'page','source','Official page · line 7','text','Confirm submission by '||
        to_char(current_date+35,'FMDD FMMonth YYYY')||'. The closing time is unstated.')))) as doc \gset
select t.ok(public.verify_owner_draft(:'owner',:'id',:'lease',:'policy'),'OS23 scoped draft bound');
select t.ok(public.stage_telegram_intake(:'owner',:'id',:'lease',(:'bound'::jsonb->>'id')::uuid,
  :'bound'::jsonb->>'revision',:'doc')='pending','OS24 scoped guide ready');
select public.take_telegram_intake(:'owner',:'key',:'id')#>>'{payload,id}' as card \gset
select t.ok(public.owner_publication_proof(:'owner',:'card',:'key')#>>'{sources,0,terms}'=:'terms'
  and public.decide_scholarship(:'card',:'key',:'owner','approve',null)->>'status'='denied',
  'OS25 policy recheck cannot be skipped');
select public.revoke_owner_scope(:'owner',:'approval');
select t.ok(public.owner_publication_proof(:'owner',:'card',:'key')='{"stale":true}'::jsonb,
  'OS26 withdrawn proof discloses no destination');
select t.ok(public.decide_scholarship(:'card',:'key',:'owner','approve_checked',null)->>'status'='stale',
  'OS27 revoked card cannot publish');
select t.ok(public.telegram_intake_status(:'owner')->0->>'state'='stale'
  and exists(select from app.scholarship_candidate where id=:'card' and status='stale' and nonce_hash is null),
  'OS28 withdrawal invalidates the card and updates status');

select 'https://scholars.example.org/legacy' as link \gset
insert into public.source(name,url,organisation_id,kind,is_primary,permission_status,permission_basis,permission_note)
  select 'Legacy page',:'link',organisation_id,'official_page',true,'allowed','written_permission','Synthetic exact grant'
  from public.source where url=:'page' returning id as src \gset
select app.enable_intake_page(:'src');
select revision as rev,replace(:'doc',:'page',:'link')::jsonb as exact from public.telegram_intake_sources() where id=:'src' \gset
select t.ok(public.queue_owner_links(:'owner',503,:sent,array[:'link'])->>'queued'='1','OS29 exact intake queued');
select id as legacy from app.telegram_intake where update_id=503 \gset
select public.take_telegram_intake(:'owner',:'key',:'legacy')->>'lease' as lease \gset
select t.ok(public.stage_telegram_intake(:'owner',:'legacy',:'lease',:'src',:'rev',:'exact')='pending','OS30 exact guide ready');
select public.take_telegram_intake(:'owner',:'key',:'legacy')#>>'{payload,id}' as card \gset
select t.ok(public.owner_publication_proof(:'owner',:'card',:'key')=
  jsonb_build_object('legacy',true,'target',:'link','hash',:'policy','sources','[]'::jsonb)
  and public.owner_publication_proof(:'owner',:'card',:'other') is null
  and public.owner_publication_proof(:'other',:'card',:'key') is null,
  'OS31 legacy recheck is restricted to owner, nonce and exact page');
select t.ok(public.decide_scholarship(:'card',:'key',:'owner','approve',null)->>'status'='denied'
  and public.decide_scholarship(:'card',:'key',:'owner',null,null)->>'status'='denied'
  and public.decide_scholarship(:'card',:'other',:'owner','stale',null)->>'status'='denied',
  'OS32 a new prose guide always needs checked approval');
savepoint before_changed;
update public.source set active=false where id=:'src';
select t.ok(public.owner_publication_proof(:'owner',:'card',:'key')='{"stale":true}'::jsonb
  and public.decide_scholarship(:'card',:'key',:'owner','approve_checked',null)->>'status'='stale',
  'OS33 exact permission withdrawn during recheck');
rollback to before_changed;
select t.ok(public.owner_publication_proof(:'owner',:'card',:'key')->>'target'=:'link'
  and public.decide_scholarship(:'card',:'key',:'owner','approve_checked',null)->>'status'='published',
  'OS34 transient read failure without decision leaves the card retryable');
rollback to before_changed;
select t.ok(public.decide_scholarship(:'card',:'key',:'owner','stale',null)->>'status'='stale','OS35 changed page invalidates card');
select t.ok(public.queue_owner_links(:'owner',504,:sent,array[:'link'])->>'queued'='1',
  'OS36 changed page can be submitted again immediately');
select id as fresh from app.telegram_intake where update_id=504 \gset
select public.take_telegram_intake(:'owner',:'key',:'fresh')->>'lease' as lease \gset
select t.ok(public.stage_telegram_intake(:'owner',:'fresh',:'lease',:'src',:'rev',:'exact')='pending','OS37 fresh draft after change');
select public.take_telegram_intake(:'owner',:'key',:'fresh')#>>'{payload,id}' as second \gset
select t.ok(public.decide_scholarship(:'second',:'key',:'owner','reject','incorrect')->>'status'='rejected',
  'OS38 fresh draft can be rejected');
select t.ok(public.queue_owner_links(:'owner',505,:sent,array[:'link',:'link'])->>'queued'='1',
  'OS39 new owner message releases rejected link once');
select id as fresh from app.telegram_intake where update_id=505 and status='queued' \gset
select public.take_telegram_intake(:'owner',:'key',:'fresh')->>'lease' as lease \gset
select t.ok(public.stage_telegram_intake(:'owner',:'fresh',:'lease',:'src',:'rev',:'exact')='pending',
  'OS40 rejection does not reserve the URL and deadline');
select t.ok((select status='rejected' and reason='incorrect' from app.scholarship_candidate where id=:'second')
  and public.decide_scholarship(:'card',:'key',:'owner','approve_checked',null)->>'status'='already_decided'
  and public.queue_owner_links(:'owner',506,:sent,array[:'link'])->>'queued'='0',
  'OS41 retain rejection history, prevent replay and deduplicate the fresh card');
rollback;
