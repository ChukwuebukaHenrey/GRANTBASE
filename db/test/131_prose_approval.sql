-- Fictional, offline notice. Exercise the intake and publication transaction.
begin;
reset role;
select set_config('request.jwt.claims','',true);
select repeat('a',64) as chat,repeat('b',64) as nonce,extract(epoch from now())::bigint as sent,
  'https://fund.org.ng/notice' as link, '00000000-0000-0000-0000-0000000000a1' as actor \gset
select app.bind_scholarship_admin(:'chat',:'actor');
insert into public.organisation(name,official_domain,allowed_subdomains,verified_at)
  values('Test Study Fund','fund.org.ng','{apply.fund.org.ng}',now()) returning id as org \gset
insert into public.source(name,organisation_id,url,kind,is_primary,permission_status,permission_basis,permission_note)
  values('Synthetic prose',:'org',:'link','official_page',true,'allowed','written_permission','Offline synthetic permission')
  returning id as src \gset
select app.enable_intake_page(:'src');
select revision as rev from public.telegram_intake_sources() where id=:'src' \gset
select replace(replace($draft$
{
  "url": "https://fund.org.ng/notice",
  "apply_url": "https://fund.org.ng/apply",
  "original_url": "https://fund.org.ng/notice",
  "title": "Test Study Fund Research Grant",
  "kind": "grant",
  "organiser": "Test Study Fund",
  "eligibility": "Nigerian students in Engineering or Computer Science",
  "funding": "a grant of NGN 500000",
  "fee_required": true,
  "deadline_on": "DATE",
  "quotes": {
    "eligibility": "Nigerian students studying engineering or computer science may apply.",
    "funding": "Successful applicants will receive a grant of NGN 500,000.",
    "deadline": "Applications close on DAY.",
    "fee": "The application fee is NGN 2,500.",
    "title": "Test Study Fund Research Grant",
    "organiser": "Test Study Fund invites applications for its research grant.",
    "fields": "Nigerian students studying engineering or computer science may apply.",
    "documents": "Upload your CV and research proposal.",
    "route": "Submit your application through the online portal.",
    "apply_url": "https://fund.org.ng/apply"
  },
  "flags": [],
  "confidence": "high",
  "lines": {
    "title": 1,
    "organiser": 2,
    "eligibility": 3,
    "fields": 3,
    "funding": 4,
    "fee": 5,
    "documents": 7,
    "route": 8,
    "apply_url": 8,
    "deadline": 6
  },
  "profile": {
    "nationality": "Nigeria",
    "fields": "Engineering or Computer Science",
    "applicationCost": "NGN 2500",
    "contact": null,
    "deadlineWAT": "DATE · time not stated",
    "level": null,
    "age": null,
    "degree": null,
    "year": null,
    "visa": null,
    "relocation": null
  },
  "guide": {
    "route": "Direct application",
    "summary": "Test Study Fund offers a grant of NGN 500000. Nigerian students in Engineering or Computer Science can apply.",
    "watchOut": "Application fee of NGN 2500. Confirm any unlisted visa or moving costs before you commit.",
    "steps": [
      {
        "text": "Upload these documents for your application — CV and research proposal.",
        "url": "https://fund.org.ng/notice",
        "source": "Official page · line 7"
      },
      {
        "text": "Use the organiser’s online portal to submit your application.",
        "url": "https://fund.org.ng/notice",
        "source": "Official page · line 8"
      },
      {
        "text": "Confirm submission by DAY. The closing time is unstated.",
        "url": "https://fund.org.ng/notice",
        "source": "Official page · line 6"
      }
    ]
  },
  "parser": "prose-v1",
  "fingerprint": "fb76b183ce3b05322f7712e201889c002e0f7c014e28e05cb04ae0129a2cdb15"
}
$draft$,'DATE',(current_date+45)::text),'DAY',to_char(current_date+45,'FMDD FMMonth YYYY'))::jsonb as doc \gset
select t.ok(app.scholarship_ready(:'doc','Test Study Fund')
  and not app.scholarship_ready(:'doc','Substituted organiser')
  and not has_function_privilege('service_role','app.prose_issue(jsonb)','execute'),'PA01 private evidence gate');
select t.ok(app.scholarship_ready(
    replace(replace(replace(:'doc','Research Grant',initcap(kind)),'research grant',kind),'"kind": "grant"','"kind": "'||kind||'"')::jsonb,
    'Test Study Fund'),'PA01b supported type '||kind)
from unnest(array['scholarship','internship','fellowship']) kind;
select t.ok(not app.scholarship_ready(bad,'Test Study Fund') and app.intake_issue(bad) is not null,
  'PA02 refuse '||name)
