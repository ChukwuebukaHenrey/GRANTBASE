-- Reuse a prepared public query across roles, including a signed-in editor.
-- Staff can request the full version only through the existing RLS-protected table.
begin;
select t.as_owner();
select t.mk8(1381,now()+interval '2 months'),t.mk8(1382,now()+interval '2 months');
insert into public.cycle_evidence(cycle_id,field,url,quote)
  values(t.c8(1381),'other','https://lifecycle.example.org/p1381','Pay a fee of ₦1,000.'),
        (t.c8(1382),'other','https://lifecycle.example.org/p1382','No application fee.');
select t.publish8(1381,'a1'),t.publish8(1382,'a1');
select count(*) as total from public.v_public_cycle \gset
select version_id as version,snapshot_hash as original from public.v_public_cycle where cycle_id=t.c8(1381) \gset
prepare student_read as select count(*) as visible,
  count(*) filter (where jsonb_path_exists(doc,'$.**.quote') or jsonb_path_exists(doc,'$.**.quotes')) as copied
  from public.v_public_cycle;
execute student_read \gset
select t.ok(:copied >= 2 and (select doc#>>'{evidence,1,quote}'='Pay a fee of ₦1,000.' and
  not app.staging_digest_live(doc,now()) from public.v_public_cycle where version_id=:version),
  'PE01 digest and owner still read original approved evidence and withhold undeclared charges');

set local role anon;
execute student_read \gset
select t.ok(:visible=:total and :copied=0 and (select snapshot_hash=:'original' and doc->>'fee_review'='true'
  and doc#>>'{evidence,1,quote_hash}'='234a7a1b934a72c912aee71fd136a167b0269b632ec94ed0aacf7c56909a5502'
  and doc#>>'{evidence,1,url}'='https://lifecycle.example.org/p1381' and doc#>>'{evidence,0,field}'='deadline'
  and doc#>>'{evidence,1,retrieved_at}' is not null from public.v_public_cycle where version_id=:version)
  and (select doc->>'fee_review'='false' from public.v_public_cycle where cycle_id=t.c8(1382)),
  'PE02 anonymous rows retain counts, hashes, ordered links and the fee signal from evidence alone');
select t.ok(not has_table_privilege('anon','public.publication_version','select')
  and not has_table_privilege('anon','public.cycle_evidence','select')
  and not has_function_privilege('anon','public.email_context(uuid)','execute')
  and not has_function_privilege('anon','public.load_editor_draft(uuid)','execute'),
  'PE03 private history, editorial drafts and email data unavailable to anonymous callers');
select t.ok(app.public_references('{"fee_required":true,"eligibility":{"rule":{"children":[{"evidence":{"quote":"  ","quote_hash":"invalid"}},{"quotes":{"other":"private"}}]}}}') =
  '{"fee_required":true,"fee_review":true,"eligibility":{"rule":{"children":[{"evidence":{}},{}]}}}'::jsonb,
  'PE04 nested empty and untrusted evidence removed, confirmed fee always flagged');

select t.as_user('authenticated',t.u8('b1'));
execute student_read \gset
select t.ok(:visible=:total and :copied=0
  and not exists(select from public.publication_version where id=:version)
  and not exists(select from public.cycle_evidence where cycle_id=t.c8(1381)),
  'PE05 members receive the same projection and cannot access the private original');
select t.as_user('authenticated',t.u8('a1'));
execute student_read \gset
select t.ok(:visible=:total and :copied=0
  and exists(select from public.publication_version where id=:version and cycle_id=t.c8(1381)
    and snapshot_hash=:'original' and snapshot#>>'{evidence,1,quote}'='Pay a fee of ₦1,000.'),
  'PE06 staff on a student route see references only and can retrieve a pinned snapshot privately');
select t.as_user('service_role',null);
execute student_read \gset
select t.ok(:visible=:total and :copied>=2 and (select snapshot_hash=:'original'
  and doc#>>'{evidence,1,quote}'='Pay a fee of ₦1,000.' from public.v_public_cycle where version_id=:version),
  'PE07 internal service calls retain the original hash and text');
deallocate student_read;
rollback;
