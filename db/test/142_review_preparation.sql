begin;
select t.as_owner();
select app.bind_scholarship_admin(repeat('a',64),t.u8('a1'));
select t.mk8(14201,now()+interval '30 days');
select jsonb_build_object('summary','Prepare for the programme.','route','Official portal','watchOut','Check the conditions.',
  'steps',jsonb_build_array(jsonb_build_object('text','Read the notice.','source','Official page','url',official_url),
    jsonb_build_object('text','Submit the form.','source','Official page','url',official_url))) as guide,
  official_url as url from public.cycle where id=t.c8(14201) \gset
select jsonb_build_object('text','Prepare your records.','source','Official page','url',:'url') as item \gset
select t.ok(app.valid_review_steps(:'guide',:'url') and app.valid_review_steps(
  :'guide'::jsonb || jsonb_build_object('preparation',jsonb_build_array(:'item'::jsonb),
    'documents',jsonb_build_array(:'item'::jsonb),'beforeFunding',jsonb_build_array(:'item'::jsonb)),:'url'),
  'RP01 old and enriched guides validate');
select t.ok((select bool_and(not app.valid_review_steps(bad,:'url')) from (values
  (:'guide'::jsonb || '{"preparation":[]}'), (:'guide'::jsonb || '{"documents":null}'),
  (:'guide'::jsonb || '{"beforeFunding":{}}'),
  (:'guide'::jsonb || jsonb_build_object('documents',jsonb_build_array(:'item'::jsonb,:'item'::jsonb || '{"text":"PREPARE YOUR RECORDS."}'))),
  (:'guide'::jsonb || jsonb_build_object('preparation',jsonb_build_array(:'item'::jsonb || '{"url":"https://other.example.org"}'))),
  (:'guide'::jsonb || jsonb_build_object('documents',jsonb_build_array(:'item'::jsonb || '{"source":"https://example.org"}'))),
  (:'guide'::jsonb || jsonb_build_object('beforeFunding',jsonb_build_array(:'item'::jsonb,:'item'::jsonb,:'item'::jsonb,:'item'::jsonb,:'item'::jsonb))),
  (:'guide'::jsonb || jsonb_build_object('preparation',jsonb_build_array(:'item'::jsonb || jsonb_build_object('text',repeat('a',500)),:'item'::jsonb || jsonb_build_object('text',repeat('b',500)),:'item'::jsonb || jsonb_build_object('text',repeat('c',500)),:'item'::jsonb || jsonb_build_object('text',repeat('d',500)))))
) cases(bad)), 'RP02 reject malformed groups, unsafe fields and excessive total');
insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at)
values(t.c8(14201),'other','https://lifecycle.example.org/documents','A private "quoted" condition for the applicant.',now());
select 'Reference #'||n||' · other' as label from jsonb_array_elements(app.cycle_snapshot(t.c8(14201))->'evidence')
  with ordinality src(e,n) where e->>'url'='https://lifecycle.example.org/documents' \gset
select app.prepare_cycle_review(t.c8(14201));
update app.cycle_review set nonce_hash=app.sha256_hex(cycle_id::text) where cycle_id=t.c8(14201);
select id as rid,nonce_hash as nonce from app.cycle_review where cycle_id=t.c8(14201) \gset
select :'guide'::jsonb || jsonb_build_object('preparation',jsonb_build_array(
  jsonb_set(:'item','{source}',to_jsonb(:'label'::text)))) as enriched \gset
select t.ok(not app.prepare_review_steps(:'rid',jsonb_set(:'enriched','{preparation,0,source}','"Reference #999 · deadline"')),
  'RP03 supplemental citations are verified');
select t.ok(not app.prepare_review_steps(:'rid',jsonb_set(:'enriched','{preparation,0,text}',
  to_jsonb('A private "quoted" condition for the applicant.'::text))), 'RP09 escaped quotes stay private');
select t.ok(app.prepare_review_steps(:'rid',:'enriched') and not app.prepare_review_steps(:'rid',:'guide'),
  'RP04 enriched preparation is immutable');
select t.ok(public.decide_cycle_review(repeat('a',64),:'rid','approve',:'nonce')#>'{card,application_guide}'=:'enriched'::jsonb,
  'RP05 approval returns exact enriched guide');
select t.ok(public.review_application_steps(:'rid',repeat('a',64),:'nonce')->'application_guide'=:'enriched'::jsonb,
  'RP06 owner sees exact enriched guide before confirmation');
select t.ok(public.review_application_steps(:'rid',repeat('a',64),:'nonce')->'guide_sources' =
  jsonb_build_object(:'label','https://lifecycle.example.org/documents'), 'RP10 card maps the exact referenced page');
select t.ok(public.decide_cycle_review(repeat('a',64),:'rid','verify_steps',:'nonce')->>'status'='published'
  and not exists(select from app.listing_feedback where cycle_id=t.c8(14201)),
  'RP07 owner confirmation can release a prepared guide');
select t.ok((select app.public_references(doc)->'application_guide'=:'enriched'::jsonb
  from public.v_public_cycle where cycle_id=t.c8(14201)),
  'RP08 public guide matches exactly what the owner saw');
rollback;
