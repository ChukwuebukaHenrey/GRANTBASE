-- Owner-verified notices only. Keep all existing function identities and
-- grants, including the independent SQL gate at approval. The publication
-- transaction in 0036 already writes the checked kind to programme.type.
create or replace function app.prose_materials(value text) returns text language plpgsql immutable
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
        'completed application form','statement of purpose','project description','project summary','pitch deck') then return null;
      else null;
    end case;
    if item=any(items) or cardinality(items)>=7 then return null; end if;
    items:=array_append(items,item);
  end loop;
  n:=cardinality(items);
  if n<=2 then return array_to_string(items,' and '); end if;
  return array_to_string(items[1:n-1],', ')||', and '||items[n];
end $$;

create or replace function app.prose_audience(p jsonb) returns text language plpgsql immutable
set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=p->'quotes'; profile jsonb:=p->'profile'; audience text:=lower(q->>'eligibility');
  fields text:=profile->>'fields'; names text; m text[]; who text; role_name text; ng boolean;
begin
  if app.prose_disciplines(fields) is null then return null; end if;
  m:=regexp_match(audience,'^(?:(?:this|the) (?:programme|program|scholarship|grant|fellowship|internship|hackathon) is |applications are )?(?:open to|invited from|welcome from|we welcome applications from|applicants must be) (.+)$');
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

create or replace function app.prose_steps(p jsonb, cutoff text) returns jsonb language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=p->'quotes'; route text:=p#>>'{guide,route}'; contact text:=p#>>'{profile,contact}';
  steps jsonb:='[]'; action text; k text; names text; m text[]; email text[]; target text:=p->>'apply_url';
  registering boolean:=route='Direct registration'; button text;
begin
  if contact like '%@%' and lower(split_part(contact,'@',2))<>app.site_host(app.url_host(p->>'url')) then return null; end if;
  if route<>'Email submission' and contact is not null then
    m:=regexp_match(q->>'contact','^(?:contact:? |(?:email|e-mail): )(?:(?:the )?(international office|admissions office)(?: at |: |, )?)?([\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})?$','i');
    if coalesce(m[2],m[1]) is distinct from contact then return null; end if;
  end if;
  if route not in ('Direct application','Direct registration') and (p ? 'apply_url' or q ? 'apply_url') then return null; end if;
  if route in ('University nomination','Referee submission') and q->>'deadline' !~* '^student\M' then return null; end if;
  case route
    when 'Direct application','Direct registration' then
      if registering then
        if p->>'kind' is distinct from 'hackathon' or q ? 'form' then return null; end if;
        m:=regexp_match(q->>'route','^register(?: online)? (?:through|via|using) (?:the )?(?:official )?((?:registration |online )?(?:portal|form))$','i');
        if q->>'route' ~* '^register (now|here)$' then button:=q->>'route'; end if;
      else
        if q->>'route' ~* '^apply (now|here)$' then button:=q->>'route'; end if;
        m:=regexp_match(q->>'route','^(?:apply(?: online)?|submit (?:your |the )?application) (?:through|via|using) (?:the )?(?:official |organiser[''’]s |organizer[''’]s )?((?:online |admissions |scholarship |application )?(?:portal|online form|application form))$','i');
      end if;
      if (m is null and button is null) or p#>'{lines,apply_url}' is distinct from p#>'{lines,route}' then return null; end if;
      if not (p ? 'apply_url') then
        -- A private anchor can support a student instruction only if it
        -- matches the initial programme reference. The public CTA remains
        -- the authorised organiser notice. No outbound form URL is created.
        if (q->>'apply_url'=p->>'original_url' and app.intake_reference(p->>'original_url')
            and p->>'original_url' ~ '^https://[a-z0-9-]+[.]smapply[.](io|ca)/prog/[a-zA-Z0-9_-]+/?$'
            and app.intake_url(p->>'url')) is not true then return null; end if;
        action:='Open the organiser’s notice and follow its '||lower(m[1])||' link to submit your application.';
      else
        if (app.valid_https_url(target) and not app.is_secondary_url(target)
            and length(target)<=2000 and target=q->>'apply_url'
            and target !~* '(#|/(redirect|out|goto|jump|forward)(/|[?]|$)|%(2f|5c|23|3a|3f|25)|[?&][^=]*(token|password|secret|signature|api.?key|session|authorization|email|redirect|next|destination|return|url|target|continue))'
            and app.url_host(target)=app.url_host(p->>'url') and app.link_key(target)<>app.link_key(p->>'url')) is not true then return null; end if;
        action:='Use the organiser’s '||lower(m[1])||' to submit your application.';
      end if;
      if button is not null then
        action:='On the organiser’s notice, select “'||button||'” to '||case when registering then 'register.' else 'apply.' end;
      elsif registering then
        action:='Use the organiser’s '||lower(m[1])||' to register.';
      end if;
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
  if q ?| array['account','form'] and (route not in ('Direct application','Direct registration') or q->>'route' !~* 'portal$') then return null; end if;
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
  return steps||app.prose_step(p,'deadline',case when registering then 'Complete registration by ' else 'Confirm submission by ' end||cutoff);
