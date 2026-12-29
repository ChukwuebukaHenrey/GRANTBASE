-- An owner may approve a documented fee, or a notice silent about cost.
-- Neither case is a free application. Scanner and legacy guide rules stay
-- separate. Source fragments are private and cannot serve as public copy.
create function app.prose_money(value text) returns text language sql immutable
set search_path=pg_catalog,pg_temp as $$
  select case m[1] when '₦' then 'NGN' when '£' then 'GBP' when '€' then 'EUR'
    when 'US$' then 'USD' else m[1] end || ' ' || replace(m[2],',','')
  from regexp_match(upper(value),
    '^(₦|£|€|US[$]|NGN|GBP|EUR|USD|CAD|AUD)\s*((?:[1-9]\d{0,2}(?:,\d{3}){1,3}|[1-9]\d{0,9})(?:\.\d{2})?)$') m
$$;

-- Preserve both the payment period and the benefit type. No general-purpose
-- text substitutions from the source are accepted in the annotation.
create function app.prose_benefit(value text) returns text language plpgsql immutable
set search_path=pg_catalog,pg_temp as $$
declare item text; items text[]:='{}'; m text[]; name text; period text; cash text;
begin
  value:=regexp_replace(lower(rtrim(value,'.!')),
    '^(?:(?:funding|benefits|award): |(?:successful|selected) (?:applicants|students|candidates|fellows|interns) (?:will )?receive |(?:recipients|fellows|interns|awardees|winners) (?:will )?receive |(?:this|the|each) (?:programme|scholarship|fellowship|internship|grant|award) (?:covers|provides|offers|includes) )','');
  foreach item in array string_to_array(coalesce(value,''),' and ') loop
    if item ~ '^full tuition( coverage| fees)?$' then item:='full tuition support';
    elsif item ~ '^(a )?(monthly )?stipend$' then item:=case when item like '%monthly%' then 'a monthly stipend' else 'a stipend' end;
    else
      m:=regexp_match(item,'^(?:a )?(monthly |annual )?(stipend|grant|award|salary|allowance|bursary|research grant|living allowance|travel allowance) of (.+?)( per month| per year| monthly| annually)?$');
      cash:=app.prose_money(m[3]);
      if cash is null or (m[1] is not null and m[4] is not null) then return null; end if;
      period:=coalesce(m[1],m[4]);
      name:=(case when period is null then '' when period like '%month%' then 'monthly ' else 'annual ' end)||m[2];
      item:=(case when name ~ '^[aeiou]' then 'an ' else 'a ' end)||name||' of '||cash;
    end if;
    if item=any(items) or cardinality(items)>=3 then return null; end if;
    items:=array_append(items,item);
  end loop;
  return nullif(array_to_string(items,' and '),'');
end $$;

-- General means explicitly open to all fields. Preserve the specific names
-- for readers and use the existing taxonomy only for discovery filters.
create function app.prose_disciplines(fields text) returns text[] language plpgsql immutable
set search_path=pg_catalog,pg_temp as $$
declare subject text; codes text[]:='{}'; code text;
begin
  if fields='All disciplines' then return array['general']; end if;
  foreach subject in array string_to_array(coalesce(fields,''),' or ') loop
    code:=case
      when subject='Agriculture' then 'agriculture'
      when subject in ('Architecture','Arts') then 'arts_design'
      when subject in ('Applied Mathematics','Natural Science','Biology','Chemistry','Mathematics','Physics','Science','STEM') then 'sciences'
      when subject in ('Business','Business Administration','Finance') then 'business'
      when subject in ('Civil Engineering','Electrical Engineering','Engineering','Mechanical Engineering') then 'engineering'
      when subject in ('Climate Science','Conservation','Environmental Science') then 'environment'
      when subject in ('Computer Science','Information Technology','Technology') then 'computing'
      when subject='Data Science' then 'ai_data'
      when subject in ('Economics','Social Sciences') then 'social_sciences'
      when subject='Education' then 'education'
      when subject in ('Health Sciences','Medicine','Nursing','Public Health') then 'medicine_health'
      when subject='Humanities' then 'humanities'
      when subject='Law' then 'law' end;
    if code is null then return null; end if;
    if not code=any(codes) then codes:=array_append(codes,code); end if;
  end loop;
  if cardinality(codes) between 1 and 5 then return codes; end if;
  return null;
end $$;

create function app.prose_materials(value text) returns text language plpgsql immutable
set search_path=pg_catalog,pg_temp as $$
declare item text; items text[]:='{}'; n int;
begin
  foreach item in array regexp_split_to_array(lower(coalesce(value,'')),',\s*(?:and )?| and ') loop
    item:=regexp_replace(item,'^(your|a|an|the) ','');
    case
      when item in ('cv','résumé','resume','curriculum vitae') then item:='CV';
      when item='transcript' then item:='academic transcript';
      when item='transcripts' then item:='academic transcripts';
      when item='copy of your passport' then item:='passport copy';
      when item not in ('academic transcript','academic transcripts','passport','passport copy','motivation letter',
        'personal statement','reference letter','cover letter','research proposal','project proposal','recommendation letter',
        'admission letter','degree certificate','proposal','budget','project budget','portfolio','application form',
        'completed application form','statement of purpose') then return null;
      else null;
    end case;
    if item=any(items) or cardinality(items)>=7 then return null; end if;
    items:=array_append(items,item);
  end loop;
  n:=cardinality(items);
  if n<=2 then return array_to_string(items,' and '); end if;
  return array_to_string(items[1:n-1],', ')||', and '||items[n];
