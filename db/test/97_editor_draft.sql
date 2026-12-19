-- 0016. Exercise PostgREST permissions through the same authenticated role the
-- console uses. Everything, including publication and any build records, rolls back.
begin;
select t.as_owner();
select t.ok(not has_function_privilege('anon','public.load_editor_draft(uuid)','execute')
    and not has_function_privilege('anon','public.save_editor_draft(uuid,text,jsonb,jsonb,jsonb)','execute')
    and not has_function_privilege('anon','public.publish_editor_draft(uuid,text,boolean)','execute'),
    'E01 anonymous callers cannot open, save or publish drafts');
select t.as_user('authenticated', t.u8('b1'));
select t.refused('select public.load_editor_draft(null)', 'GB020', 'E02 members cannot read draft data');
select t.refused('select public.save_editor_draft(null,null,null,null,null)', 'GB020', 'E03 members cannot create drafts');
select t.refused('select public.publish_editor_draft(null,null)', 'GB020', 'E04 members cannot publish drafts');

select t.as_user('authenticated', t.u8('e1'));
do $test$
declare
  programme jsonb := '{
    "name":"Editor test fund","slug":"editor-test-fund","type":"scholarship","disciplines":["engineering"],
    "org_id":"00000000-0000-0008-0000-00000000000a","official_home_url":"https://lifecycle.example.org/",
    "summary":"Test programme for Nigerian engineering students seeking study funding."}';
  cycle jsonb := '{
    "label":"Single","deadline_on":"2037-01-31","rolling":false,"open_when_checked":false,"funding_level":"full",
    "levels":["200L"],"eligible_states":[],"official_url":"https://lifecycle.example.org/editor-test",
    "fee_required":false,"risk_score":0,"status":"published","last_checked_at":"2030-01-01"}';
  evidence jsonb := '[{"field":"deadline","url":"https://lifecycle.example.org/editor-test","quote":"Closes on 31 January 2037."}]';
  -- A quote exceeding the database limit fails during insert, after the old
  -- evidence has been deleted and after the programme and cycle writes.
  bad jsonb := jsonb_set(evidence,'{0,quote}',to_jsonb(repeat('x',401)));
  saved jsonb;
  loaded jsonb;
  edited jsonb;
  approved jsonb;
  cid uuid;
