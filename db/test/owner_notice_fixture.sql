-- Synthetic notice shared by the owner grant and replacement tests.
select jsonb_build_object('parser','prose-v1','fingerprint',:'policy','url',:'page','original_url',:'page',
  'title','Science Fund Scholarship','kind','scholarship','organiser','Science Fund','confidence','high','flags','[]'::jsonb,
  'eligibility','Nigerian students in Physics','funding','a stipend','fee_required',false,
  'apply_url',:'page'||'/form','deadline_on',current_date+35,
  'profile',jsonb_build_object('fields','Physics','nationality','Nigeria','applicationCost','No application fee',
    'deadlineWAT',(current_date+35)::text||' · time not stated'),
  'quotes',jsonb_build_object('title','Science Fund Scholarship','organiser','Science Fund',
    'eligibility','Nigerian students may apply.','fields','Fields: Physics.','funding','A stipend.',
    'fee','Applying is free.','deadline','Application deadline: '||(current_date+35)::text,
    'documents','Prepare your CV.','route','Apply via the portal.','apply_url',:'page'||'/form'),
  'lines','{"title":1,"organiser":2,"eligibility":3,"fields":4,"funding":5,"fee":6,"deadline":7,"documents":8,"route":9,"apply_url":9}'::jsonb,
  'guide',jsonb_build_object('route','Direct application','summary','Science Fund offers a stipend. Nigerian students in Physics can apply.',
    'watchOut','No application fee. Confirm any unlisted visa or moving costs before you commit.',
    'steps',jsonb_build_array(
      jsonb_build_object('url',:'page','source','Official page · line 8','text','Prepare the required CV.'),
      jsonb_build_object('url',:'page','source','Official page · line 9','text','Use the organiser’s portal to submit your application.'),
      jsonb_build_object('url',:'page','source','Official page · line 7','text','Confirm submission by '||
        to_char(current_date+35,'FMDD FMMonth YYYY')||'. The closing time is unstated.')))) as doc \gset