end $$;

-- Derive clock precision from the source. A date-only notice has no assumed
-- closing hour. Keep the source calendar day when converting an instant.
create function app.prose_deadline(p jsonb) returns text language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare printed text:=p#>>'{quotes,deadline}'; d date; m text[]; zone text; minutes int; instant timestamptz;
begin
  if coalesce(p->>'deadline_on','') !~ '^\d{4}-\d\d-\d\d$' then return null; end if;
  d:=(p->>'deadline_on')::date;
  if d<=(now() at time zone 'Africa/Lagos')::date or d>(now() at time zone 'UTC')::date+366 then return null; end if;
  m:=regexp_match(printed,'^(?:(?:student |internal |application |student application )?(?:deadline(?: for (?:student )?applications)?|applications? close|closing date(?: for applications)?|apply by|submit by)|(?:please )?submit (?:your |the )?(?:degree |funding )?application by|applications? (?:must be (?:submitted|received)|are due) by)(?: is| on|:)? ('
      ||d::text||'|0?'||to_char(d,'FMDD FMMonth YYYY')||'|'||to_char(d,'FMMonth FMDD, YYYY')
      ||')(?:(?:T|,? (?:at )?)([01]\d|2[0-3]):([0-5]\d) ?(WAT|UTC|GMT|CEST|CET|Z|[+-](?:0\d|1[0-4]):[0-5]\d))?\.?$','i');
  if m is null then return null; end if;
  if m[4] is null then
    if p ? 'deadline_at' or p#>>'{profile,deadlineWAT}' is distinct from d::text||' · time not stated' then return null; end if;
    return to_char(d,'FMDD FMMonth YYYY')||'. The closing time is unstated.';
  end if;
  zone:=upper(m[4]);
  minutes:=case when zone in ('UTC','GMT','Z') then 0 when zone in ('WAT','CET') then 60
    when zone='CEST' then 120 else (case when left(zone,1)='-' then -1 else 1 end)*
    (substr(zone,2,2)::int*60+right(zone,2)::int) end;
  if abs(minutes)>840 or zone='-00:00' then return null; end if;
  instant:=(d::timestamp+make_interval(hours=>m[2]::int,mins=>m[3]::int-minutes)) at time zone 'UTC';
  if instant<=now() or p->>'deadline_at' is distinct from to_char(instant at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:00.000"Z"')
     or p#>>'{profile,deadlineWAT}' is distinct from to_char(instant at time zone 'Africa/Lagos','YYYY-MM-DD HH24:MI')||' WAT'
    then return null; end if;
  return (p#>>'{profile,deadlineWAT}')||'.';
exception when invalid_datetime_format or datetime_field_overflow then return null;
end $$;

create function app.prose_cost(p jsonb) returns text language plpgsql immutable
set search_path=pg_catalog,pg_temp as $$
declare fee text:=rtrim(p#>>'{quotes,fee}','.!'); m text[]; cost text:=p#>>'{profile,applicationCost}';
begin
  if p->'fee_required'='null'::jsonb and p#>'{profile,applicationCost}'='null'::jsonb
      and p#>'{quotes,fee}'='null'::jsonb and not (p->'lines' ? 'fee') then return 'Application fee unknown. '; end if;
  if p->'fee_required'='false'::jsonb and cost='No application fee' and fee ~*
     '^(no (application )?fees?( (is|are) (required|charged))?|there is no (fee to apply|application fee)|free to apply|it is free to apply|applications? (are |is )?free|applying is free|applying costs nothing|there are no application or processing charges|we (do not|don[''’]t) charge an application fee|applicants pay no application fee)$'
    then return 'No application fee. '; end if;
  m:=regexp_match(fee,'^(?:(?:the |an )?application fee(?::| is| of| costs)? |(?:applicants|you) must pay an application fee of |(?:application (?:submission fee|charge|cost)|fee to apply)(?::| is| of)? )(.+?)(?: is required| applies)?$','i');
  if p->'fee_required'='true'::jsonb and app.prose_money(m[1])=cost then return 'Application fee of '||cost||'. '; end if;
  return null;
end $$;

create function app.prose_audience(p jsonb) returns text language plpgsql immutable
set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=p->'quotes'; profile jsonb:=p->'profile'; audience text:=lower(q->>'eligibility');
  fields text:=profile->>'fields'; names text; m text[]; who text; role_name text; ng boolean;
begin
  if app.prose_disciplines(fields) is null then return null; end if;
  m:=regexp_match(audience,'^(?:(?:this|the) (?:programme|program|scholarship|grant|fellowship|internship) is |applications are )?(?:open to|invited from|welcome from|we welcome applications from|applicants must be) (.+)$');
  if m is null then
    m:=regexp_match(audience,'^(.+?) (?:can apply|may apply|are eligible(?: to apply)?|are (?:welcome|invited|encouraged) to apply)(?: (?:in|from) (.+))?$');
  end if;
  who:=regexp_replace(m[1],' (in|studying|pursuing (a )?degree in) .*','');
  if who is null or who !~ '^(nigerian(s| (students|applicants|citizens|nationals|undergraduates|graduates|researchers|undergraduate students|postgraduate students))|(students|applicants|citizens|nationals|researchers) (from|of) nigeria|(students|applicants|candidates|researchers) (of (any|all) nationalit(y|ies)|from all countries|worldwide)|all nationalities)$' then return null; end if;
  if m[1]<>who then
    if m[2] is not null then return null; end if;
    names:=regexp_replace(substr(m[1],length(who)+1),'^ (in|studying|pursuing (a )?degree in) ','');
  else names:=m[2]; end if;
  if names is null then
    names:=substring(lower(q->>'fields') from '^(?:(?:eligible )?(?:fields?(?: of study)?|disciplines?|subjects?)(?::| include| are)|applicants must (?:study|be studying|be enrolled in)|(?:subject area|area of study|study area):) (.+)$');
  elsif q->>'fields' is distinct from q->>'eligibility' or p#>'{lines,fields}' is distinct from p#>'{lines,eligibility}' then
    return null;
  end if;
  if names is null then return null; end if;
  if names ~ '^(all|any) (academic )?(fields?|disciplines?|subjects?)( of study)?$' then
    if fields<>'All disciplines' then return null; end if;
  elsif fields='All disciplines' or regexp_replace(names,',\s*(or |and )?| and | or ',' or ','g')<>lower(fields) then return null; end if;
  ng:=who like '%nigeria%';
  if profile->>'nationality' is distinct from (case when ng then 'Nigeria' else 'International' end)
    or (who like '%undergraduate%' and profile->>'level' is distinct from 'undergraduate')
    or (who like '%postgraduate%' and profile->>'level' is distinct from 'postgraduate') then return null; end if;
  role_name:=case when who like '%researchers%' then 'researchers' when who='nigerian graduates' then 'graduates'
    when who ~ '(students|undergraduates)' then 'students' else 'applicants' end;
  return case when ng then 'Nigerian '||role_name else initcap(role_name)||' of any nationality' end;
end $$;

create function app.prose_step(p jsonb, k text, action text) returns jsonb language sql immutable
set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('url',p->'url','text',action,'source','Official page · line '||(p->'lines'->>k))
$$;

-- Rebuild each public action from its own citation. Neither an arbitrary
-- paragraph nor an instruction with another action’s line is publishable.
create function app.prose_steps(p jsonb, cutoff text) returns jsonb language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=p->'quotes'; route text:=p#>>'{guide,route}'; contact text:=p#>>'{profile,contact}';
  steps jsonb:='[]'; action text; k text; names text; m text[]; email text[]; target text:=p->>'apply_url';
begin
  if contact like '%@%' and lower(split_part(contact,'@',2))<>app.site_host(app.url_host(p->>'url')) then return null; end if;
  if route<>'Email submission' and contact is not null then
    m:=regexp_match(q->>'contact','^(?:contact:? |(?:email|e-mail): )(?:(?:the )?(international office|admissions office)(?: at |: |, )?)?([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})?$','i');
    if coalesce(m[2],m[1]) is distinct from contact then return null; end if;
  end if;
  if route<>'Direct application' and (p ? 'apply_url' or q ? 'apply_url') then return null; end if;
  if route in ('University nomination','Referee submission') and q->>'deadline' !~* '^student\M' then return null; end if;
  case route
    when 'Direct application' then
      m:=regexp_match(q->>'route','^(?:apply(?: online)?|submit (?:your |the )?application) (?:through|via|using) (?:the )?(?:official |organiser[''’]s |organizer[''’]s )?((?:online |admissions |scholarship |application )?(?:portal|online form|application form))$','i');
      if (m is not null and app.valid_https_url(target) and not app.is_secondary_url(target)
          and length(target)<=2000 and target=q->>'apply_url'
          and target !~* '(#|/(redirect|out|goto|jump|forward)(/|[?]|$)|%(2f|5c|23|3a|3f|25)|[?&][^=]*(token|password|secret|signature|api.?key|session|authorization|email|redirect|next|destination|return|url|target|continue))'
          and app.url_host(target)=app.url_host(p->>'url') and app.link_key(target)<>app.link_key(p->>'url')
          and p#>'{lines,apply_url}'=p#>'{lines,route}') is not true then return null; end if;
      action:='Use the organiser’s '||lower(m[1])||' to submit your application.';
    when 'University nomination' then
      if contact is null or q->>'route' !~* '^(your |the )?(university|institution) (must nominate you|submits the nomination|must submit (your |the )?nomination)$' then return null; end if;
      steps:=steps||app.prose_step(p,'contact','Ask '||contact||' how to submit your nomination file to the university.');
      action:='Follow the university’s instructions for putting your file forward. The university submits the nomination.';
    when 'Referee submission' then
      if q->>'route' !~* '^(your |the )?referee (must submit|submits|will submit) (your |the )?application$' then return null; end if;
      action:='Ask your referee to make the submission and confirm when it has been sent.';
    when 'Email submission' then
      email:=regexp_match(q->>'route','^(?:e-?mail|send) (?:your |the )?(.+?) (?:by email )?to ([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})$','i');
      if (email[2]=contact and q->>'contact'=q->>'route' and p#>'{lines,contact}'=p#>'{lines,route}') is not true then return null; end if;
      if email[1] !~* '^(completed )?application( form)?$' and not exists(
          select from jsonb_each_text(q) d where key like 'documents%' and d.value=q->>'route') then return null; end if;
      action:='Email your application to '||contact||'.';
    else return null;
  end case;
  if q ?| array['account','form'] and (route<>'Direct application' or q->>'route' !~* 'portal$') then return null; end if;
  if q ? 'account' then
    if q->>'account' !~* '^(create|register) (an?|your) account (on|in) (the )?(application |online )?portal$' then return null; end if;
    steps:=steps||app.prose_step(p,'account','Register for access to the application portal.');
  end if;
  if q ? 'form' then
    if q->>'form' !~* '^(complete|fill in|fill out) (the |your )?(online )?application form$' then return null; end if;
    steps:=steps||app.prose_step(p,'form','Enter your details on the application form.');
  end if;
  for k in select key from jsonb_each_text(q) where key like 'documents%' order by key loop
    m:=regexp_match(q->>k,'^(?:required (?:documents|materials): |(?:applicants (?:must|should) |you (?:must|should) |please )?(prepare|provide|upload|attach|include) (?:your )?|(?:your |the )?application must include )(.+)$','i');
    names:=app.prose_materials(case when q->>k=q->>'route' then email[1] else m[2] end);
    if names is null then return null; end if;
    steps:=steps||app.prose_step(p,k,case when lower(m[1]) in ('upload','attach') then initcap(m[1])||' these documents for your application — ' else 'Prepare the required ' end||names||'.');
  end loop;
  steps:=steps||app.prose_step(p,'route',action);
  if contact is not null and route not in ('University nomination','Email submission') then
    steps:=steps||app.prose_step(p,'contact','If you need help with your submission, contact '||contact||'.');
  end if;
  return steps||app.prose_step(p,'deadline','Confirm submission by '||cutoff);
end $$;

create function app.prose_warning(p jsonb) returns text language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=p->'quotes'; f jsonb:=p->'profile'; warning text:=app.prose_cost(p);
  k text; m text[]; v text; second_clock jsonb; printed text; label text;
begin
  if warning is null then return null; end if;
  foreach k in array array['contact','visa','relocation','level','age','degree','year'] loop
    if (q ? k)<>(f->>k is not null) then return null; end if;
  end loop;
  for k in select key from jsonb_each(p->'lines') where key in ('visa','relocation') order by value loop
    m:=regexp_match(lower(q->>k),'^((?:visa|travel|relocation|travel and moving) costs?) (?:is|are) (covered|included|not covered|not included)$');
    if m[2] is distinct from f->>k or (m[1] like 'visa%')<>(k='visa') then return null; end if;
    warning:=warning||upper(left(m[1],1))||substr(m[1],2)||case when right(m[1],1)='s' then ' are ' else ' is ' end||m[2]||'. ';
  end loop;
  if q ? 'institutionDeadline' then
    if p#>>'{guide,route}'<>'University nomination' or q->>'institutionDeadline' !~* '^(institutional|institution|university( nomination)?|nomination) (submission )?deadline\M' then return null; end if;
    second_clock:=jsonb_build_object('deadline_on',f->'institutionDeadlineOn','profile',jsonb_build_object('deadlineWAT',f->'institutionDeadlineWAT'),
      'quotes',jsonb_build_object('deadline',regexp_replace(q->>'institutionDeadline','^.*?deadline','Deadline','i')));
    if f ? 'institutionDeadlineAt' then second_clock:=second_clock||jsonb_build_object('deadline_at',f->'institutionDeadlineAt'); end if;
    printed:=app.prose_deadline(second_clock);
    if printed is null or (case when p ? 'deadline_at' and second_clock ? 'deadline_at'
      then p->>'deadline_at'>=second_clock->>'deadline_at'
      else left(f->>'deadlineWAT',10)>=left(f->>'institutionDeadlineWAT',10) end) then return null; end if;
    warning:=warning||'The university nomination deadline is '||printed||' ';
  elsif f ?| array['institutionDeadlineAt','institutionDeadlineOn','institutionDeadlineWAT'] then return null;
  end if;
  if q ? 'level' then
    v:=regexp_replace(lower(q->>'level'),'[.''’]','','g');
    if q->>'level'=q->>'eligibility' then
      v:=substring(v from '(undergraduate|postgraduate)');
    else
      v:=substring(v from '^(?:study )?level: (.+)$');
    end if;
    v:=case v when 'master' then 'masters' when 'doctoral' then 'phd' when 'postdoctoral' then 'postdoc' else v end;
    if v is distinct from f->>'level' then return null; end if;
    label:=case v when 'masters' then 'Master’s study' when 'phd' then 'Doctoral study' when 'postdoc' then 'Postdoctoral applicants'
      when 'undergraduate' then 'Undergraduate study' when 'postgraduate' then 'Postgraduate study' end;
    warning:=warning||label||' required. ';
  end if;
  if q ? 'age' then
    m:=regexp_match(lower(q->>'age'),'^(?:age(?: range)?: |applicants must be (?:aged )?)(\d{1,3})\s*(?:-|to|–)\s*(\d{1,3})(?: years(?: old)?)?$');
    if (m[1]::int>=1 and m[1]::int<m[2]::int and m[2]::int<=120 and m[1]::int||'–'||m[2]::int=f->>'age') is not true then return null; end if;
    warning:=warning||'Age range '||replace(f->>'age','–',' to ')||'. ';
  end if;
  if q ? 'degree' then
    v:=substring(regexp_replace(lower(q->>'degree'),'[.''’]','','g') from '^(?:degree: |applicants must (?:hold|have) (?:a |an )?)(.+)$');
    label:=case when v ~ '^bachelors? degree$' then 'Bachelor’s degree' when v ~ '^masters? degree$' then 'Master’s degree'
      when v='phd' then 'PhD' when v='hnd' then 'HND' when v in ('doctorate','diploma') then initcap(v) end;
    if label is distinct from f->>'degree' then return null; end if;
    warning:=warning||'Degree requirement '||label||'. ';
  end if;
  if q ? 'year' then
    v:=substring(lower(q->>'year') from '^(?:year of study: |applicants must be in their )((?:first|second|third|fourth|fifth|sixth|final) year|[1-6]00 level)$');
    if v is distinct from f->>'year' then return null; end if;
    warning:=warning||'Required year of study '||v||'. ';
  end if;
  return warning||case when q ? 'visa' and q ? 'relocation' then 'Review the full funding terms before you commit.'
    else 'Confirm any unlisted visa or moving costs before you commit.' end;
end $$;

create function app.prose_issue(p jsonb) returns text language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=p->'quotes'; refs jsonb:=p->'lines'; f jsonb:=p->'profile'; guide jsonb:=p->'guide';
  k text; kind text; audience text; cutoff text; funding text; certainty text; summary text; warning text;
  title_level text; changes jsonb:='[]'; provider text; org text:=lower(p->>'organiser'); title text:=p->>'title'; steps jsonb;
begin
  if (p->>'parser'='prose-v1' and p->>'confidence'='high' and p->'flags'='[]'::jsonb and not (p ? 'suggestions')
      and octet_length(p::text)<=16384 and jsonb_typeof(p->'fingerprint')='string' and p->>'fingerprint' ~ '^[a-f0-9]{64}$'
      and app.valid_https_url(p->>'url') and app.valid_https_url(p->>'original_url')
      and jsonb_typeof(refs)='object' and jsonb_typeof(f)='object' and jsonb_typeof(q)='object'
      and jsonb_typeof(guide)='object' and jsonb_typeof(guide->'steps')='array'
      and jsonb_typeof(p->'title')='string' and length(trim(title)) between 3 and 160
      and jsonb_typeof(p->'organiser')='string' and length(trim(org))>0) is not true then
    return 'The original source, checks or application guide are incomplete.';
  end if;
  -- Only known, matched line identifiers and validated profile values may
  -- enter the snapshot. Null fee has no line. Never manufacture a quotation.
  if not refs ?& array['title','organiser','eligibility','funding','fields','deadline','documents','route']
    or exists(select from jsonb_each(refs) r where r.key !~ '^(title|organiser|eligibility|fields|funding|deadline|fee|route|apply_url|contact|documents[2-6]?|account|form|level|age|degree|year|visa|relocation|institutionDeadline)$'
      or jsonb_typeof(r.value)<>'number' or r.value::text !~ '^[1-9][0-9]{0,5}$'
      or jsonb_typeof(q->r.key) is distinct from 'string' or length(trim(q->>r.key)) not between 1 and (case when r.key='apply_url' then 2000 else 400 end))
    or exists(select from jsonb_each(q) e where not refs ? e.key and not (e.key='fee' and e.value='null'::jsonb))
    or exists(select from jsonb_each(f) a where a.key !~ '^(nationality|fields|contact|applicationCost|deadlineWAT|level|age|degree|year|visa|relocation|institutionDeadline(WAT|At|On))$' or jsonb_typeof(a.value) not in ('string','null'))
    or q::text ~* '\m(closed|cancelled|postponed|suspended|withdrawn|expired|except|exclud\w*|ineligible|not eligible|non[- ]nigerian|restricted|reside\w*|citizenship|not open|cannot apply|no longer|subject to|unless|conditional on)\M'
    then return 'Need matching official lines for the recorded facts.'; end if;
  select string_agg(m[1],',') into kind from regexp_matches(lower(title),'\m(scholarship|grant|fellowship|internship)s?\M','g') m;
  if kind is null or kind like '%,%' or p->>'kind' is distinct from kind or title<>q->>'title'
    or title ~* '@|https?:|[[:cntrl:]£₦€$]|\m(bachelors?|doctorate|hnd|women|female|male|men|stem|only|fully funded|paid|unpaid|free|guaranteed|apply)\M'
    then return 'The programme title or type needs review.'; end if;
  title_level:=substring(regexp_replace(lower(title),'[.''’]','','g') from '\m(undergraduate|masters?|phd|doctoral|postdoctoral|postgraduate)\M');
  if title_level is not null and f->>'level' is distinct from (case title_level when 'master' then 'masters'
      when 'doctoral' then 'phd' when 'postdoctoral' then 'postdoc' else title_level end)
    then return 'The title and level of study disagree.'; end if;
  provider:=lower(rtrim(q->>'organiser','.!'));
  if regexp_replace(provider,'^(organiser|organizer|provider|offered by)\s*:\s*','')<>org
    and regexp_replace(provider,'^the ','')<>lower(title)||' is offered by '||org then
    provider:=regexp_replace(provider,'^the ','');
    if not starts_with(provider,org||' ') then return 'The named organiser does not match.'; end if;
    provider:=substr(provider,length(org)+2);
    if split_part(provider,' for ',1) !~ '^(((is )?(now )?accepting|invites|welcomes|has opened) applications|(offers|administers|runs|organises|organizes) (a|the|its) (scholarship|fellowship|internship|grant))$'
      or split_part(provider,' for ',3)<>''
      or (split_part(provider,' for ',2)<>''
        and regexp_replace(split_part(provider,' for ',2),'^(its|the) ','')<>lower(title)
        and split_part(provider,' for ',2) !~ ('^((the|its|our) )?([0-9]{4} )?((research|student|annual|summer) )?'||kind||'( program(me)?)?$'))
      then return 'The named organiser or programme does not match.'; end if;
  end if;
  -- Remove a numbered step prefix and final punctuation for matching only.
  select jsonb_object_agg(key,case when key in ('title','apply_url') then value else
    regexp_replace(regexp_replace(value,'^((step )?\d{1,2}[).:] |(first|next|then|finally),? )','','i'),'[.!]$','') end)
    into q from jsonb_each_text(q);
  p:=jsonb_set(p,'{quotes}',q);
  audience:=app.prose_audience(p);
  if f->>'fields'<>'All disciplines' then audience:=audience||' in '||(f->>'fields'); end if;
  if audience is null or p->>'eligibility' is distinct from audience then return 'Eligibility or fields do not match the official notice.'; end if;
  funding:=app.prose_benefit(q->>'funding');
  if funding is null or p->>'funding' is distinct from funding then return 'Benefit, currency, amount or payment period needs review.'; end if;
  cutoff:=app.prose_deadline(p);
  if cutoff is null then return 'Check the student deadline, time zone and date.'; end if;
  if q->>'fields' ~* '^(subject area|area of study|study area): ' then
    changes:=changes||jsonb_build_object('field','fields','line',refs->'fields','value',f->'fields');
  end if;
  if q->>'fee' ~* '^(application (submission fee|charge|cost)|fee to apply)\M' then
    changes:=changes||jsonb_build_object('field','fee','line',refs->'fee','value',f->'applicationCost');
  end if;
  if jsonb_typeof(coalesce(p->'corrections','[]'))<>'array' then return 'Invalid corrections.'; end if;
  if jsonb_array_length(coalesce(p->'corrections','[]'))<>jsonb_array_length(changes)
    or not (coalesce(p->'corrections','[]') @> changes and changes @> coalesce(p->'corrections','[]'))
    then return 'Confirm the exact suggested fact and line.'; end if;
  warning:=app.prose_warning(p);
  if warning is null or length(warning)>500 or guide->>'watchOut' is distinct from warning then return 'Check costs and mandatory conditions against the notice.'; end if;
  certainty:=case when jsonb_strip_nulls(f) ?| array['level','age','degree','year'] then ' if they meet the listed requirements.' else '.' end;
  summary:=(p->>'organiser')||' offers '||funding||'. '||audience||' can apply'||case when f->>'fields'='All disciplines' then ' across disciplines' else '' end||certainty;
  if guide->>'summary' is distinct from summary or length(summary)>500 or guide-array['route','summary','steps','watchOut']<>'{}'::jsonb then return 'The guide summary disagrees with the checked facts.'; end if;
  steps:=app.prose_steps(p,cutoff);
  if steps is null or steps is distinct from guide->'steps' or jsonb_array_length(steps) not between 3 and 8
    or (select count(distinct s->>'text') from jsonb_array_elements(steps) s)<>jsonb_array_length(steps)
    then return 'The application route, destination or individual steps need review.'; end if;
  return null;
end $$;

alter function app.intake_issue(jsonb) rename to legacy_intake_issue;
create function app.intake_issue(p jsonb) returns text language sql stable
set search_path=pg_catalog,pg_temp as $$
  select case when p ?| array['parser','fingerprint','corrections'] or p->'profile' ? 'fields'
    then app.prose_issue(p) else app.legacy_intake_issue(p) end
$$;

alter function app.scholarship_ready(jsonb,text) rename to legacy_scholarship_ready;
create function app.scholarship_ready(c jsonb,org text) returns boolean language sql stable
set search_path=pg_catalog,pg_temp as $$
  select case when c ?| array['parser','fingerprint','corrections'] or c->'profile' ? 'fields'
    then (c->>'organiser'=org and app.prose_issue(c) is null) is true
    else app.legacy_scholarship_ready(c,org) end
$$;

revoke all on function app.prose_money(text),app.prose_benefit(text),app.prose_disciplines(text),
  app.prose_materials(text),app.prose_deadline(jsonb),app.prose_cost(jsonb),app.prose_audience(jsonb),
  app.prose_step(jsonb,text,text),app.prose_steps(jsonb,text),app.prose_warning(jsonb),app.prose_issue(jsonb),
  app.intake_issue(jsonb),app.scholarship_ready(jsonb,text) from public,anon,authenticated,service_role;

-- 0022 inherits risks from equivalent destinations. A paid notice already
-- scores 50, which can mask a separate inherited risk of 20-50 under greatest().
-- Keep the two components independently testable, preserving the same floor.
create function app.inherited_risk(p_cycle uuid) returns int
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  programme uuid;
  target text;
  domain_name text;
  subdomains text[];
  host text;
  path text;
  keys text[];
begin
  select c.programme_id, app.link_key(coalesce(c.apply_url, c.official_url)),
         app.site_host(o.official_domain), coalesce(o.allowed_subdomains, '{}')
    into programme, target, domain_name, subdomains
    from public.cycle c join public.programme p on p.id = c.programme_id
    left join public.organisation o on o.id = p.org_id
   where c.id = p_cycle;
  if not found then return 0; end if;
  keys := array[target];
  host := split_part(target, '/', 1);
  path := substr(target, length(host) + 1);
  if host = domain_name then
    keys := keys || array(select app.site_host(h) || path from unnest(subdomains) h);
  elsif host = any(subdomains) then
    keys := array_append(keys, domain_name || path);
  end if;
  return coalesce(
    (select max(s.risk_score) from public.cycle s
      where s.id <> p_cycle and s.risk_score > 0
        and (s.programme_id = programme or app.link_key(coalesce(s.apply_url, s.official_url)) = any(keys))),0);
end $$;

create or replace function app.risk_floor(p_cycle uuid) returns int
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select greatest(app.structural_risk(p_cycle),app.inherited_risk(p_cycle))
$$;
revoke all on function app.inherited_risk(uuid) from public,anon,authenticated,service_role;

-- Keep annotations tied to their initial version. On later editor versions
-- remove the original private fragments too, even if no guide is retained.
create or replace function app.cycle_snapshot(p_cycle uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare snap jsonb:=app.cycle_facts(p_cycle); doc jsonb; pending boolean;
begin
  select candidate,status='pending' into doc,pending from app.scholarship_candidate
    where cycle_id=p_cycle and candidate ? 'guide';
  if not found then return snap; end if;
  if not pending then
    return jsonb_set(snap,'{evidence}',coalesce((
      select jsonb_agg(e.value order by e.n) from jsonb_array_elements(snap->'evidence') with ordinality e(value,n)
      where not exists(select from jsonb_each_text(doc->'quotes') q where q.value=e.value->>'quote')
    ),'[]'::jsonb));
  end if;
  if doc->>'parser'='prose-v1' then
    snap:=snap||jsonb_build_object('eligibility_summary',doc->'eligibility');
  end if;
  return snap||jsonb_build_object('application_guide',doc->'guide','source_lines',doc->'lines',
    'application_profile',doc->'profile','evidence','[]'::jsonb);
end $$;

-- Maintain the 0033 admin binding, replay, expiry and publication transaction.
-- Validate the exact source again and serialize a shared submission destination
-- as well as the organiser/title and canonical notice URL.
create or replace function public.decide_scholarship(p_id uuid,p_nonce_hash text,p_chat_hash text,p_action text,p_reason text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid; c app.scholarship_candidate; src app.scholarship_sources; doc jsonb;
  slug text; pid uuid; cid uuid; decision text; released jsonb; prose boolean; paid boolean;
begin
  select a.admin_id into actor from app.scholarship_admin a join public.staff s on s.user_id=a.admin_id
    where s.role='admin' and a.chat_hash=p_chat_hash for share of a,s;
  if not found or not coalesce((p_action='approve' and p_reason is null) or
     (p_action='reject' and p_reason in ('not_eligible','duplicate','incorrect','other')),false) then
    return jsonb_build_object('status','denied');
  end if;
  select * into c from app.scholarship_candidate where id=p_id for update;
  if not found then return jsonb_build_object('status','denied'); end if;
  if c.status not in ('review','pending') then return jsonb_build_object('status','already_decided'); end if;
  if c.nonce_hash is null or c.nonce_hash is distinct from p_nonce_hash then return jsonb_build_object('status','denied'); end if;
  doc:=c.candidate;
  prose:=coalesce(doc->>'parser'='prose-v1',false);
  paid:=prose and doc->'fee_required'='true'::jsonb;
  perform 1 from public.source s join public.organisation o on o.id=s.organisation_id
    where s.id=c.source_id for share of s,o;
  perform 1 from public.source_feed where source_id=c.source_id for share;
  perform 1 from app.scholarship_page where source_id=c.source_id for share;
  select * into src from app.scholarship_sources where id=c.source_id;
  if not found or src.revision<>c.source_revision or c.created_at<=now()-interval '24 hours' then
    decision:='stale';
  elsif p_action='reject' then
    decision:='rejected';
  elsif not (doc ? 'guide') and exists(
      select from app.scholarship_page where source_id=c.source_id and requires_guide) then
    decision:='stale';
  elsif c.status<>'pending' or not app.scholarship_ready(doc,src.organisation)
    or (prose and doc->>'url' is distinct from src.url)
    or (doc ? 'guide' and not exists (
      select from app.telegram_intake i where i.candidate_id=c.id and i.link=doc->>'original_url' and i.chat_hash=p_chat_hash
        and exists(select from public.telegram_intake_sources() s where s.url=i.link and (s.lead or s.id=c.source_id))
    )) or
    not app.host_allowed(doc->>'url',src.domain,'{}') or app.is_secondary_url(doc->>'url') then
    return jsonb_build_object('status','review');
  else
    -- Serialize two different date claims for the same application page.
    perform pg_advisory_xact_lock(hashtextextended(app.link_key(doc->>'url'),30));
    perform pg_advisory_xact_lock(hashtextextended(src.org_id::text||lower(trim(doc->>'title')),33));
    if prose and doc ? 'apply_url' then
      perform pg_advisory_xact_lock(hashtextextended(app.link_key(doc->>'apply_url'),34));
    end if;
    if exists(select from public.cycle x join public.programme z on z.id=x.programme_id
        where (app.link_key(x.official_url)=app.link_key(doc->>'url') or
          (prose and doc ? 'apply_url' and app.link_key(coalesce(x.apply_url,x.official_url))=app.link_key(doc->>'apply_url')) or
          (doc ? 'guide' and z.org_id=src.org_id and lower(trim(z.name))=lower(trim(doc->>'title'))))
        and (x.status in ('draft','in_review','published','quarantined') or x.deadline_on::text=doc->>'deadline_on')) then
      decision:='stale';
    else
      begin
        slug:=coalesce(nullif(trim(both '-' from left(regexp_replace(lower(doc->>'title'),'[^a-z0-9]+','-','g'),63)),''),'scholarship')
          ||'-'||left(c.intake,16);
        insert into public.programme(slug,org_id,name,type,disciplines,summary,official_home_url)
          values(slug,src.org_id,doc->>'title',case when doc ? 'guide' then doc->>'kind' else 'scholarship' end,
            case when prose then app.prose_disciplines(doc#>>'{profile,fields}') else '{general}' end,
            case when doc ? 'guide' then (doc#>>'{guide,summary}')||' '||(doc#>>'{guide,route}')||'.' else
            'Scholarship from '||left(src.organisation,100)||'. '||left(doc->>'eligibility',400)
            ||' Check the official page for full requirements.' end,doc->>'url') returning id into pid;
        insert into public.cycle(programme_id,source_id,label,deadline_on,deadline_at,official_url,apply_url,benefit,
                                 fee_required,fee_note,distribution_markets,levels,eligible_nationalities)
          values(pid,c.source_id,'Closing '||coalesce(doc#>>'{profile,deadlineWAT}',doc->>'deadline_on'),
            case when not (doc ? 'guide' and doc ? 'deadline_at') then (doc->>'deadline_on')::date end,
            case when doc ? 'guide' then (doc->>'deadline_at')::timestamptz end,doc->>'url',
            case when doc ? 'guide' then doc->>'apply_url' end,
            case when not prose and doc ? 'guide' then doc#>>'{guide,summary}' else doc->>'funding' end,paid,
            case when paid then doc#>>'{profile,applicationCost}'
              when prose and doc->'fee_required'='null'::jsonb then 'Application cost unconfirmed. Check with the organiser.' end,
            '{NG}',
            case when prose and doc#>>'{profile,year}' ~ '^[1-6]00 level$' then array[left(doc#>>'{profile,year}',3)||'L']
                 when prose and doc#>>'{profile,year}'='final year' then array['final_year']
                 when doc#>>'{profile,level}' in ('masters','phd') or (prose and doc#>>'{profile,level}'='postdoc') then array[doc#>>'{profile,level}'] else '{}'::text[] end,
            case when doc#>>'{profile,nationality}'='Nigeria' then array['NG'] else '{}'::text[] end) returning id into cid;
        if doc ? 'guide' then update app.scholarship_candidate set cycle_id=cid where id=c.id; end if;
        insert into public.cycle_evidence(cycle_id,field,url,quote,retrieved_at,added_by)
          select cid,k,doc->>'url',doc->'quotes'->>k,c.created_at,actor
          from unnest(array['deadline','eligibility','funding','fee']) k
          where doc->'quotes'->>k is not null;
        if app.risk_floor(cid)>=20 and not (paid and app.structural_risk(cid)=50 and app.inherited_risk(cid)<20) then
          raise exception 'GB025 manual risk review required' using errcode='42501';
        end if;
        released:=app.publish_approved_cycle(cid,actor);
        decision:='published';
      exception when insufficient_privilege then
        if split_part(sqlerrm,' ',1)<>'GB025' then raise; end if;
        update app.scholarship_candidate set status='review' where id=c.id;
        return jsonb_build_object('status','review');
      end;
    end if;
  end if;
  update app.scholarship_candidate set status=decision,nonce_hash=null,decided_at=now(),decided_by=actor,
    reason=case when decision='rejected' then p_reason end,cycle_id=cid where id=p_id;
  insert into public.admin_event(actor,action,entity,entity_id,detail)
    values(actor,decision,'scholarship_candidate',p_id::text,jsonb_build_object('cycle_id',cid,'reason',p_reason));
  return jsonb_strip_nulls(jsonb_build_object('status',decision,'cycle_id',cid,'path','/p/'||slug||'/'||cid,
    'version_id',released->'version_id'));
end $$;
