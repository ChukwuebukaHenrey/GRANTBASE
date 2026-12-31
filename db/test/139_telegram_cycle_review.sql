-- Expected: only the paired owner's final tap can publish. A timestamp change
-- on Approve, an extra version on retry or an edit surviving its card fails.
begin;
select t.as_owner();
select t.ok(not exists(select from unnest(array['anon','authenticated','service_role']) role_name
  where has_table_privilege(role_name,'app.cycle_review','select,insert,update,delete')
     or has_function_privilege(role_name,'app.prepare_cycle_review(uuid)','execute')
     or has_function_privilege(role_name,'app.cycle_review_card(uuid)','execute')
     or has_function_privilege(role_name,'app.cycle_review_revision(uuid,boolean)','execute')
     or has_function_privilege(role_name,'public.decide_cycle_review(text,uuid,text,text)','execute')
        is distinct from (role_name='service_role')), 'TR01 only the service can submit a decision, no API access to review state');

select app.bind_scholarship_admin(repeat('a',64),t.u8('a1'));
create function t.prepare139(n int) returns jsonb language plpgsql as $$
declare payload jsonb:=app.prepare_cycle_review(t.c8(n));
begin
  update app.cycle_review set nonce_hash=app.sha256_hex('test-'||n) where id=(payload->>'id')::uuid;
  if n in (1390,1397) then
    perform app.prepare_review_steps((payload->>'id')::uuid,jsonb_build_object(
      'summary','Study engineering.','watchOut','Check the closing date.','route','Registration form',
      'steps',jsonb_build_array(
        jsonb_build_object('source','Official page','text','Check your major.','url',payload->>'official_url'),
        jsonb_build_object('source','Official page','text','Register online.','url',payload->>'official_url'))));
  end if;
  return payload;
end $$;
create function t.tap139(n int, action text) returns jsonb language sql as $$
  select public.decide_cycle_review(repeat('a',64),id,action,app.sha256_hex('test-'||n))
    from app.cycle_review where cycle_id=t.c8(n) order by created_at desc limit 1
$$;

select t.mk8(1390,null),t.mk8(1391,null),t.mk8(1392,null);
update public.organisation set verified_at=null,verified_by=null where id=t.u8('0a');
update public.cycle set open_when_checked=true where id in (t.c8(1390),t.c8(1391),t.c8(1392));
insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at)
  select t.c8(n),'open_status','https://lifecycle.example.org/registration','Registration is open for this intake.',now()-interval '8 days'
    from generate_series(1390,1391) n;
insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at)
  values(t.c8(1390),'open_status','https://lifecycle.example.org/old','Earlier evidence.',now()-interval '10 days');
select t.ok(t.prepare139(1390) @> '{"verify_org":true,"open_when_checked":true,"proof":"Registration is open for this intake.","proof_url":"https://lifecycle.example.org/registration"}',
  'TR02 request includes unverified organisation and exact saved registration proof');
select t.prepare139(1391),t.prepare139(1392);
select t.ok(t.tap139(1392,'approve')->>'status'='blocked','TR03 no fabricated registration proof');
select t.ok((select public.decide_cycle_review(repeat('b',64),id,'approve',nonce_hash)->>'status'='forbidden'
    and public.decide_cycle_review(repeat('a',64),id,'approve',app.sha256_hex('test-1391'))->>'status'='forbidden'
    and public.decide_cycle_review(repeat('a',64),id,'approve',null)->>'status'='forbidden'
    and public.decide_cycle_review(repeat('a',64),id,null,nonce_hash)->>'status'='forbidden'
    from app.cycle_review where cycle_id=t.c8(1390))
  and t.tap139(1390,'verify')->>'status'='blocked','TR04 wrong chat, swapped nonce, null action and out-of-order publish refused');
select t.ok(t.tap139(1390,'approve')->>'status'='approved','TR05 first tap only approves');
select t.ok(t.tap139(1390,'approve')->'card'=app.prepare_cycle_review(t.c8(1390))
  and (select verified_at is null from public.organisation where id=t.u8('0a'))
  and not exists(select from public.publication_version where cycle_id=t.c8(1390))
  and (select max(retrieved_at)=now()-interval '8 days' from public.cycle_evidence where cycle_id=t.c8(1390) and field='open_status')
  and (select expires_at=now()+interval '24 hours' from app.cycle_review where cycle_id=t.c8(1390)),
  'TR06 same card on retry, no change to the evidence or organiser until Verified');
