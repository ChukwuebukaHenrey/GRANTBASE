-- No live network, Telegram, publisher checks or personal data.
begin;
reset role;
select set_config('request.jwt.claims','',true);
select repeat('7',64) as owner,repeat('8',64) as other,repeat('a',64) as key,
  repeat('b',64) as policy,extract(epoch from now())::bigint as sent,
  'https://scholars.example.org/awards/science' as page,
  'https://scholars.example.org/terms' as terms,
  'https://awards.smapply.io/prog/award' as portal,
  'https://index.example.org/funding' as directory,
  'https://science.example.org/calls/second' as second,
  'https://science.example.org/calls/third' as third,
  'Review an official notice.' as reason \gset
select app.bind_scholarship_admin(:'owner','00000000-0000-0000-0000-0000000000a1');
select t.ok(bool_and(not has_function_privilege('anon',sig,'execute')
  and not has_function_privilege('authenticated',sig,'execute')
  and has_function_privilege('service_role',sig,'execute')=exposed),'OA01 service-only RPCs and private helpers')
from (values ('public.hold_owner_alternatives(text,uuid,uuid,text[],text)',true),
  ('public.request_owner_notice(text,text,bigint,text)',true),('public.owner_notes_available(text,text)',true),
  ('app.replace_owner_notice(text,uuid,text,bigint)',false),('app.held_owner_ticket(text,text)',false),
  ('app.decide_scholarship(uuid,text,text,text,text)',false)) f(sig,exposed);
select t.ok(bool_and(app.intake_reference(u) and not app.intake_url(u)
  and not app.intake_reference(u||'?query=1') and not app.intake_reference(u||'/session/token')),
  'OA02 safe portal references are never readable')
from unnest(array['smapply.io','smapply.ca','surveymonkey.com','surveymonkey.ca']) host,
  unnest(array['https://','https://www.','https://foo.bar.']) prefix,
  lateral (select prefix||host||'/calls/2027' u) x;
select t.ok(app.intake_url('https://notsmapply.io/ok') and not app.intake_reference('https://bit.ly/link')
  and not app.intake_reference('https://inactive.campusfrance.org/help'),'OA03 unrelated policies retained');
-- Simulate approved historical registrations, both directory and official.
insert into public.organisation(name,official_domain,verified_at)
  values('Portal Fixture','awards.smapply.io',now()) returning id as org \gset
insert into public.source(name,url,organisation_id,kind,is_primary,collection_method,permission_status,permission_basis,permission_note)
  values('Portal',:'portal',:'org','official_page',true,'scholarship_page','allowed','written_permission','Historical test fixture'),
  ('Portal index','https://other.smapply.ca/index',null,'aggregator',false,'scholarship_page','allowed','written_permission','Historical test fixture'),
  ('Index',:'directory',null,'aggregator',false,'manual_check','unknown',null,null);
insert into app.scholarship_page(source_id,requires_guide)
  select id,true from public.source where app.intake_portal(url);
select t.ok(not exists(select from public.telegram_intake_sources() where app.intake_portal(url))
  and not exists(select from app.scholarship_sources where app.intake_portal(url))
  and public.queue_telegram_intake(:'owner',650,:sent,array[:'portal'])->>'queued'='0',
  'OA04 no legacy read path for portal hosts');
select t.ok(public.queue_owner_links(:'owner',651,:sent,array[:'portal'])->>'queued'='1','OA05 owner may reference the portal');
select id,left(id::text,8) as ref from app.telegram_intake where update_id=651 \gset
select public.take_telegram_intake(:'owner',:'key',:'id') as job \gset
select :'job'::jsonb->>'lease' as lease \gset
select t.ok(:'job'::jsonb#>>'{payload,review,target}'=:'portal' and :'job'::jsonb#>'{payload,review,scope}' is null
  and not public.owner_notes_available(:'owner',:'ref'),'OA06 inert inspection without policy access');
select t.ok(not public.hold_owner_alternatives(:'owner',:'id',:'lease',urls,:'reason'),'OA07 reject '||label) from (values
  ('null list',null::text[]),
  ('four options',array[:'page',:'second',:'third',:'page'||'/4']),('nested',array[array[:'page']])) x(label,urls);
select t.ok(not public.hold_owner_alternatives(:'other',:'id',:'lease','{}',:'reason')
  and not public.hold_owner_alternatives(:'owner',:'id',gen_random_uuid(),'{}',:'reason')
  and not public.hold_owner_alternatives(:'owner',:'id',:'lease','{}',repeat('a',201)),
  'OA08 reject unbound chat, invalid lease and oversized reason');
