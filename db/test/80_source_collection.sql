-- Uses t.* helpers from 70_prelaunch.sql. All users and feeds here are fixtures.
select t.as_owner();
insert into auth.users(id, email, raw_user_meta_data) values
 ('00000000-0000-0010-0000-0000000000a1', 'feed-admin@grantbase.test', '{"is_adult":true}'),
 ('00000000-0000-0010-0000-0000000000e1', 'feed-editor@grantbase.test', '{"is_adult":true}'),
 ('00000000-0000-0010-0000-0000000000c1', 'feed-collector@grantbase.test', '{"is_adult":true}');
insert into public.staff(user_id, role) values
 ('00000000-0000-0010-0000-0000000000a1', 'admin'),
 ('00000000-0000-0010-0000-0000000000e1', 'editor');
insert into app.source_collector(user_id) values ('00000000-0000-0010-0000-0000000000c1');

select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000e1');
select t.refused($$select public.approve_source_feed('Funder feed','https://feed.funder.org/news','terms_of_service','Allowed per terms')$$,
  'GB020', 'F01 only an admin can approve collection');
select t.refused($$select public.claim_source_feed(array['https://feed.funder.org/news'])$$,
  'GB020', 'F02 staff cannot act as the collector');

select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000a1');
select public.approve_source_feed('Funder feed','https://feed.funder.org/news','terms_of_service','Allowed per terms') as source_id \gset
select t.ok(exists(select 1 from public.source where id = :'source_id' and collection_method = 'rss_poll'),
  'F03 approval records a feed in the existing source registry');

select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000c1');
select t.ok(not exists(select 1 from public.claim_source_feed(array['https://other.funder.org/news'])),
  'F04 feeds outside the collector configuration are never claimed');
select lease_id from public.claim_source_feed(array['https://feed.funder.org/news']) \gset
select t.ok(not exists(select 1 from public.claim_source_feed(array['https://feed.funder.org/news'])),
  'F05 a lease prevents simultaneous claims');
select t.ok(public.finish_source_feed(:'source_id', :'lease_id', 'ok',
  '[{"external_id":"1","url":"https://funder.org/awards/2027","title":"Student award"},
    {"external_id":"1","url":"https://funder.org/awards/2027?ref=news","title":"Repost"},
    {"external_id":"2","url":"https://funder.org/awards/2027","title":"Same URL"},
    {"external_id":"3","url":"http://funder.org/invalid","title":"Insecure"}]') = 1,
  'F06 only valid, distinct leads enter the queue');
select t.ok(public.finish_source_feed(:'source_id', :'lease_id', 'ok',
  '[{"external_id":"4","url":"https://funder.org/awards/2028","title":"Stale response"}]') = 0,
  'F07 a result cannot be submitted twice');
select t.ok(not exists(select 1 from public.source_lead),
  'F08 the collector cannot read the private queue');
select t.refused($$select public.review_source_lead(1,'accepted')$$, 'GB020',
  'F09 the collector cannot review leads');
select t.refused($$select public.publish_cycle(gen_random_uuid())$$, 'GB020',
  'F10 the collector cannot publish');

select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000e1');
select id as lead_id from public.source_lead where source_id = :'source_id' and decision is null \gset
select t.refused(format('select public.review_source_lead(%s,%L)', :'lead_id', 'accepted'),
  'GB020', 'F11 an editor cannot approve a collected lead');
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000a1');
select t.ok(public.review_source_lead(:'lead_id','accepted'), 'F12 an admin can accept a private lead');
select t.ok(not public.review_source_lead(:'lead_id','dismissed'), 'F13 the first review decision wins');
select t.ok(exists(select 1 from public.source_lead where id = :'lead_id' and decision = 'accepted'
  and reviewed_by = auth.uid()), 'F14 the lead retains the approving administrator');

select public.approve_source_feed('Funder feed','https://feed.funder.org/news','terms_of_service','Allowed per terms');
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000c1');
select lease_id from public.claim_source_feed(array['https://feed.funder.org/news']) \gset
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000a1');
select t.ok(public.pause_source_feed(:'source_id'), 'F15 an admin can pause an active feed');
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000c1');
select t.ok(public.finish_source_feed(:'source_id', :'lease_id', 'ok',
  '[{"external_id":"4","url":"https://funder.org/awards/2028","title":"Paused result"}]') = 0,
  'F16 pausing the feed discards an in-flight result');

select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000a1');
select public.approve_source_feed('Funder feed','https://feed.funder.org/news','terms_of_service','Allowed per terms');
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000e1');
update public.source set permission_status = 'forbidden' where id = :'source_id';
update public.source set permission_status = 'allowed' where id = :'source_id';
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000c1');
select t.ok(not exists(select 1 from public.claim_source_feed(array['https://feed.funder.org/news'])),
  'F17 permission changes invalidate the previous approval even if reverted');

select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000a1');
select public.approve_source_feed('Funder feed','https://feed.funder.org/news','terms_of_service','Allowed per terms');
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000c1');
select lease_id from public.claim_source_feed(array['https://feed.funder.org/news']) \gset
select t.ok(public.finish_source_feed(:'source_id', :'lease_id', 'invalid_feed', '[]') = 0,
  'F18 failed feeds produce no leads');
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000a1');
select t.ok(exists(select 1 from public.source_feed where source_id = :'source_id' and last_result = 'invalid_feed'
  and next_run_at > now()), 'F19 failures are visible and the next attempt is deferred');
select public.approve_source_feed('Funder feed','https://feed.funder.org/news','terms_of_service','Allowed per terms');
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000c1');
select lease_id from public.claim_source_feed(array['https://feed.funder.org/news']) \gset
select t.ok(public.finish_source_feed(:'source_id', :'lease_id', 'denied', '[]') = 0,
  'F20 an access denial contributes no leads');
select t.as_user('authenticated', '00000000-0000-0010-0000-0000000000a1');
select t.ok(exists(select 1 from public.source_feed where source_id = :'source_id' and last_result = 'denied'
  and not enabled), 'F21 access denial stops collection until an admin reapproves');
select t.as_owner();
