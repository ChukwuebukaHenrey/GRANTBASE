-- Test the owner's exact preview through the real publication path.
-- Any public guide before Verify, after an edit, or on a later revision fails.
begin;
select t.as_owner();
select app.bind_scholarship_admin(repeat('a',64),t.u8('a1'));
select t.ok(not exists(select from unnest(array['anon','authenticated','service_role']) role_name
  where has_table_privilege(role_name,'app.review_steps','select,insert,update,delete')
    or has_function_privilege(role_name,'app.prepare_review_steps(uuid,jsonb)','execute')
    or has_function_privilege(role_name,'app.decide_cycle_review(text,uuid,text,text)','execute')
    or has_function_privilege(role_name,'app.cycle_snapshot_without_review(uuid)','execute')
    or has_function_privilege(role_name,'public.review_application_steps(uuid,text,text)','execute') is distinct from (role_name='service_role')
), 'RS01 only the service can fetch a preview, nobody can bypass the decision wrapper');

create function t.guide141(n int) returns jsonb language sql as $$
  select jsonb_build_object('summary','Enter the engineering grant competition.',
    'route','University competition portal','watchOut','Check the cost before applying.',
    'steps',jsonb_build_array(
      jsonb_build_object('text','Check your degree subject.','source','Official page','url',official_url),
      jsonb_build_object('text','Submit the engineering project.','source','Contest notice','url',official_url)))
    from public.cycle where id=t.c8(n)
$$;
create function t.decision141(n int,act text) returns jsonb language sql as $$
  select public.decide_cycle_review(repeat('a',64),id,act,nonce_hash) from app.cycle_review where cycle_id=t.c8(n)