savepoint no_matches;
select t.ok(public.hold_owner_alternatives(:'owner',:'id',:'lease','{}',:'reason'),'OA09 durable empty result');
select public.take_telegram_intake(:'owner',:'key',:'id') as empty_notice \gset
select t.ok(:'empty_notice'::jsonb#>'{payload,review,urls}'='[]'::jsonb
  and public.decide_owner_link(:'owner',:'id',:'key','u')='denied'
  and not public.request_intake_terms(:'owner',:'ref',652,'official','https://awards.smapply.io/terms','Portal Fixture'),
  'OA10 no invented choice or permission for a restricted portal');
rollback to no_matches;
select t.ok(public.hold_owner_alternatives(:'owner',:'id',:'lease',
  array[:'directory'||'/other','https://127.0.0.1/x','https://surveymonkey.ca/another'],:'reason'),
  'OA47 discard secondary, private and restricted choices');
select t.ok(public.take_telegram_intake(:'owner',:'key',:'id')#>'{payload,review,urls}'='[]'::jsonb,
  'OA48 all invalid options still produce a durable notice');
rollback to no_matches;
select public.queue_owner_links(:'owner',658,:sent,array[:'third']);
select public.hold_owner_alternatives(:'owner',:'id',:'lease',array[:'third'||'/',:'page'||'.pdf',:'second'],:'reason');
select t.ok(public.take_telegram_intake(:'owner',:'key',:'id')#>'{payload,review,urls}'=to_jsonb(array[:'second']),
  'OA49 busy and document options do not hide a usable choice');
rollback to no_matches;
select public.hold_owner_alternatives(:'owner',:'id',:'lease',array[:'page',:'page'||'/',:'second'],:'reason');
select t.ok(public.take_telegram_intake(:'owner',:'key',:'id')#>'{payload,review,urls}'=to_jsonb(array[:'page',:'second']),
  'OA50 canonical duplicates collapse in original order');
rollback to no_matches;
select t.ok(public.hold_owner_alternatives(:'owner',:'id',:'lease',array[:'second',:'page',:'third'],:'reason'),
  'OA11 store only a validated bounded offer');
select public.take_telegram_intake(:'owner',:'key',:'id') as notice \gset
select t.ok(:'notice'::jsonb#>'{payload,review}'=jsonb_build_object('target',:'portal','kind','alternatives',
  'urls',array[:'second',:'page',:'third'],'reason',:'reason') and public.owner_notes_available(:'owner',:'ref')
  and not public.owner_notes_available(:'other',:'ref'),'OA12 durable choices and owner-only note eligibility');
select t.ok(public.decide_owner_link(:'other',:'id',:'key','u')='denied'
  and public.decide_owner_link(:'owner',:'id',:'other','v')='denied'
  and public.decide_owner_link(:'owner',:'id',:'key','s')='denied','OA13 chat, nonce and purpose binding');
savepoint held;
select public.queue_owner_links(:'owner',659,:sent,array[:'page']);
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','v')='denied',
  'OA51 reject a destination that became busy after discovery');
rollback to held;
update app.telegram_intake set sent_at=now()-interval '24 hours' where id=:'id';
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','v')='denied'
  and not public.owner_notes_available(:'owner',:'ref')
  and not public.request_owner_notice(:'owner',:'ref',652,:'page'),'OA14 all commands and buttons expire');
rollback to held;
with collision as (
  insert into app.telegram_intake(id,chat_hash,update_id,position,sent_at,link,status)
  values((:'ref'||substring(gen_random_uuid()::text from 9))::uuid,:'owner',999,1,now(),:'third','held') returning id)
insert into app.intake_work(id,target) select id,:'third' from collision;
select t.ok(not public.owner_notes_available(:'owner',:'ref')
  and not public.request_owner_notice(:'owner',:'ref',652,:'page'),'OA15 ambiguous reference fails closed');
rollback to held;
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','x')='declined','OA35 decline ends work');
select t.ok(not public.owner_notes_available(:'owner',:'ref')
  and not public.request_owner_notice(:'owner',:'ref',652,:'page'),'OA36 no command on declined ticket');
rollback to held;
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','w')='queued','OA16 third option selectable');
select t.ok((select target=:'third' from app.intake_work where id=:'id'),'OA17 third option bound');
rollback to held;
insert into app.intake_scope(actor,host,boundary,folder,lead,organisation,terms,policy_hash)
  select admin_id,'scholars.example.org','https://scholars.example.org/awards/',true,false,'Science Fund',:'terms',:'policy'
    from app.scholarship_admin returning id as existing_scope \gset
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','v')='queued','OA18 second option selected');
select public.take_telegram_intake(:'owner',:'key',:'id') as job \gset
select :'job'::jsonb->>'lease' as lease \gset
select t.ok(:'job'::jsonb#>>'{payload,url}'=:'portal'
  and :'job'::jsonb#>'{payload,review}'=jsonb_build_object('target',:'page','alternative',true,'corrections','[]'::jsonb)
  and public.decide_owner_link(:'owner',:'id',:'key','v')='denied'
  and public.bind_owner_page(:'owner',:'id',:'lease',:'existing_scope',:'policy') is null
  and not public.verify_owner_draft(:'owner',:'id',:'lease',:'policy'),
  'OA19 preserve original, no replay or inherited even matching permission');