end $$;

create or replace function app.prose_issue(p jsonb) returns text language plpgsql stable
set search_path=pg_catalog,pg_temp as $$
declare q jsonb:=p->'quotes'; refs jsonb:=p->'lines'; f jsonb:=p->'profile'; guide jsonb:=p->'guide';
  k text; kind text; audience text; cutoff text; funding text; certainty text; summary text; warning text;
  title_level text; changes jsonb:='[]'; provider text; org text:=lower(p->>'organiser'); title text:=p->>'title'; steps jsonb; prize text[];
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
  -- Ignore a leading publisher name, which may itself contain “Grant”.
  select string_agg(m[1],',') into kind from regexp_matches(
    case when starts_with(lower(title),org||' ') then substr(lower(title),length(org)+2) else lower(title) end,
    '\m(scholarship|grant|fellowship|internship|hackathon)s?\M','g') m;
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
    if split_part(provider,' for ',1) !~ ('^(((is )?(now )?accepting|invites|welcomes|has opened) applications|(offers|administers|runs|organises|organizes) (a|the|its) '||kind||')$')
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
  -- Check explicit programme names before reusing the general audience and
  -- date parsers. The private candidate keeps the original quoted sentences.
  foreach k in array array['eligibility','funding'] loop
    if substring(lower(q->>k) from '^(?:the|this|each) (scholarship|fellowship|internship|grant|hackathon) (?:is|covers|provides|offers|includes)\M')<>kind
      then return 'The notice names a different opportunity type.'; end if;
  end loop;
  audience:=app.prose_audience(p);
  if f->>'fields'<>'All disciplines' then audience:=audience||' in '||(f->>'fields'); end if;
  if audience is null or p->>'eligibility' is distinct from audience then return 'Eligibility or fields do not match the official notice.'; end if;
  prize:=regexp_match(lower(q->>'funding'),'^winners (?:will )?receive a (cash prize|prize) of (.+)$');
  funding:=case when prize is not null then 'a '||prize[1]||' of '||app.prose_money(prize[2])||' for winners'
                else app.prose_benefit(q->>'funding') end;
  if funding is null or p->>'funding' is distinct from funding then return 'Benefit, currency, amount or payment period needs review.'; end if;
  if guide->>'route'='Direct registration' then
    if kind<>'hackathon' or q->>'deadline' !~* '^(registration deadline|registration closes|register by)( is| on|:)? ' then
      return 'Confirm the registration deadline for the hackathon.';
    end if;
    cutoff:=app.prose_deadline(jsonb_set(p,'{quotes,deadline}',to_jsonb(regexp_replace(q->>'deadline',
      '^(registration deadline|registration closes|register by)( is| on|:)? ','Deadline: ','i'))));
  else
    cutoff:=app.prose_deadline(p);
  end if;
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