select t.ok(t.tap139(1390,'verify_steps')->>'status'='published','TR07 explicit final tap publishes an undated registration');
select t.ok((select verified_at=now() and verified_by=t.u8('a1') from public.organisation where id=t.u8('0a'))
  and (select count(*)=1 and bool_and(approved_by=t.u8('a1')) from public.publication_version where cycle_id=t.c8(1390))
  and (select count(*)=1 from public.cycle_evidence where cycle_id=t.c8(1390) and field='open_status' and retrieved_at=now())
  and (select ends_at=now()+interval '168 hours' from app.latest_approval where cycle_id=t.c8(1390))
  and app.cycle_is_public(t.c8(1390))
  and app.prepare_cycle_review(t.c8(1390)) is null,'TR08 owner, single proof refresh, seven-day expiry and public visibility recorded');
select t.ok(t.tap139(1390,'verify')=(select receipt from app.cycle_review where cycle_id=t.c8(1390))
  and t.tap139(1390,'reject')->>'status'='stale','TR09 retry returns original receipt and conflicting decision is stale');
select t.ok((select count(*)=1 from public.publication_version where cycle_id=t.c8(1390))
  and t.tap139(1391,'approve')->>'status'='approved','TR10 one version only, sibling of same owner-verified organisation usable');
select t.ok(t.tap139(1391,'reject')->>'status'='rejected','TR11 rejection after first tap accepted');
select t.ok(t.tap139(1391,'reject')->>'status'='rejected' and t.tap139(1391,'verify')->>'status'='stale'
  and app.prepare_cycle_review(t.c8(1391)) is null and not app.cycle_is_public(t.c8(1391)),
  'TR12 rejected card cannot republish or requeue unchanged');
select public.expire_cycles(now()+interval '168 hours');
select t.ok(t.tap139(1390,'verify')->>'status'='stale' and not app.cycle_is_public(t.c8(1390)),
  'TR13 old receipt cannot claim an expired version is public');

select t.mk8(n,now()+interval '1 month') from generate_series(1393,1400) n;
update public.cycle set deadline_at=now()-interval '1 second' where id=t.c8(1393);
update public.cycle set fee_required=true,fee_note=' ' where id=t.c8(1394);
select t.publish8(1395,'a1');
insert into public.edge_blocklist(cycle_id,reason) values(t.c8(1395),'Policy hold');
insert into public.cycle_evidence(cycle_id,field,url,quote)
 values(t.c8(1396),'terms','https://otherlifecycle.example.org/not-a-child','An unrelated source.'),
       (t.c8(1397),'terms','https://fees.lifecycle.example.org/terms','Fees may apply.');
select t.prepare139(n) from generate_series(1393,1400) n;
select t.ok(t.tap139(1393,'approve')->>'status'='blocked' and t.tap139(1394,'approve')->>'status'='blocked'
  and t.tap139(1395,'approve')->>'status'='blocked' and t.tap139(1396,'approve')->>'status'='blocked',
  'TR14 expired, blank fee, disputed publication and unrelated domain blocked');
select t.ok(not app.cycle_is_public(t.c8(1395)) and exists(select from public.edge_blocklist where cycle_id=t.c8(1395))
  and t.tap139(1397,'approve')#>>'{card,extra_url}'='https://fees.lifecycle.example.org/terms',
  'TR15 preserve holds and show a single exact child evidence URL');
select t.ok(t.tap139(1397,'verify_steps')->>'status'='published','TR16 approved child link publishes');
select t.ok((select evidence_approved=array['https://fees.lifecycle.example.org/terms']
   from public.publication_version where cycle_id=t.c8(1397)) and
   (select not ('fees.lifecycle.example.org'=any(allowed_subdomains)) from public.organisation where id=t.u8('0a')),
   'TR17 domain was not expanded');
select t.tap139(1398,'approve');
update public.cycle_evidence set quote='Deadline changed.' where cycle_id=t.c8(1398);
update app.cycle_review set expires_at=now()-interval '1 minute' where cycle_id=t.c8(1399);
select t.ok(t.tap139(1398,'verify')->>'status'='stale' and t.tap139(1399,'approve')->>'status'='stale'
  and not app.cycle_is_public(t.c8(1398)),'TR18 changed evidence and expired approval block');
select t.mk8(1401,now()+interval '1 month'),t.mk8(1402,now()+interval '1 month');
update public.cycle set eligible_residence=case when id=t.c8(1401) then '{US}'::text[] else '{NG,GH}'::text[] end
  where id in (t.c8(1401),t.c8(1402));
select t.prepare139(1401),t.prepare139(1402);
select t.ok(t.tap139(1401,'approve')->>'status'='blocked' and t.tap139(1402,'approve')->>'status'='approved',
  'TR19 explicit residence rules must include Nigeria');
update public.staff set role='editor' where user_id=t.u8('a1');
select t.ok(t.tap139(1400,'approve')->>'status'='forbidden','TR20 revoked staff permissions take effect immediately');
rollback;