select t.ok(public.hold_owner_link(:'owner',:'id',:'lease','{"kind":"prompt"}',:'reason'),'OA20 prompt for new source');
select t.ok(not public.request_intake_terms(:'owner',:'ref',652,'lead',:'terms','Science Fund')
  and not public.request_owner_notice(:'owner',:'ref',652,:'page'||'/')
  and not public.request_owner_notice(:'owner',:'ref',652,:'directory'),'OA21 replacement can never be a directory or the current page');
savepoint manual;
select t.ok(public.request_owner_notice(:'owner',:'ref',652,:'second'),'OA22 manual replacement from prompt');
select public.take_telegram_intake(:'owner',:'key',:'id')->>'lease' as active \gset
select public.finish_telegram_intake(:'owner',:'id',:'active',true,'Policy denied.');
select t.ok(not public.request_owner_notice(:'owner',:'ref',652,:'third')
  and not public.request_owner_notice(:'other',:'ref',653,:'third'),'OA23 command replay and other chat rejected');
select t.ok(public.request_owner_notice(:'owner',:'ref',653,:'third'),'OA24 manual replacement after denied policy');
rollback to manual;
select t.ok(public.request_intake_terms(:'owner',:'ref',652,'official',:'terms','Science Fund'),'OA25 request terms for new organiser');
select public.take_telegram_intake(:'owner',:'key',:'id')->>'lease' as lease \gset
select public.hold_owner_link(:'owner',:'id',:'lease',jsonb_build_object('kind','rights','hash',:'policy'),'Confirm terms.');
select public.take_telegram_intake(:'owner',:'key',:'id') as notice \gset
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','s')='queued','OA26 separate official permission');
select public.take_telegram_intake(:'owner',:'key',:'id') as job \gset
select :'job'::jsonb->>'lease' as lease,:'job'::jsonb#>>'{payload,review,scope,id}' as approval \gset
\ir owner_notice_fixture.sql
select :'doc'::jsonb||jsonb_build_object('original_url',:'portal') as replacement \gset
select jsonb_set(jsonb_set(:'replacement'::jsonb-'apply_url','{quotes,apply_url}',to_jsonb(:'portal'::text)),
  '{guide,steps,1,text}',to_jsonb('Open the organiser’s notice and follow its portal link to submit your application.'::text)) as via_notice \gset
select t.ok(app.intake_issue(:'via_notice') is null,'OA52 exact pasted programme supported only through the official notice');
select t.ok(app.intake_issue(jsonb_set(:'via_notice','{original_url}',to_jsonb(:'portal'||'2'))) is not null
  and app.intake_issue(jsonb_set(:'via_notice','{lines,apply_url}','10')) is not null
  and app.intake_issue(:'via_notice'::jsonb||jsonb_build_object('apply_url',:'portal')) is not null
  and app.intake_issue(jsonb_set(:'via_notice','{guide,steps,1,url}',to_jsonb(:'portal'::text))) is not null,
  'OA53 portal substitution, wrong citation, external destination and external step URL all held');
-- Same replacement already registered outside chat. Keep that registration
-- intact and require both permissions, including on the last callback.
savepoint independent;
insert into public.organisation(name,official_domain,verified_at)
  values('Science Fund','scholars.example.org',now()) returning id as fund \gset
insert into public.source(name,url,organisation_id,kind,is_primary,permission_status,permission_basis,permission_note)
  values('Independent',:'page',:'fund','official_page',true,'allowed','written_permission','Independent agreement')
  returning id as existing \gset
select app.enable_intake_page(:'existing');
select revision as prior from public.telegram_intake_sources() where id=:'existing' \gset
select t.ok(public.bind_owner_page(:'owner',:'id',:'lease',:'approval',:'policy')->>'revision'=:'prior',
  'OA37 bind independently permitted page without replacing its revision');
select t.ok((select permission_note='Independent agreement' from public.source where id=:'existing')
  and not exists(select from app.intake_page where source_id=:'existing')
  and public.verify_owner_draft(:'owner',:'id',:'lease',:'policy'),'OA38 registry entry stays independent');
select t.ok(public.stage_telegram_intake(:'owner',:'id',:'lease',:'existing',:'prior',:'replacement')='pending',
  'OA39 independently registered official notice may supply facts');
select public.take_telegram_intake(:'owner',:'key',:'id')#>>'{payload,id}' as exact_card \gset
savepoint registered;
select public.revoke_owner_scope(:'owner',:'approval');
select t.ok(public.owner_publication_proof(:'owner',:'exact_card',:'key')='{"stale":true}'::jsonb
  and exists(select from public.telegram_intake_sources() where id=:'existing' and revision=:'prior'),
  'OA40 chat withdrawal only stops the alternative');
