-- Entirely synthetic fixtures. The rule, publication and any builds roll back.
begin;
select t.as_owner();
select t.mk8(1717,now()+interval '1 year'), t.mk8(1718,now()+interval '1 year'), t.mk8(1719,now()+interval '1 year');
update public.cycle_evidence set field='eligibility.level',quote='Only 200L and 300L students may apply.'
  where cycle_id=t.c8(1717);
update public.cycle_evidence set field='eligibility',quote='Applicants must be Nigerian citizens.'
  where cycle_id=t.c8(1718);
insert into public.eligibility_spec(cycle_id,rule) values(t.c8(1719),'{"kind":"all","children":[]}');
select t.ok(not has_function_privilege('anon','public.propose_editor_eligibility(uuid,text,bigint,text,text[])','execute')
  and not has_function_privilege('anon','public.verify_editor_eligibility(uuid,text,bigint,text,text[])','execute')
  and not has_function_privilege('anon','public.editor_eligibility_coverage()','execute'),
  'R01 no anonymous eligibility administration');
select t.as_user('authenticated',t.u8('b1'));
select t.refused('select public.propose_editor_eligibility(null,null,null,null,null)','GB020','R02 member proposal refused');
select t.refused('select public.verify_editor_eligibility(null,null,null,null,null)','GB020','R03 member review refused');
select t.refused('select public.editor_eligibility_coverage()','GB020','R04 staff counts private');
select t.as_user('authenticated',t.u8('e1'));
do $review$
declare
  cid uuid:=t.c8(1717); other uuid:=t.c8(1718);
  proof bigint:=(select id from public.cycle_evidence where cycle_id=cid);
  foreign_proof bigint:=(select id from public.cycle_evidence where cycle_id=other);
  rev text:=public.load_editor_draft(cid)->>'revision';
  initial jsonb:=public.editor_eligibility_coverage();
  proposed jsonb; checked jsonb; published jsonb; refreshed jsonb;
  call_sql text:='select public.propose_editor_eligibility(%L,%L,%L,%L,%L)';
  review_sql text:='select public.verify_editor_eligibility(%L,%L,%L,%L,%L)';
begin
  perform t.refused(format(call_sql,cid,rev,foreign_proof,'level','{200L}'),'GB084','R05 quote must belong to the same cycle');
  perform t.refused(format(call_sql,cid,rev,proof,'citizenship','{NG}'),'GB084','R06 field-specific quote cannot back another criterion');
  perform t.refused(format(call_sql,cid,rev,proof,'level','{any}'),'GB083','R07 wildcard does not establish eligibility');
  perform t.refused(format(call_sql,cid,rev,proof,'level','{ZZZ}'),'GB083','R08 unknown study levels rejected');
  perform t.refused(format(call_sql,cid,rev,proof,'age','{19}'),'GB083','R09 unsupported types rejected');
  perform t.refused(format(call_sql,cid,rev,proof,'level','{}'),'GB083','R10 empty code list rejected');
  perform t.refused(format(call_sql,t.c8(1719),public.load_editor_draft(t.c8(1719))->>'revision',proof,'level','{200L}'),
    'GB082','R11 legacy rules protected');
  proposed:=public.propose_editor_eligibility(cid,rev,proof,'level','{300L,200L}');
  perform t.ok(proposed->>'verified'='false' and proposed->>'revision'<>rev
    and proposed#>'{rule,pred,value}'='["200L","300L"]'::jsonb
    and proposed#>>'{rule,evidence,quote}'='Only 200L and 300L students may apply.'
    and (public.editor_eligibility_coverage()->>'pending')::int=(initial->>'pending')::int+1,
    'R12 proposal copies the saved evidence and records a pending rule');
  perform t.refused(format(call_sql,cid,rev,proof,'level','{200L}'),'GB080','R13 stale proposal refused');
  perform t.refused(format(review_sql,cid,proposed->>'revision',proof,'level','{200L,300L}'),'GB041','R14 no self-review');
  perform t.refused(format('select public.publish_cycle(%L)',cid),'GB086','R15 legacy publication cannot skip rule review');
  perform t.as_user('authenticated',t.u8('e2'));
  perform t.refused(format('update public.eligibility_spec set verified=true,second_encoded_by=auth.uid() where cycle_id=%L',cid),
    'GB085','R16 direct table update cannot bypass independent re-entry');
  perform t.refused(format(review_sql,cid,rev,proof,'level','{200L,300L}'),'GB080','R17 stale verification refused');
  perform t.refused(format(review_sql,cid,proposed->>'revision',proof,'level','{200L}'),'GB085','R18 independently entered values must agree');
  checked:=public.verify_editor_eligibility(cid,proposed->>'revision',proof,'level','{200L,300L}');
  perform t.ok(checked->>'verified'='true' and (select encoded_by=t.u8('e1') and second_encoded_by=t.u8('e2')
    from public.eligibility_spec where cycle_id=cid) and public.editor_eligibility_coverage()=initial,
    'R19 signed-in reviewer verifies without publishing');
  published:=public.publish_editor_draft(cid,checked->>'revision');
  perform t.ok((public.editor_eligibility_coverage()->>'verified')::int=(initial->>'verified')::int+1,
    'R20 coverage counts approved snapshots');
  update public.cycle_evidence set quote='Only 300L students may apply.' where id=proof;
  perform t.ok((select not verified and second_encoded_by is null from public.eligibility_spec where cycle_id=cid)
      and (select not jsonb_path_exists(doc,'$.**.quote') and doc#>>'{eligibility,rule,evidence,quote_hash}'='228c78811f37f39609dfce6440200536782cc9823ec5fd4894b92c303fe1ed7b'
          from public.v_public_cycle where cycle_id=cid), 'R21 edited quotation invalidates working rule only');
  perform t.refused(format('select public.publish_editor_draft(%L,%L)',cid,public.load_editor_draft(cid)->>'revision'),
    'GB086','R22 changed proof cannot be silently published');
  refreshed:=public.propose_editor_eligibility(cid,public.load_editor_draft(cid)->>'revision',proof,'level','{300L}');
  perform t.as_user('authenticated',t.u8('e1'));
  checked:=public.verify_editor_eligibility(cid,refreshed->>'revision',proof,'level','{300L}');
  perform t.ok(checked->>'verified'='true' and (checked->>'version')::int>1,'R23 new proof supports fresh two-person review');
  delete from public.cycle_evidence where id=proof;
  perform t.ok((select not verified and second_encoded_by is null from public.eligibility_spec where cycle_id=cid),
    'R24 removed proof invalidates working rule');
  perform t.refused(format(review_sql,cid,public.load_editor_draft(cid)->>'revision',proof,'level','{300L}'),
    'GB084','R25 removed proof cannot be reviewed');
  proposed:=public.propose_editor_eligibility(other,public.load_editor_draft(other)->>'revision',foreign_proof,'citizenship','{NG}');
  perform t.ok(proposed#>>'{rule,pred,field}'='citizenship','R26 Nigerian citizenship supports a specific official quote');
  update public.cycle set completeness='complete' where id=cid;
  perform t.refused(format(call_sql,cid,public.load_editor_draft(cid)->>'revision',proof,'level','{300L}'),
    'GB087','R27 new entries cannot certify complete eligibility');
  update public.cycle set completeness='complete' where id=other;
  perform t.refused(format('select public.publish_cycle(%L)',other),'GB087','R28 managed criteria must stay partial at publication');
end $review$;
rollback;