$$;
select t.mk8(n,now()+interval '30 days') from generate_series(14101,14107) n;
select t.guide141(14101) as guide \gset
select t.ok((select bool_and(not app.valid_review_steps(bad,'https://lifecycle.example.org/p14101'))
  from (select :'guide'::jsonb as g) valid cross join lateral (values
    (null::jsonb), ('[]'::jsonb), (g-'summary'), (g||'{"quote":"hidden"}'), (g||'{"route":11}'),
    (g||'{"steps":[]}'), (g||'{"steps":{}}'), (g||'{"watchOut":null}'), (g#-'{steps,1}'),
    (jsonb_set(g,'{steps,0,quote}','"hidden"')), (jsonb_set(g,'{steps,0}','null')),
    (jsonb_set(g,'{steps,0,url}','"https://other.example.org/"')),
    (jsonb_set(g,'{steps,0,text}','"SUBMIT THE ENGINEERING PROJECT."')),
    (jsonb_set(g,'{steps,0,source}','" "')), (jsonb_set(g,'{steps,0,text}',to_jsonb(repeat('a',501)))),
    (jsonb_set(g,'{steps,1,source}','"https://example.org/"'))
  ) cases(bad)), 'RS02 strict public schema rejects invalid steps, copied fields, unsafe links and duplicates');

select app.prepare_cycle_review(t.c8(n))->>'id' from generate_series(14101,14107) n;
update app.cycle_review set nonce_hash=app.sha256_hex(cycle_id::text);
select id as rid,nonce_hash as nonce from app.cycle_review where cycle_id=t.c8(14101) \gset
select t.ok(not app.prepare_review_steps(:'rid',jsonb_set(:'guide','{steps,0,source}','"Reference #999 · deadline"'))
  and not app.prepare_review_steps(:'rid',jsonb_set(:'guide','{steps,0,source}','"Reference #t · eligibility"'))
  and not app.prepare_review_steps(:'rid',jsonb_set(:'guide','{steps,0,source}','"Reference #1 · wrong"')),
  'RS20 malformed, wrong and missing citations cannot be staged');
select jsonb_set(:'guide','{steps,0,source}',to_jsonb('Reference #1 · '||replace(
  app.cycle_snapshot(t.c8(14101))#>>'{evidence,0,field}','_',' '))) as guide \gset
select t.ok(not app.prepare_review_steps(:'rid',jsonb_set(:'guide','{summary}',
  '"Applications close on the date shown on this page."')), 'RS03 private evidence cannot be pasted as the summary');
select t.ok(app.prepare_review_steps(:'rid',:'guide') and app.prepare_review_steps(:'rid',:'guide')
  and not app.prepare_review_steps(:'rid',jsonb_set(:'guide','{summary}','"Different wording"')),
  'RS04 preparation is immutable and idempotent');
select t.ok((select status='pending' from app.cycle_review where id=:'rid')
  and not (app.cycle_snapshot(t.c8(14101))?'application_guide')
  and public.review_application_steps(:'rid',repeat('a',64),:'nonce') is null
  and t.decision141(14101,'verify_steps')->>'status'='blocked',
  'RS05 preparing does not approve, publish or enable a skipped first action');
select t.ok(t.decision141(14101,'approve')#>'{card,application_guide}'=:'guide'::jsonb,
  'RS06 approval returns exactly the prepared instructions for confirmation');
select t.ok(public.review_application_steps(:'rid',repeat('a',64),:'nonce')->'application_guide'=:'guide'::jsonb
  and public.review_application_steps(:'rid',repeat('b',64),:'nonce') is null
  and public.review_application_steps(:'rid',repeat('a',64),repeat('0',64)) is null
  and public.decide_cycle_review(repeat('b',64),:'rid','verify_steps',:'nonce')->>'status'='forbidden'
  and t.decision141(14101,'verify')->>'status'='blocked'
  and not app.cycle_is_public(t.c8(14101)), 'RS07 old buttons, swapped nonces and foreign chats cannot confirm a prepared guide');

select public.save_listing_feedback(repeat('a',64),14101,extract(epoch from now())::bigint,
  'Check the closing date','details',null,t.c8(14101))->>'id' as fid \gset
select t.ok(t.decision141(14101,'verify_steps')->>'status'='blocked'
  and not (app.cycle_snapshot(t.c8(14101))?'application_guide')
  and not app.cycle_is_public(t.c8(14101)), 'RS08 open feedback rolls back the guide and publication together');
select public.resolve_listing_feedback(repeat('a',64),:'fid');
select t.ok(t.decision141(14101,'verify_steps')->>'status'='published',
  'RS09 final confirmation publishes after owner resolution');
select t.ok(t.decision141(14101,'verify_steps')->>'status'='published'
  and (select count(*)=1 and bool_and(snapshot->'application_guide'=:'guide'::jsonb
    and snapshot_hash=app.sha256_hex(snapshot::text)) from public.publication_version where cycle_id=t.c8(14101))
  and not exists(select from app.review_steps where attaching)
  and not app.prepare_review_steps(:'rid',:'guide'),
  'RS10 repeat is safe, immutable snapshot and hash include the guide, no further edits');
set local role anon;
select t.ok((select doc->'application_guide'=:'guide'::jsonb and not (doc?'nonce_hash')
  and not (doc?'revision') and not (doc?'prompt') and not (doc->'evidence'->0?'quote')
  from public.v_public_cycle where cycle_id=t.c8(14101)), 'RS11 public readers see the reviewed guide without private notes or evidence text');
reset role;
select t.publish8(14101,'a1');
select t.ok(not (select doc?'application_guide' from public.v_public_cycle where cycle_id=t.c8(14101)),
  'RS12 a later editorial release cannot borrow another revision’s guide');

select t.decision141(14102,'approve');
select t.ok((select app.prepare_review_steps(id,t.guide141(14102)) from app.cycle_review where cycle_id=t.c8(14102)),
  'RS13 operator can prepare a guide for an already approved card');
select t.ok((select public.review_application_steps(id,repeat('a',64),nonce_hash)->'application_guide'=t.guide141(14102)
    from app.cycle_review where cycle_id=t.c8(14102))
  and t.decision141(14102,'verify')->>'status'='blocked','RS14 legacy review needs an explicit preview and new tap');
update public.cycle set fee_note='The terms have changed.' where id=t.c8(14102);
select t.ok(t.decision141(14102,'verify_steps')->>'status'='stale' and not app.cycle_is_public(t.c8(14102)),
  'RS15 changed record invalidates the preview');
select t.decision141(14103,'reject');
update app.cycle_review set expires_at=now()-interval '1 minute' where cycle_id=t.c8(14104);
select t.ok((select bool_and(not app.prepare_review_steps(id,t.guide141(14103))) from app.cycle_review
  where cycle_id in (t.c8(14103),t.c8(14104))) and not app.valid_review_steps(:'guide','http://lifecycle.example.org/p14101'),
  'RS16 closed and expired cards stay unavailable and URLs require HTTPS');
select t.decision141(14105,'approve');
select t.ok(t.decision141(14105,'verify_steps')->>'status'='blocked'
  and t.decision141(14105,'verify') @> '{"status":"blocked","reason":"Application steps are missing. Prepare them before publishing."}',
  'RS17 no verification action can release an incomplete listing');
select t.ok(not exists(select from public.publication_version where cycle_id=t.c8(14105))
  and (select status='approved' from app.cycle_review where cycle_id=t.c8(14105)),
  'RS18 missing steps leave the existing approval intact with no release');
select app.prepare_review_steps(id,t.guide141(n)) from generate_series(14106,14107) n
  join app.cycle_review r on r.cycle_id=t.c8(n);
select t.decision141(n,'approve')->>'status' from generate_series(14106,14107) n;
update public.cycle set fee_note='Updated by the organiser.' where id=t.c8(14106);
update app.cycle_review set expires_at=now()-interval '1 minute' where cycle_id=t.c8(14107);
select t.ok(t.decision141(14106,'verify')->>'status'='stale'
  and t.decision141(14107,'verify')->>'status'='stale',
  'RS19 a legacy button on a changed or expired review cannot demand another preview');
rollback;