begin
  begin
    perform public.save_editor_draft(null,null,programme,cycle,bad);
    raise exception 'FAIL: accepted invalid evidence';
  exception when check_violation then null; end;
  perform t.ok(not exists(select from public.programme where slug='editor-test-fund'),
      'E05 failed creation leaves no orphan programme');
  saved := public.save_editor_draft(null,null,programme,cycle,evidence);
  cid := (saved->>'cycle_id')::uuid;
  loaded := public.load_editor_draft(cid);
  perform t.ok(loaded->>'revision'=saved->>'revision' and loaded#>>'{cycle,programme,id}'=saved->>'programme_id'
      and loaded#>>'{cycle,status}'='draft' and loaded#>>'{cycle,last_checked_at}' is null
      and loaded#>>'{evidence,0,added_by}'=auth.uid()::text, 'E06 new drafts inherit real role and draft status');
  begin
    perform public.save_editor_draft(cid,saved->>'revision',programme || '{"name":"Discard me"}',cycle || '{"benefit":"Discard me"}',bad);
    raise exception 'FAIL: accepted invalid evidence during update';
  exception when check_violation then null; end;
  perform t.ok(public.load_editor_draft(cid)=loaded, 'E07 failed edit restores programme, cycle and original evidence');
  edited := public.save_editor_draft(cid,saved->>'revision',programme,cycle || '{"benefit":"Tuition"}',evidence);
  perform t.ok(edited->>'revision'<>saved->>'revision' and public.load_editor_draft(cid)->'evidence'=loaded->'evidence',
    'E08 accepted edit returns fresh revision and retains original proof');
  perform t.refused(format('select public.save_editor_draft(%L,%L,%L,%L,%L)',cid,saved->>'revision',programme,cycle,evidence),
     'GB080','E09 stale editor cannot overwrite the winner');
  perform t.refused(format('select public.publish_editor_draft(%L,%L)',cid,saved->>'revision'),
     'GB080','E10 stale approval cannot publish unseen changes');
  perform t.refused(format('select public.save_editor_draft(%L,null,%L,%L,%L)',cid,programme,cycle,evidence),
     'GB080','E11 revisions are required on edits');
  update public.cycle_evidence set quote='31 January 2037 is the closing date.' where cycle_id=cid;
  perform t.refused(format('select public.publish_editor_draft(%L,%L)',cid,edited->>'revision'),
     'GB080','E12 standalone evidence edits invalidate revision');
  edited := public.load_editor_draft(cid);
  update public.programme set name='Revised fund' where id=(saved->>'programme_id')::uuid;
  perform t.refused(format('select public.save_editor_draft(%L,%L,%L,%L,%L)',cid,edited->>'revision',programme,cycle,evidence),
     'GB080','E13 concurrent edits to a shared programme invalidate revision');
  approved := public.publish_editor_draft(cid,public.load_editor_draft(cid)->>'revision');
  perform t.ok(approved->>'revision'=public.load_editor_draft(cid)->>'revision'
    and (select doc->>'programme_name'='Revised fund' and doc->>'benefit'='Tuition'
         and version_id=(approved->>'version_id')::bigint from public.v_public_cycle where cycle_id=cid),
         'E14 publish uses the reviewed snapshot and returns new revision');
  edited := public.save_editor_draft(cid,approved->>'revision',programme,cycle || '{"risk_score":50}',evidence);
  perform t.refused(format('select public.publish_editor_draft(%L,%L)',cid,edited->>'revision'),
    'GB025','E15 high risk still requires admin publication');
  perform t.refused(format('select public.save_editor_draft(%L,%L,%L,%L,%L)',cid,edited->>'revision',programme,cycle,evidence),
    'GB033','E16 transactional save cannot lower risk as editor');
end $test$;

select t.as_owner();
select t.mk8(1616,null);
update public.organisation set verified_at=now() where id=t.u8('0a');
update public.cycle set open_when_checked=true where id=t.c8(1616);
update public.cycle_evidence set field='open_status', quote='Now accepting registrations.', retrieved_at=now()-interval '5 days'
  where cycle_id=t.c8(1616);
select t.as_user('authenticated', t.u8('a1'));
select t.refused($$select public.publish_editor_draft(t.c8(1616),public.load_editor_draft(t.c8(1616))->>'revision')$$,
   'GB024','E17 registration rechecks require explicit confirmation');
select t.ok((public.publish_editor_draft(t.c8(1616),public.load_editor_draft(t.c8(1616))->>'revision',true)->>'version_id') is not null,
   'E18 admin-confirmed official proof can be refreshed on publication');
select t.ok(not has_function_privilege('anon','public.withdraw_editor_draft(uuid,text,text)','execute'),
   'E19 anonymous callers cannot withdraw a listing');
select t.as_user('authenticated', t.u8('b1'));
select t.refused('select public.withdraw_editor_draft(null,null,null)', 'GB020', 'E20 members cannot withdraw a listing');
select t.as_user('authenticated', t.u8('e1'));
do $withdraw$
declare
  cid uuid := t.c8(1616);
  rev text := public.load_editor_draft(cid)->>'revision';
  result jsonb;
begin
  update public.cycle set benefit='Updated after a second review' where id=cid;
  perform t.refused(format('select public.withdraw_editor_draft(%L,%L,%L)',cid,rev,'Expired'),
    'GB080','E21 stale withdrawals cannot block a revised listing');
  rev := public.load_editor_draft(cid)->>'revision';
  perform t.refused(format('select public.withdraw_editor_draft(%L,%L,%L)',cid,rev,' '),
    'GB027','E22 withdrawing still requires a reason');
  perform t.ok(exists(select from public.v_public_cycle where cycle_id=cid),
    'E23 rejected withdrawals leave the approved listing public');
  result := public.withdraw_editor_draft(cid,rev,'Registration closed by organiser');
  perform t.ok(result->>'revision'<>rev and result->>'revision'=public.load_editor_draft(cid)->>'revision'
    and result ? 'notified' and public.load_editor_draft(cid)#>>'{cycle,status}'='withdrawn'
    and not exists(select from public.v_public_cycle where cycle_id=cid),
    'E24 a successful withdrawal unlists the cycle and returns its new revision');
  perform t.refused(format('select public.withdraw_editor_draft(%L,%L,%L)',cid,result->>'revision','Duplicate'),
    'GB080','E25 repeated withdrawals cannot change the original reason');
end $withdraw$;
rollback;

-- Isolated tests only. Synthetic organisation, time, user and cycle.
begin;
select t.as_owner();
select t.mk8(1626,null);
update public.organisation set verified_at=now() where id=t.u8('0a');
update public.cycle set open_when_checked=true where id=t.c8(1626);
update public.cycle_evidence set field='open_status', quote='Applications are open.' where cycle_id=t.c8(1626);
select t.as_user('authenticated', t.u8('a1'));
do $transition$
declare
  cid uuid:=t.c8(1626);
  current_draft jsonb:=public.load_editor_draft(cid);
  result jsonb;
  ev jsonb;
begin
  perform public.publish_editor_draft(cid,current_draft->>'revision',true);
  current_draft:=public.load_editor_draft(cid);
  result:=public.save_editor_draft(cid,current_draft->>'revision',current_draft#>'{cycle,programme}',
     (current_draft->'cycle') || '{"deadline_on":"2037-01-22","deadline_at":null,"open_when_checked":false}',current_draft->'evidence');
  perform t.ok((select (doc->>'open_when_checked')::boolean and deadline_at is null and doc->>'deadline_on' is null
       from public.v_public_cycle where cycle_id=cid),'E26 saving a date-only correction preserves the previously approved registration');
  perform t.refused(format('select public.publish_editor_draft(%L,%L)',cid,result->>'revision'),
    'GB024','E27 date-only corrections require a deadline quote');
  current_draft:=public.load_editor_draft(cid);
  ev:=jsonb_build_array(jsonb_build_object('field','deadline','url',current_draft#>>'{cycle,official_url}',
     'quote','Applications close on 22 January 2037.'));
  result:=public.save_editor_draft(cid,current_draft->>'revision',current_draft#>'{cycle,programme}',current_draft->'cycle',ev);
  perform public.publish_editor_draft(cid,result->>'revision',false);
  perform t.ok((select not (doc->>'open_when_checked')::boolean and deadline_at is null
     and doc->>'deadline_on'='2037-01-22' and doc#>>'{evidence,0,field}'='deadline'
     from public.v_public_cycle where cycle_id=cid),'E28 date-only correction changes the approved snapshot without a time');
end $transition$;
rollback;