from (values
  ('relabel paid as free',:'doc'::jsonb||'{"fee_required":false}'),
  ('relabel paid as unknown',:'doc'::jsonb||'{"fee_required":null}'),
  ('swapped fee',jsonb_set(:'doc','{quotes,fee}','"Application fee of GBP 2500."')),
  ('missing fee state',:'doc'::jsonb-'fee_required'),
  ('lost fee line',:'doc'::jsonb#-'{lines,fee}'),
  ('missing fingerprint',:'doc'::jsonb-'fingerprint'),
  ('changed parser',:'doc'::jsonb-'parser'),
  ('missing deadline',:'doc'::jsonb-'deadline_on'),
  ('invalid date',:'doc'::jsonb||'{"deadline_on":"2027-02-30"}'),
  ('expired date',:'doc'::jsonb||jsonb_build_object('deadline_on',current_date-1)),
  ('time silently lost',jsonb_set(:'doc','{quotes,deadline}',to_jsonb('Deadline: '||(current_date+45)::text||'T18:00Z'))),
  ('wrong WAT date',jsonb_set(:'doc','{profile,deadlineWAT}','"today"')),
  ('title qualification omitted',replace(:'doc','Research Grant','Undergraduate Grant')::jsonb),
  ('incorrect provider notice',jsonb_set(:'doc','{quotes,organiser}','"Test Study Fund invites applications for its annual fellowship."')),
  ('different award type',:'doc'::jsonb||'{"kind":"internship"}'),
  ('inflated funding',:'doc'::jsonb||'{"funding":"a grant of NGN 5000000"}'),
  ('negated funding',jsonb_set(:'doc','{quotes,funding}','"No grant of NGN 500000."')),
  ('added qualifications',jsonb_set(:'doc','{profile,level}','"masters"')),
  ('added nationality',jsonb_set(:'doc','{profile,nationality}','"International"')),
  ('missing eligibility',:'doc'::jsonb#-'{quotes,eligibility}'),
  ('expanded fields',jsonb_set(:'doc','{profile,fields}','"All disciplines"')),
  ('restricted fields',jsonb_set(:'doc','{quotes,fields}','"Fields: Medicine"')),
  ('ineligible',jsonb_set(:'doc','{quotes,eligibility}','"Nigerian students cannot apply."')),
  ('redirect destination',replace(:'doc','fund.org.ng/apply','fund.org.ng/redirect/apply')::jsonb),
  ('swapped portal',:'doc'::jsonb||'{"apply_url":"https://fund.org.ng/other"}'),
  ('different claim',jsonb_set(:'doc','{guide,summary}','"All costs guaranteed."')),
  ('different cost',jsonb_set(:'doc','{guide,watchOut}','"No application fee."')),
  ('missing guide',:'doc'::jsonb-'guide'),
  ('different step',jsonb_set(:'doc','{guide,steps,1,text}','"Email your application to a different address."')),
  ('different line',jsonb_set(:'doc','{lines,documents}','5')),
  ('different document',jsonb_set(:'doc','{quotes,documents}','"Upload your CV."')),
  ('public quote injection',jsonb_set(:'doc','{profile,aside}','"Do not publish"')),
  ('extra step data',jsonb_set(:'doc','{guide,steps,0,quote}','"Do not publish"')),
  ('unresolved checks',:'doc'::jsonb||'{"flags":["unreviewed"]}'),
  ('invalid correction',:'doc'::jsonb||'{"corrections":[{"field":"fee","line":3,"value":"NGN 2500"}]}')
) invalid(name,bad);
select jsonb_set(jsonb_set(jsonb_set(jsonb_set(:'doc'::jsonb#-'{lines,fee}','{fee_required}','null'),
  '{profile,applicationCost}','null'),'{quotes,fee}','null'),'{guide,watchOut}',
  '"Application fee unknown. Confirm any unlisted visa or moving costs before you commit."') as unknown_fee \gset
select jsonb_set(jsonb_set(jsonb_set(jsonb_set(:'doc','{fee_required}','false'),
  '{profile,applicationCost}','"No application fee"'),'{quotes,fee}','"Applying is free."'),'{guide,watchOut}',
  '"No application fee. Confirm any unlisted visa or moving costs before you commit."') as free_fee \gset
select t.ok(app.scholarship_ready(:'unknown_fee','Test Study Fund') and app.scholarship_ready(:'free_fee','Test Study Fund')
  and not app.scholarship_ready(jsonb_set(:'free_fee','{quotes,fee}','"Free to apply unless an admission fee is due."'),'Test Study Fund'),
  'PA03 unknown and explicit free supported, conditional costs held');
select jsonb_set(:'doc','{quotes,fee}','"Application charge: NGN 2,500."') as suggestion \gset
select t.ok(not app.scholarship_ready(:'suggestion','Test Study Fund')
  and app.scholarship_ready(:'suggestion'::jsonb||'{"corrections":[{"field":"fee","line":5,"value":"NGN 2500"}]}','Test Study Fund'),
  'PA04 exact reviewed suggestion');
-- Legacy guide cards retain exact matching for the four original quotes.
select jsonb_set(jsonb_set(jsonb_set(:'free_fee'::jsonb-array['parser','fingerprint','profile'],
  '{quotes,eligibility}','"Open to Nigerian students in all fields of study."'),
  '{quotes,funding}','"Full tuition and a monthly stipend."'),'{quotes,fee}','"No application fee."')
  ||'{"eligibility":"Open to Nigerian students in all fields of study.","funding":"Full tuition and a monthly stipend."}' as legacy \gset
select t.ok(app.intake_issue(:'legacy') is null and app.scholarship_ready(:'legacy','Test Study Fund')
  and not app.scholarship_ready(:'legacy'::jsonb||'{"fee_required":true}','Test Study Fund'),
  'PA04b existing approved guide path still requires verified free applications');
select public.queue_telegram_intake(:'chat',201,:sent,array[:'link']);
select id as task from app.telegram_intake where update_id=201 \gset
select public.take_telegram_intake(:'chat',:'nonce',:'task')->>'lease' as lease \gset
savepoint before_card;
select t.ok(public.stage_telegram_intake(:'chat',:'task',:'lease',:'src',:'rev',:'unknown_fee')='pending','PA05 unknown fee card');
select public.take_telegram_intake(:'chat',:'nonce',:'task')#>>'{payload,id}' as card \gset
select public.decide_scholarship(:'card',:'nonce',:'chat','approve_checked',null) as decision \gset
select t.ok(:'decision'::jsonb->>'status'='published' and exists(
  select from public.v_public_cycle where cycle_id=(:'decision'::jsonb->>'cycle_id')::uuid
    and doc->>'fee_required'='false' and doc->>'fee_note' like '%unconfirmed%' and not (doc->'source_lines' ? 'fee'))
  and not exists(select from public.cycle_evidence where cycle_id=(:'decision'::jsonb->>'cycle_id')::uuid and field='fee'),
  'PA06 no free badge, fee assertion or invented evidence for unknown cost');
rollback to before_card;
select t.ok(public.stage_telegram_intake(:'chat',:'task',:'lease',:'src',:'rev',:'doc')='pending','PA07 verified paid card');
select public.take_telegram_intake(:'chat',:'nonce',:'task')#>>'{payload,id}' as card \gset
select t.ok(public.decide_scholarship(:'card',repeat('d',64),:'chat','approve_checked',null)->>'status'='denied'
  and not exists(select from public.cycle where official_url=:'link'),'PA08 no approval on a different card');
savepoint before_approval;
update app.scholarship_candidate set candidate=jsonb_set(candidate,'{guide,steps,0,text}','"Do something else."') where id=:'card';
select t.ok(public.decide_scholarship(:'card',:'nonce',:'chat','approve_checked',null)->>'status'='review',
  'PA09 independent recheck at approval');
rollback to before_approval;
insert into public.cycle(programme_id,label,official_url,apply_url,risk_score)
  select id,'Earlier risk','https://fund.org.ng/older','https://fund.org.ng/apply',30 from public.programme limit 1;
select t.ok(public.decide_scholarship(:'card',:'nonce',:'chat','approve_checked',null)->>'status'='stale',
  'PA10 another active cycle at the same portal');
rollback to before_approval;
insert into public.cycle(programme_id,label,official_url,apply_url,risk_score)
  select id,'Earlier risk','https://fund.org.ng/older','https://apply.fund.org.ng/apply',30 from public.programme limit 1;
select t.ok(public.decide_scholarship(:'card',:'nonce',:'chat','approve_checked',null)->>'status'='review'
  and not exists(select from public.cycle where official_url=:'link'),
  'PA10b fee approval cannot mask inherited risk from a recognised subdomain');
rollback to before_approval;
select public.decide_scholarship(:'card',:'nonce',:'chat','approve_checked',null) as decision \gset
select (:'decision'::jsonb->>'cycle_id')::uuid as cid \gset
select t.ok(:'decision'::jsonb->>'status'='published' and exists(
  select from public.v_public_cycle where cycle_id=:'cid' and doc->>'type'='grant' and doc->>'fee_required'='true'
    and doc->>'fee_note'='NGN 2500' and doc->'disciplines'='["engineering","computing"]'
    and doc->>'eligibility_summary'=:'doc'::jsonb->>'eligibility' and doc->>'benefit'=:'doc'::jsonb->>'funding'
    and doc->'evidence'='[]' and not doc ?| array['quotes','fingerprint','corrections'])
  and exists(select from public.publication_version where cycle_id=:'cid' and risk_score=50 and approved_by=:'actor')
  and exists(select from public.admin_event where actor=:'actor' and entity_id=:'card' and action='published')
  and exists(select from public.cycle_evidence where cycle_id=:'cid' and field='fee' and quote='The application fee is NGN 2,500.'),
  'PA11 paid risk, audit and private original fee quote retained');
select t.ok(public.ingest_scholarship(:'src',:'doc')='duplicate' and
  public.decide_scholarship(:'card',:'nonce',:'chat','approve_checked',null)->>'status'='already_decided',
  'PA12 replay creates no second listing');
select t.ok(app.cycle_snapshot(:'cid')->'evidence'='[]' and not (app.cycle_snapshot(:'cid') ? 'application_guide'),
  'PA13 later versions cannot expose private quotes or inherit an obsolete guide');
rollback;
