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
-- Match the registration fixture in scripts/test/verified-path.test.ts.
select replace(replace(replace($draft$
{
  "url":"https://fund.org.ng/notice","original_url":"https://fund.org.ng/notice","apply_url":"https://fund.org.ng/register",
  "title":"Test Study Fund Hackathon","kind":"hackathon","organiser":"Test Study Fund",
  "eligibility":"Nigerian students","funding":"a cash prize of NGN 500000 for winners",
  "fee_required":false,"deadline_on":"DATE","deadline_at":"DATET23:30:00.000Z",
  "quotes":{
    "eligibility":"The hackathon is open to Nigerian students in all disciplines.",
    "funding":"Winners receive a cash prize of NGN 500,000.",
    "deadline":"Registration closes on DAY at 23:30 GMT.",
    "fee":"No application fee.","title":"Test Study Fund Hackathon","organiser":"Test Study Fund organises a hackathon.",
    "fields":"The hackathon is open to Nigerian students in all disciplines.",
    "documents":"Prepare your pitch deck and project description.",
    "route":"Register now","apply_url":"https://fund.org.ng/register"
  },
  "lines":{"title":1,"organiser":2,"eligibility":3,"fields":3,"funding":4,"fee":5,"documents":7,"route":8,"apply_url":8,"deadline":6},
  "profile":{"nationality":"Nigeria","fields":"All disciplines","applicationCost":"No application fee","deadlineWAT":"NEXT 00:30 WAT",
             "contact":null,"level":null,"age":null,"degree":null,"year":null,"visa":null,"relocation":null},
  "guide":{
    "route":"Direct registration",
    "summary":"Test Study Fund offers a cash prize of NGN 500000 for winners. Nigerian students can apply across disciplines.",
    "watchOut":"No application fee. Confirm any unlisted visa or moving costs before you commit.",
    "steps":[
      {"text":"Prepare the required pitch deck and project description.","url":"https://fund.org.ng/notice","source":"Official page · line 7"},
      {"text":"On the organiser’s notice, select “Register now” to register.","url":"https://fund.org.ng/notice","source":"Official page · line 8"},
      {"text":"Complete registration by NEXT 00:30 WAT.","url":"https://fund.org.ng/notice","source":"Official page · line 6"}
    ]
  },
  "flags":[],"confidence":"high","parser":"prose-v1","fingerprint":"cfd3c403bbfe06419fb2940d3c9ef5ea39dae30bc4102a034966ac235677af19"
}
$draft$,'DATE',(current_date+45)::text),'NEXT',(current_date+46)::text),'DAY',to_char(current_date+45,'FMDD FMMonth YYYY'))::jsonb as doc \gset
select t.ok(app.scholarship_ready(:'doc','Test Study Fund') and app.intake_issue(:'doc') is null
  and not has_function_privilege('service_role','app.prose_steps(jsonb,text)','execute'),'VP01 private hackathon gate');
select t.ok(not app.scholarship_ready(bad,'Test Study Fund') and app.intake_issue(bad) is not null,
  'VP02 refuse '||name)
from (values
  ('changed type',:'doc'::jsonb||'{"kind":"grant"}'),
  ('mixed title',replace(:'doc','Fund Hackathon','Fund Hackathon Scholarship')::jsonb),
  ('provider describes a grant',replace(:'doc','organises a hackathon','organises a grant')::jsonb),
  ('eligibility for a grant',replace(:'doc','The hackathon is','The grant is')::jsonb),
  ('eligibility abroad',replace(:'doc','Nigerian students','Canadian students')::jsonb),
  ('lost prize qualifier',replace(:'doc',' for winners','')::jsonb),
  ('unproved project materials',jsonb_set(:'doc','{quotes,documents}','"Prepare your CV."')),
  ('wrong clock',replace(:'doc','Registration closes','Applications close')::jsonb),
  ('expired',:'doc'::jsonb||jsonb_build_object('deadline_on',current_date-1)),
  ('different time',replace(:'doc','23:30 GMT','23:30 WAT')::jsonb),
  ('wrong destination',replace(:'doc','fund.org.ng/register','other.org.ng/register')::jsonb),
  ('missing route',:'doc'::jsonb#-'{quotes,route}'),
  ('unrelated link',jsonb_set(:'doc','{lines,apply_url}','5')),
  ('mislabelled action',jsonb_set(:'doc','{quotes,route}','"Apply now"'))
) invalid(name,bad);
select public.queue_telegram_intake(:'chat',601,:sent,array[:'link']);
select id as task from app.telegram_intake where update_id=601 \gset
select public.take_telegram_intake(:'chat',:'nonce',:'task')->>'lease' as lease \gset
select t.ok(public.stage_telegram_intake(:'chat',:'task',:'lease',:'src',:'rev',:'doc')='pending','VP03 owner decision required');
select public.take_telegram_intake(:'chat',:'nonce',:'task')#>>'{payload,id}' as card \gset
select public.decide_scholarship(:'card',:'nonce',:'chat','approve_checked',null) as decision \gset
select t.ok(:'decision'::jsonb->>'status'='published' and exists(
  select from public.v_public_cycle where cycle_id=(:'decision'::jsonb->>'cycle_id')::uuid
    and doc->>'type'='hackathon' and doc->>'eligibility_summary'='Nigerian students'
    and doc->>'benefit'='a cash prize of NGN 500000 for winners'
    and (doc->>'deadline_at')::timestamptz=(:'doc'::jsonb->>'deadline_at')::timestamptz
    and doc->>'apply_url'='https://fund.org.ng/register' and doc->'application_guide'->'steps'=:'doc'::jsonb#>'{guide,steps}'
    and not doc ?| array['quotes','fingerprint']),
  'VP04 verified registration, category, prize, eligibility, time and steps publish together');
rollback;