rollback to registered;
update public.source set active=false where id=:'existing';
select t.ok(public.owner_publication_proof(:'owner',:'exact_card',:'key')='{"stale":true}'::jsonb,
  'OA41 independent withdrawal stops the alternative');
rollback to registered;
select t.ok(public.decide_scholarship(:'exact_card',:'key',:'owner','approve_checked',null)->>'status'='published',
  'OA42 two active grants permit checked approval');
rollback to independent;

select public.bind_owner_page(:'owner',:'id',:'lease',:'approval',:'policy') as bound \gset
select :'bound'::jsonb->>'id' as src,:'bound'::jsonb->>'revision' as rev \gset
savepoint unverified;
select t.ok(public.stage_telegram_intake(:'owner',:'id',:'lease',:'src',:'rev',:'replacement')='permission',
  'OA27 no verified fingerprint, no card');
rollback to unverified;
select t.ok(public.verify_owner_draft(:'owner',:'id',:'lease',:'policy'),'OA28 permitted replacement verified');
savepoint verified;
select t.ok(public.stage_telegram_intake(:'owner',:'id',:'lease',:'src',:'rev',:'doc')='permission',
  'OA29 original URL cannot be overwritten');
rollback to verified;
select t.ok(public.stage_telegram_intake(:'owner',:'id',:'lease',:'src',:'rev',:'replacement')='pending',
  'OA30 checked replacement ready for owner review');
select public.take_telegram_intake(:'owner',:'key',:'id')#>>'{payload,id}' as card \gset
select public.owner_publication_proof(:'owner',:'card',:'key') as proof \gset
select t.ok(:'proof'::jsonb->>'target'=:'page' and :'proof'::jsonb#>>'{sources,0,url}'=:'page'
  and jsonb_array_length(:'proof'::jsonb->'sources')=1 and position(:'portal' in :'proof')=0
  and public.decide_scholarship(:'card',:'key',:'owner','approve',null)->>'status'='denied',
  'OA31 recheck only the permitted organiser, unchecked approval denied');
savepoint before_revoke;
select public.revoke_owner_scope(:'owner',:'approval');
select t.ok(public.decide_scholarship(:'card',:'key',:'owner','approve_checked',null)->>'status'='stale',
  'OA32 withdrawal still blocks publication');
rollback to before_revoke;
select t.ok(public.decide_scholarship(:'card',:'key',:'owner','approve_checked',null)->>'status'='published',
  'OA33 owner can publish the verified replacement');
select t.ok((select c.candidate->>'original_url'=:'portal' and x.official_url=:'page'
  and (select bool_and(url=:'page') from public.cycle_evidence where cycle_id=x.id)
  from app.scholarship_candidate c join public.cycle x on x.id=c.cycle_id where c.id=:'card'),
  'OA34 retain provenance privately, only the replacement supplies evidence');

-- A directory can identify the portal. No permission transfers from
-- either host to the replacement.
select public.queue_owner_links(:'owner',660,:sent,array[:'directory']);
select id,left(id::text,8) as ref from app.telegram_intake where update_id=660 \gset
select public.take_telegram_intake(:'owner',:'key',:'id')->>'lease' as lease \gset
insert into app.intake_scope(actor,host,boundary,folder,lead,organisation,terms,policy_hash)
  select admin_id,'index.example.org',:'directory',false,true,'Index','https://index.example.org/terms',:'policy'
    from app.scholarship_admin returning id as index_scope \gset
update app.intake_work set scope_id=:'index_scope' where id=:'id';
select t.ok(public.follow_owner_lead(:'owner',:'id',:'lease',:'portal'),'OA43 directory to inert portal');
select public.take_telegram_intake(:'owner',:'key',:'id') as job \gset
select t.ok(:'job'::jsonb#>>'{payload,review,target}'=:'portal' and :'job'::jsonb#>'{payload,review,scope}' is null
  and public.hold_owner_alternatives(:'owner',:'id',(:'job'::jsonb->>'lease')::uuid,array[:'second'],:'reason'),
  'OA44 portal can offer a replacement without opening the page');
select public.take_telegram_intake(:'owner',:'key',:'id') as notice \gset
select t.ok(public.decide_owner_link(:'owner',:'id',:'key','u')='queued','OA45 choose first notice');
select t.ok((select i.link=:'directory' and w.target=:'second' and w.alternative and w.scope_id is null
  and w.lead_scope is null and w.offer is null and w.nonce_hash is null
  from app.intake_work w join app.telegram_intake i using(id) where id=:'id'),
  'OA46 directory provenance retained and both permissions dropped');
rollback;
