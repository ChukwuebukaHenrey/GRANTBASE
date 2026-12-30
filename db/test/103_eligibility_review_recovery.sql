-- A closure or a quarantine must keep unfinished review visible without lifting the hold.
begin;
select t.as_owner();
select t.mk8(2020,null);
update public.organisation set verified_at=now() where id=t.u8('0a');
update public.cycle set open_when_checked=true where id=t.c8(2020);
update public.cycle_evidence set field='eligibility.level',quote='Only 200L students may apply.'
  where cycle_id=t.c8(2020) returning id as proof \gset
insert into public.cycle_evidence(cycle_id,field,url,quote)
  values(t.c8(2020),'open_status','https://lifecycle.example.org/p2020','Registration is open.');
select t.as_user('authenticated',t.u8('e1'));
select public.editor_eligibility_coverage()->>'pending' as baseline \gset
select public.propose_editor_eligibility(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',:proof,'level','{200L}');
select t.as_user('authenticated',t.u8('e2'));
select public.verify_editor_eligibility(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',:proof,'level','{200L}');
select t.as_user('authenticated',t.u8('a1'));
select public.publish_editor_draft(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',true)->>'version_id' as original \gset
select t.as_user('authenticated',t.u8('e1'));
update public.cycle_evidence set quote='Only 300L students may apply.' where id=:proof;
select public.propose_editor_eligibility(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',:proof,'level','{300L}')->>'revision' as proposed \gset
select t.as_owner();
savepoint pending;

select public.expire_cycles(now()+interval '168 hours');
select t.as_user('authenticated',t.u8('e1'));
select t.ok((public.editor_eligibility_coverage()->>'pending')::int=:baseline+1,
  'ER01 the weekly registration hold keeps the pending correction visible');
select public.load_editor_draft(t.c8(2020))->>'revision' as held \gset
select t.refused(format($$select public.verify_editor_eligibility(t.c8(2020),%L,%L,'level','{300L}')$$,:'held',:proof),
  'GB041','ER02 a hold does not permit self-review');
select t.as_user('authenticated',t.u8('e2'));
select t.refused(format($$select public.verify_editor_eligibility(t.c8(2020),%L,%L,'level','{300L}')$$,:'proposed',:proof),
  'GB080','ER03 reviewers must reload after expiry');
select public.verify_editor_eligibility(t.c8(2020),:'held',:proof,'level','{300L}')->>'revision' as verified \gset
select t.ok((public.editor_eligibility_coverage()->>'pending')::int=:baseline
  and not exists(select from public.v_public_cycle where cycle_id=t.c8(2020))
  and (select status='quarantined' from public.cycle where id=t.c8(2020)),
  'ER04 a second editor can finish the review without releasing the hold');
select t.refused(format($$select public.propose_editor_eligibility(t.c8(2020),%L,%L,'level','{100L}')$$,:'verified',:proof),
  'GB082','ER05 a checked rule cannot be replaced during quarantine');
select t.refused(format('select public.publish_editor_draft(t.c8(2020),%L,true)',:'verified'),
  'GB020','ER06 only an administrator can recheck registration');
select t.as_user('authenticated',t.u8('a1'));
select t.refused(format('select public.publish_editor_draft(t.c8(2020),%L,false)',:'verified'),
  'GB024','ER07 a fresh registration check remains required');
-- The organiser has now supplied a closing date. Publish the corrected snapshot through the editor API.
select public.load_editor_draft(t.c8(2020)) as doc \gset
select public.save_editor_draft(t.c8(2020),:'verified',:'doc'::jsonb#>'{cycle,programme}',
  (:'doc'::jsonb->'cycle') || jsonb_build_object('deadline_on',current_date+30,'open_when_checked',false),
  (:'doc'::jsonb->'evidence') || jsonb_build_object('field','deadline','url','https://lifecycle.example.org/p2020',
    'quote','Applications close on the date shown.'))->>'revision' as corrected \gset
select public.publish_editor_draft(t.c8(2020),:'corrected');
select t.ok((select snapshot#>>'{eligibility,rule,pred,value,0}'='200L' from public.publication_version where id=:original)
  and (select doc#>>'{eligibility,rule,pred,value,0}'='300L' and version_id<>:original
       from public.v_public_cycle where cycle_id=t.c8(2020)),
  'ER08 only explicit admin publication exposes the correction and keeps the previous snapshot intact');
rollback to pending;

select public.submit_report(t.c8(2020),'scam','check','reporter-1');
select public.submit_report(t.c8(2020),'scam','check','reporter-2');
select t.as_user('authenticated',t.u8('e2'));
select public.verify_editor_eligibility(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',:proof,'level','{300L}');
select t.refused($$select public.publish_cycle(t.c8(2020))$$,'GB032','ER09 report quarantine still requires an admin');
select t.ok(exists(select from public.edge_blocklist where cycle_id=t.c8(2020))
  and (select count(*)=2 from public.report where cycle_id=t.c8(2020) and cleared_at is null and status='open'),
  'ER10 rule verification preserves the link block and open reports');
rollback to pending;

update public.cycle set open_when_checked=false, deadline_at=now()+interval '1 day' where id=t.c8(2020);
-- Simulate another published cycle closing while an independent check is pending.
select t.as_user('authenticated',t.u8('a1'));
select public.verify_editor_eligibility(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',:proof,'level','{300L}');
select public.publish_editor_draft(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision');
update public.cycle_evidence set quote='Only 400L students may apply.' where id=:proof;
select t.as_owner();
select public.expire_cycles(now()+interval '2 days');
select t.as_user('authenticated',t.u8('e1'));
select t.ok((public.editor_eligibility_coverage()->>'pending')::int=:baseline+1,
  'ER11 closed listings with changed evidence remain in the review queue');
select public.propose_editor_eligibility(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',:proof,'level','{400L}');
select t.as_user('authenticated',t.u8('e2'));
select public.verify_editor_eligibility(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',:proof,'level','{400L}');
select t.ok((select c.status='closed' and v.snapshot#>>'{eligibility,rule,pred,value,0}'='300L'
  from public.cycle c join public.publication_version v on v.cycle_id=c.id
  where c.id=t.c8(2020) order by v.id desc limit 1)
  and not exists(select from public.v_public_cycle where cycle_id=t.c8(2020)),
  'ER12 closed approval and rule stay in staff history only');
rollback to pending;

select t.as_user('authenticated',t.u8('e2'));
select public.withdraw_editor_draft(t.c8(2020),:'proposed','Organiser cancelled.');
select t.refused(format($$select public.verify_editor_eligibility(t.c8(2020),public.load_editor_draft(t.c8(2020))->>'revision',%L,'level','{300L}')$$,:proof),
  'GB082','ER13 withdrawal still ends independent review');
select t.ok((public.editor_eligibility_coverage()->>'pending')::int=:baseline,
  'ER14 withdrawn proposals stay out of the queue');
rollback;
